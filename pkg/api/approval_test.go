package api

import (
	"context"
	"encoding/json"
	"errors"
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

// approvalIssues is a small tracker for the approval fixtures: an epic with two
// pending children, an approved one and a rejected (closed) one, and a pending
// bead outside any epic that carries only the label.
func approvalIssues() []model.Issue {
	parent := []*model.Dependency{dep("ap-1", "ap-epic", model.DepParentChild)}
	parent2 := []*model.Dependency{dep("ap-2", "ap-epic", model.DepParentChild)}
	parent3 := []*model.Dependency{dep("ap-3", "ap-epic", model.DepParentChild)}
	parent4 := []*model.Dependency{dep("ap-4", "ap-epic", model.DepParentChild)}
	mk := func(id, title string, status model.Status, prio int, day int) model.Issue {
		return model.Issue{
			ID: id, Title: title, Status: status, Priority: prio, IssueType: model.TypeTask,
			CreatedAt: ts(day, 9), UpdatedAt: ts(day, 9), CreatedBy: "agent",
		}
	}
	epic := mk("ap-epic", "Checkout rework", model.StatusOpen, 1, 1)
	epic.IssueType = model.TypeEpic

	a := mk("ap-1", "Guest checkout", model.StatusOpen, 2, 2)
	a.Labels = []string{agentdesk.LabelNeedsApproval}
	a.Metadata = json.RawMessage(`{"approval":"pending"}`)
	a.Dependencies = parent

	b := mk("ap-2", "Payment retry", model.StatusOpen, 1, 3)
	b.Labels = []string{agentdesk.LabelNeedsApproval}
	b.Dependencies = parent2

	c := mk("ap-3", "Receipt email", model.StatusOpen, 2, 3)
	c.Metadata = json.RawMessage(`{"approval":"approved","approval_at":"2026-03-04T08:00:00Z","approval_by":"jon","approval_note":"go ahead"}`)
	c.Dependencies = parent3

	d := mk("ap-4", "Gift wrap", model.StatusClosed, 3, 3)
	d.ClosedAt = tsp(4, 9)
	d.CloseReason = "Rejected: not now"
	d.Labels = nil
	d.Metadata = json.RawMessage(`{"approval":"rejected","approval_at":"2026-03-04T09:00:00Z","approval_by":"jon","approval_note":"not now"}`)
	d.Dependencies = parent4

	solo := mk("ap-solo", "Loose end", model.StatusOpen, 0, 5)
	solo.Labels = []string{agentdesk.LabelNeedsApproval}

	return []model.Issue{epic, a, b, c, d, solo}
}

func approvalStore(t *testing.T) *Store {
	t.Helper()
	store := goldenStore(t, testutil.WriteBeadsFile(t, testutil.TempBeadsDir(t), approvalIssues()))
	waitPhase2(t, store)
	return store
}

func TestGoldenApproval(t *testing.T) {
	store := approvalStore(t)
	// The list, a pending bead's detail and a rejected one's.
	for target, name := range map[string]string{
		"/api/v1/approval":    "approval.json",
		"/api/v1/issues/ap-1": "issue-detail-approval.json",
		"/api/v1/issues/ap-4": "issue-detail-approval-rejected.json",
	} {
		got, code := getGolden(t, store, target)
		if code != http.StatusOK {
			t.Fatalf("%s: %d", target, code)
		}
		testutil.NewGoldenFile(t, goldenDir, name).AssertJSON(got)
	}
}

func TestApprovalEndpoint(t *testing.T) {
	store := approvalStore(t)
	h := newTestHandler(t, func(c *Config) { c.Store = store })

	got := getJSON[ApprovalResponse](t, h, "/api/v1/approval")
	if got.Total != 3 || len(got.Groups) != 2 {
		t.Fatalf("approval = %+v", got)
	}
	// The epic holds the P1 child first, then the P2 one; the P0 no-epic bead
	// would lead the groups by priority, but the no-epic group always comes last.
	if g := got.Groups[0]; g.Epic != "ap-epic" || g.EpicTitle != "Checkout rework" ||
		len(g.Items) != 2 || g.Items[0].ID != "ap-2" || g.Items[1].ID != "ap-1" {
		t.Fatalf("epic group = %+v", g)
	}
	if g := got.Groups[1]; g.Epic != agentdesk.NoEpic || len(g.Items) != 1 || g.Items[0].ID != "ap-solo" || g.Items[0].State != agentdesk.ApprovalPending {
		t.Fatalf("no-epic group = %+v", g)
	}

	// ETag / 304 like /signoff.
	first := do(h, http.MethodGet, "/api/v1/approval", withSession())
	etag := first.Header().Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}
	if again := do(h, http.MethodGet, "/api/v1/approval", withSession(), withIfNoneMatch(etag)); again.Code != http.StatusNotModified || again.Body.Len() != 0 {
		t.Fatalf("conditional GET = %d", again.Code)
	}

	// The wire names, and arrays never null on an empty tracker.
	if !strings.Contains(first.Body.String(), `"groups":[`) {
		t.Fatalf("body = %s", first.Body.String())
	}
	empty := deskHandler(t, []model.Issue{{ID: "x", Title: "x", Status: model.StatusOpen, IssueType: model.TypeTask, CreatedAt: ts(1, 9), UpdatedAt: ts(1, 9)}}, goldenNow)
	rec := do(empty, http.MethodGet, "/api/v1/approval", withSession())
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"total":0`) || !strings.Contains(rec.Body.String(), `"groups":[]`) {
		t.Fatalf("empty approval = %d %s", rec.Code, rec.Body.String())
	}
}

func TestMetaApprovalCount(t *testing.T) {
	store := approvalStore(t)
	h := newTestHandler(t, func(c *Config) { c.Store = store })
	meta := getJSON[MetaResponse](t, h, "/api/v1/meta")
	if meta.Counts.ApprovalPending != 3 {
		t.Fatalf("approval_pending = %d, want 3", meta.Counts.ApprovalPending)
	}
	if list := getJSON[ApprovalResponse](t, h, "/api/v1/approval"); list.Total != meta.Counts.ApprovalPending {
		t.Errorf("approval total %d != meta approval_pending %d", list.Total, meta.Counts.ApprovalPending)
	}
	rec := do(h, http.MethodGet, "/api/v1/meta", withSession())
	if !strings.Contains(rec.Body.String(), `"approval_pending":3`) {
		t.Fatalf("wire name missing: %s", rec.Body.String())
	}
	// Ready counts leave out the pending beads: ap-epic has open children, the
	// approved ap-3 is ready, the three pending ones are not.
	if meta.Counts.Ready != 2 {
		t.Errorf("ready = %d, want 2 (the epic and the approved child)", meta.Counts.Ready)
	}
}

func TestIssueDetailApproval(t *testing.T) {
	store := approvalStore(t)
	h := newTestHandler(t, func(c *Config) { c.Store = store })
	for id, want := range map[string]*ApprovalDTO{
		"ap-1":    {State: "pending"},
		"ap-2":    {State: "pending"},
		"ap-3":    {State: "approved", By: "jon", Note: "go ahead"},
		"ap-4":    {State: "rejected", By: "jon", Note: "not now"},
		"ap-epic": nil,
	} {
		d := getJSON[IssueDetail](t, h, "/api/v1/issues/"+id)
		switch {
		case want == nil && d.Approval != nil:
			t.Errorf("%s: approval = %+v, want none", id, d.Approval)
		case want != nil && (d.Approval == nil || d.Approval.State != want.State || d.Approval.By != want.By || d.Approval.Note != want.Note):
			t.Errorf("%s: approval = %+v, want %+v", id, d.Approval, want)
		}
	}
	if d := getJSON[IssueDetail](t, h, "/api/v1/issues/ap-3"); d.Approval.At == nil || !d.Approval.At.Equal(ts(4, 8)) {
		t.Errorf("approved_at = %v", d.Approval.At)
	}
}

// approvalEnv is a write environment over approvalIssues.
type approvalEnv struct {
	*writeEnv
	byID *idWriters
}

// idWriters hands every issue a writer that records which issue it was asked
// about; handle decides the outcome and may rewrite the tracker.
type idWriters struct {
	fw     *fakeWriter
	handle func(id string, approve bool, note string) (tracker.Result, error)
}

type idWriter struct {
	*fakeWriter
	id string
	ws *idWriters
}

func (w *idWriter) Approval(_ context.Context, approve bool, note string) (tracker.Result, error) {
	w.fakeWriter.mu.Lock()
	w.fakeWriter.calls = append(w.fakeWriter.calls, fmt.Sprintf("approval %s approve=%v note=%q", w.id, approve, note))
	w.fakeWriter.mu.Unlock()
	if w.ws.handle == nil {
		return tracker.Result{}, nil
	}
	return w.ws.handle(w.id, approve, note)
}

func newApprovalEnv(t *testing.T) *approvalEnv {
	t.Helper()
	ws := &idWriters{fw: &fakeWriter{}}
	env := newWriteEnv(t, func(c *Config) {
		c.newWriter = func(issue model.Issue, _ string) (issueWriter, error) {
			return &idWriter{fakeWriter: ws.fw, id: issue.ID, ws: ws}, nil
		}
	})
	// Swap the golden tracker for the approval one.
	env.mu.Lock()
	env.issues = approvalIssues()
	testutil.WriteBeadsFile(t, trackerDir(env.path), env.issues)
	env.mu.Unlock()
	if _, err := env.store.reload(); err != nil {
		t.Fatalf("reload: %v", err)
	}
	return &approvalEnv{writeEnv: env, byID: ws}
}

// approves makes a successful approval clear the label and set the metadata, as
// bd would.
func (e *approvalEnv) approves(failing ...string) {
	e.byID.handle = func(id string, approve bool, note string) (tracker.Result, error) {
		if slices.Contains(failing, id) {
			return tracker.Result{}, &tracker.CommandError{Args: []string{"approval"}, ExitCode: 1, Stderr: "bd: " + id + " is locked", Err: errors.New("exit status 1")}
		}
		e.edit(func(is []model.Issue) {
			i := issueByID(is, id)
			i.Labels = slices.DeleteFunc(i.Labels, func(l string) bool { return l == agentdesk.LabelNeedsApproval })
			if approve {
				i.Metadata = json.RawMessage(`{"approval":"approved"}`)
			} else {
				i.Status = model.StatusClosed
				i.Metadata = json.RawMessage(`{"approval":"rejected"}`)
			}
		})
		return tracker.Result{}, nil
	}
}

func (e *approvalEnv) calls() []string { return e.byID.fw.callList() }

func TestWriteApprovalApproveAndReject(t *testing.T) {
	env := newApprovalEnv(t)
	env.approves()
	before := getMeta(t, env.h)

	got := decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", `{"approve":true}`))
	if got.ID != "ap-1" || got.Generation != before.Generation+1 || got.DataHash == before.DataHash {
		t.Fatalf("approve response = %+v", got)
	}
	// The write was reloaded before it answered: the badge already dropped.
	if m := getMeta(t, env.h); m.Counts.ApprovalPending != before.Counts.ApprovalPending-1 {
		t.Fatalf("approval_pending %d -> %d", before.Counts.ApprovalPending, m.Counts.ApprovalPending)
	}

	// A reject carries its note, trimmed; the note is optional.
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-2/approval", `{"approve":false,"note":"  not now  "}`))
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-solo/approval", `{"approve":false}`))
	want := []string{
		`approval ap-1 approve=true note=""`,
		`approval ap-2 approve=false note="not now"`,
		`approval ap-solo approve=false note=""`,
	}
	if calls := env.calls(); !slices.Equal(calls, want) {
		t.Fatalf("calls = %v, want %v", calls, want)
	}

	// No longer pending (approved, then closed by the reject): stale answers are 409.
	for _, id := range []string{"ap-1", "ap-2", "ap-3", "ap-4", "ap-epic"} {
		expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/"+id+"/approval", `{"approve":true}`), http.StatusConflict, "conflict")
	}
	if len(env.calls()) != len(want) {
		t.Fatalf("a stale approval reached the tracker: %v", env.calls())
	}
}

func TestWriteApprovalBadBodies(t *testing.T) {
	env := newApprovalEnv(t)
	env.approves()
	for name, tc := range map[string]struct {
		body   string
		status int
		code   string
	}{
		"no approve":   {`{}`, 400, "bad_request"},
		"unknown":      {`{"approve":true,"x":1}`, 400, "bad_request"},
		"not json":     {`nope`, 400, "bad_request"},
		"long note":    {`{"approve":false,"note":"` + strings.Repeat("a", maxWriteText+1) + `"}`, 400, "bad_request"},
		"nul in note":  {`{"approve":false,"note":"a\u0000b"}`, 400, "bad_request"},
		"two values":   {`{"approve":true}{}`, 400, "bad_request"},
		"content type": {``, 415, "unsupported_media_type"},
	} {
		t.Run(name, func(t *testing.T) {
			var opts []reqOpt
			if tc.status == 415 {
				opts = append(opts, withContentType("text/plain"))
				tc.body = `{"approve":true}`
			}
			expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/ap-1/approval", tc.body, opts...), tc.status, tc.code)
		})
	}
	expectError(t, sendJSON(env.h, http.MethodGet, "/api/v1/issues/ap-1/approval", ``), http.StatusMethodNotAllowed, "method_not_allowed")
	expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/no-such/approval", `{"approve":true}`), http.StatusNotFound, "not_found")
	if calls := env.calls(); len(calls) != 0 {
		t.Fatalf("the tracker was called: %v", calls)
	}
}

func TestWriteApproveAll(t *testing.T) {
	env := newApprovalEnv(t)
	env.approves("ap-2")
	before := getMeta(t, env.h)

	// ap-1 and ap-solo succeed; ap-2 fails in the tracker; ap-3 is already
	// approved; nope does not exist; the repeated ap-1 counts once.
	rec := sendJSON(env.h, http.MethodPost, "/api/v1/approval/approve", `{"ids":["ap-1","ap-2","ap-3","nope","ap-solo","ap-1"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var out ApproveAllResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(out.Approved, []string{"ap-1", "ap-solo"}) {
		t.Fatalf("approved = %v", out.Approved)
	}
	wantFailed := []ApproveFailure{
		{ID: "ap-2", Message: "bd: ap-2 is locked"},
		{ID: "ap-3", Message: "ap-3 is not awaiting approval"},
		{ID: "nope", Message: "no such issue"},
	}
	if !slices.Equal(out.Failed, wantFailed) {
		t.Fatalf("failed = %+v", out.Failed)
	}
	// One reload for the whole batch, in call order, with failed ids tried too.
	if out.Generation != before.Generation+1 || out.DataHash == before.DataHash {
		t.Fatalf("generation %d (before %d), data hash %q", out.Generation, before.Generation, out.DataHash)
	}
	wantCalls := []string{
		`approval ap-1 approve=true note=""`, `approval ap-2 approve=true note=""`, `approval ap-solo approve=true note=""`,
	}
	if calls := env.calls(); !slices.Equal(calls, wantCalls) {
		t.Fatalf("calls = %v", calls)
	}
	if m := getMeta(t, env.h); m.Counts.ApprovalPending != 1 {
		t.Fatalf("approval_pending = %d, want only the failed ap-2", m.Counts.ApprovalPending)
	}

	// Nothing approved: the view stands (no reload, same generation) and both
	// arrays are present.
	rec = sendJSON(env.h, http.MethodPost, "/api/v1/approval/approve", `{"ids":["ap-3"]}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"approved":[]`) {
		t.Fatalf("all failed: %d %s", rec.Code, rec.Body.String())
	}
}

func TestGoldenApproveAllResult(t *testing.T) {
	env := newApprovalEnv(t)
	env.approves("ap-2")
	rec := sendJSON(env.h, http.MethodPost, "/api/v1/approval/approve", `{"ids":["ap-1","ap-2"]}`)
	testutil.NewGoldenFile(t, goldenDir, "approve-all-result.json").AssertJSON(decodeAny(t, rec, http.StatusOK))
}

func TestWriteApproveAllRefusals(t *testing.T) {
	env := newApprovalEnv(t)
	env.approves()
	many := make([]string, maxApproveIDs+1)
	for i := range many {
		many[i] = fmt.Sprintf("ap-%d", i)
	}
	manyJSON, _ := json.Marshal(map[string]any{"ids": many})
	atLimit, _ := json.Marshal(map[string]any{"ids": many[:maxApproveIDs]})

	for name, body := range map[string]string{
		"empty list":   `{"ids":[]}`,
		"no ids":       `{}`,
		"null ids":     `{"ids":null}`,
		"over the cap": string(manyJSON),
		"empty id":     `{"ids":["ap-1",""]}`,
		"blank id":     `{"ids":["  "]}`,
		"nul id":       `{"ids":["a\u0000b"]}`,
		"unknown":      `{"ids":["ap-1"],"all":true}`,
		"not json":     `ids`,
	} {
		t.Run(name, func(t *testing.T) {
			expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/approval/approve", body), http.StatusBadRequest, "bad_request")
		})
	}
	expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/approval/approve", `{"ids":["ap-1"]}`, withContentType("text/plain")), http.StatusUnsupportedMediaType, "unsupported_media_type")
	expectError(t, sendJSON(env.h, http.MethodGet, "/api/v1/approval/approve", ``), http.StatusMethodNotAllowed, "method_not_allowed")
	if calls := env.calls(); len(calls) != 0 {
		t.Fatalf("the tracker was called: %v", calls)
	}

	// Exactly the cap is accepted (unknown ids just fail one by one).
	rec := sendJSON(env.h, http.MethodPost, "/api/v1/approval/approve", string(atLimit))
	if rec.Code != http.StatusOK {
		t.Fatalf("at the cap: %d %s", rec.Code, rec.Body.String())
	}
}

func TestWriteApproveAllReadOnly(t *testing.T) {
	ws := &idWriters{fw: &fakeWriter{}}
	readOnly := false
	env := newWriteEnv(t, func(c *Config) {
		c.newWriter = func(issue model.Issue, _ string) (issueWriter, error) {
			if readOnly {
				return nil, tracker.OriginError(nil)
			}
			return &idWriter{fakeWriter: ws.fw, id: issue.ID, ws: ws}, nil
		}
	})
	env.mu.Lock()
	env.issues = approvalIssues()
	testutil.WriteBeadsFile(t, trackerDir(env.path), env.issues)
	env.mu.Unlock()
	if _, err := env.store.reload(); err != nil {
		t.Fatal(err)
	}
	readOnly = true

	// Read-only answers 403 whatever the ids are: no 409 for a stale one, no
	// partial run.
	for _, target := range []struct{ url, body string }{
		{"/api/v1/issues/ap-1/approval", `{"approve":true}`},
		{"/api/v1/issues/ap-4/approval", `{"approve":true}`}, // stale, still 403
		{"/api/v1/approval/approve", `{"ids":["ap-1","ap-solo"]}`},
		{"/api/v1/approval/approve", `{"ids":["ap-3"]}`},
	} {
		e := expectError(t, sendJSON(env.h, http.MethodPost, target.url, target.body), http.StatusForbidden, "read_only")
		if !strings.Contains(e.Message, "read-only") {
			t.Fatalf("message = %q", e.Message)
		}
	}
	expectNoCalls(t, ws.fw)
}
