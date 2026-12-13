package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/testutil"
	"github.com/Dicklesworthstone/beads_viewer/pkg/tracker"
)

// ReviseApproval records the call like the other fake writes; idWriter inherits it.
func (f *fakeWriter) ReviseApproval(_ context.Context, note, waitOn string) (tracker.Result, error) {
	if waitOn != "" {
		return f.do(fmt.Sprintf("revise note=%q wait_on=%q", note, waitOn))
	}
	return f.do(fmt.Sprintf("revise note=%q", note))
}

// writesSentBack makes the tracker record id as sent back for changes, as bd
// approval --revise would.
func (e *approvalEnv) writesSentBack(id, note string) {
	e.edit(func(is []model.Issue) {
		meta, _ := json.Marshal(map[string]string{
			"approval": "changes_requested", "approval_at": "2026-03-05T08:00:00Z", "approval_by": "jon", "approval_note": note,
		})
		i := issueByID(is, id)
		i.Metadata = meta
		// The data hash covers updated_at (and the comment bd posts), not metadata.
		i.UpdatedAt = ts(9, 9)
	})
}

// sendBack is writesSentBack followed by a reload.
func (e *approvalEnv) sendBack(id, note string) {
	e.t.Helper()
	e.writesSentBack(id, note)
	if _, err := e.store.reload(); err != nil {
		e.t.Fatalf("reload: %v", err)
	}
}

// TestGoldenApprovalChanges pins the detail of a bead sent back for changes (the web
// client types it in fixtures.typecheck.ts).
func TestGoldenApprovalChanges(t *testing.T) {
	issues := approvalIssues()
	issueByID(issues, "ap-2").Metadata = json.RawMessage(`{"approval":"changes_requested","approval_at":"2026-03-05T08:00:00Z","approval_by":"jon","approval_note":"split the payment retry out"}`)
	store := goldenStore(t, testutil.WriteBeadsFile(t, testutil.TempBeadsDir(t), issues))
	waitPhase2(t, store)
	got, code := getGolden(t, store, "/api/v1/issues/ap-2")
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	testutil.NewGoldenFile(t, goldenDir, "issue-detail-approval-changes.json").AssertJSON(got)
}

func TestApprovalListChangesRequested(t *testing.T) {
	env := newApprovalEnv(t)
	env.sendBack("ap-2", "split it")
	got := getJSON[ApprovalResponse](t, env.h, "/api/v1/approval")
	// ap-2 is listed, in the changes_requested state with its note, but counted
	// apart: the pending total and the nav badge are unchanged by it.
	if got.Total != 2 || got.ChangesRequested != 1 {
		t.Fatalf("total=%d changes_requested=%d, want 2 and 1", got.Total, got.ChangesRequested)
	}
	var found *agentdesk.ApprovalItem
	for _, g := range got.Groups {
		for i := range g.Items {
			if g.Items[i].ID == "ap-2" {
				found = &g.Items[i]
			}
		}
	}
	if found == nil || found.State != agentdesk.ApprovalChangesRequested || found.ChangesNote != "split it" || found.ChangesAt == nil {
		t.Fatalf("ap-2 = %+v", found)
	}
	if m := getMeta(t, env.h); m.Counts.ApprovalPending != 2 {
		t.Errorf("approval_pending = %d, want only the 2 pending ones", m.Counts.ApprovalPending)
	}
}

func TestWriteApprovalChangesBadBodies(t *testing.T) {
	env := newApprovalEnv(t)
	for name, body := range map[string]string{
		"with approve true":  `{"changes":true,"approve":true,"note":"x"}`,
		"with approve false": `{"changes":true,"approve":false,"note":"x"}`,
		"no note":            `{"changes":true}`,
		"blank note":         `{"changes":true,"note":"   "}`,
		"note too long":      `{"changes":true,"note":"` + strings.Repeat("a", maxWriteText+1) + `"}`,
	} {
		t.Run(name, func(t *testing.T) {
			expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", body), http.StatusBadRequest, "bad_request")
		})
	}
	expectNoCalls(t, env.byID.fw)
}

func TestWriteApprovalChanges(t *testing.T) {
	env := newApprovalEnv(t)
	before := getMeta(t, env.h)
	env.byID.fw.handle = func(string) (tracker.Result, error) {
		env.writesSentBack("ap-1", "split it")
		return tracker.Result{}, nil
	}
	got := decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"changes":true,"note":"  split it  "}`))
	if got.ID != "ap-1" || got.Generation != before.Generation+1 {
		t.Fatalf("response = %+v", got)
	}
	if calls := env.calls(); !slices.Equal(calls, []string{`revise note="split it"`}) {
		t.Fatalf("calls = %v", calls)
	}
	// Sent back: the badge drops, and the list carries it under changes_requested.
	if m := getMeta(t, env.h); m.Counts.ApprovalPending != before.Counts.ApprovalPending-1 {
		t.Fatalf("approval_pending %d -> %d", before.Counts.ApprovalPending, m.Counts.ApprovalPending)
	}
	if list := getJSON[ApprovalResponse](t, env.h, "/api/v1/approval"); list.ChangesRequested != 1 {
		t.Fatalf("changes_requested = %d", list.ChangesRequested)
	}

	// It can be sent back again, approved or rejected from there.
	env.byID.fw.handle = nil
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"changes":true,"note":"and rename it"}`))
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"approve":true}`))
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"approve":false,"note":"no"}`))
	want := []string{
		`revise note="split it"`,
		`revise note="and rename it"`,
		`approval ap-1 approve=true note=""`,
		`approval ap-1 approve=false note="no"`,
	}
	if calls := env.calls(); !slices.Equal(calls, want) {
		t.Fatalf("calls = %v, want %v", calls, want)
	}
}

func TestWriteApprovalChangesConflict(t *testing.T) {
	env := newApprovalEnv(t)
	// ap-3 is approved, ap-4 rejected and closed, ap-epic was never in the flow.
	for _, id := range []string{"ap-3", "ap-4", "ap-epic"} {
		expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/"+id+"/approval", `{"changes":true,"note":"x"}`), http.StatusConflict, "conflict")
	}
	expectNoCalls(t, env.byID.fw)
}
