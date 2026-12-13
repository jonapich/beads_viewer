package api

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

func TestWriteApprovalChangesWaitOnBadBodies(t *testing.T) {
	env := newApprovalEnv(t)
	for name, body := range map[string]string{
		"without changes":     `{"approve":true,"wait_on":"capture"}`,
		"approve false":       `{"approve":false,"wait_on":"capture"}`,
		"a kind not offered":  `{"changes":true,"note":"x","wait_on":"doc"}`,
		"an unknown kind":     `{"changes":true,"note":"x","wait_on":"nope"}`,
		"a wrong-case kind":   `{"changes":true,"note":"x","wait_on":"Capture"}`,
		"a flag-looking kind": `{"changes":true,"note":"x","wait_on":"--force"}`,
	} {
		t.Run(name, func(t *testing.T) {
			rec := sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", body)
			e := expectError(t, rec, http.StatusBadRequest, "bad_request")
			if !strings.Contains(e.Message, "wait_on") {
				t.Errorf("message %q does not name wait_on", e.Message)
			}
		})
	}
	expectNoCalls(t, env.byID.fw)
}

func TestWriteApprovalChangesWaitOn(t *testing.T) {
	env := newApprovalEnv(t)
	for _, kind := range []string{"mock", "capture", "build"} {
		decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"changes":true,"note":"x","wait_on":" `+kind+` "}`))
	}
	// An empty wait_on is a plain change request.
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"changes":true,"note":"x","wait_on":""}`))
	want := []string{
		`revise note="x" wait_on="mock"`,
		`revise note="x" wait_on="capture"`,
		`revise note="x" wait_on="build"`,
		`revise note="x"`,
	}
	if calls := env.calls(); !slices.Equal(calls, want) {
		t.Fatalf("calls = %v, want %v", calls, want)
	}
}

// A bead sent back with a wait lists it in the approval list and in its detail.
func TestApprovalListShowsWait(t *testing.T) {
	env := newApprovalEnv(t)
	env.edit(func(is []model.Issue) {
		i := issueByID(is, "ap-2")
		i.Metadata = json.RawMessage(`{"approval":"changes_requested","approval_at":"2026-03-05T08:00:00Z","approval_note":"need a capture to decide","approval_wait":"capture","wait":"capture","wait_at":"2026-03-05T08:00:00Z"}`)
		i.UpdatedAt = ts(9, 10)
	})
	if _, err := env.store.reload(); err != nil {
		t.Fatal(err)
	}
	list := getJSON[ApprovalResponse](t, env.h, "/api/v1/approval")
	var found *agentdesk.ApprovalItem
	for _, g := range list.Groups {
		for i := range g.Items {
			if g.Items[i].ID == "ap-2" {
				found = &g.Items[i]
			}
		}
	}
	if found == nil || found.Wait == nil || found.Wait.On != "capture" || found.Wait.At == nil {
		t.Fatalf("ap-2 = %+v", found)
	}
	detail := getJSON[IssueDetail](t, env.h, "/api/v1/issues/ap-2")
	if detail.Approval == nil || detail.Approval.Wait == nil || detail.Approval.Wait.On != "capture" {
		t.Fatalf("detail approval = %+v", detail.Approval)
	}
}
