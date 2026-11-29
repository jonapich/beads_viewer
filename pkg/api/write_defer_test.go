package api

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/testutil"
	"github.com/Dicklesworthstone/beads_viewer/pkg/tracker"
)

// writesDeferred makes the fake tracker defer (or undefer) id the way bd would:
// the status flips, the date is set, and the reason copy is recorded.
func (e *writeEnv) writesDeferred(id string, deferred bool, reason string) {
	e.fw.handle = func(string) (tracker.Result, error) {
		e.edit(func(is []model.Issue) {
			i := issueByID(is, id)
			if !deferred {
				i.Status, i.DeferUntil, i.Metadata = model.StatusOpen, nil, nil
				return
			}
			until := goldenNow.Add(7 * 24 * time.Hour)
			i.Status, i.DeferUntil = model.StatusDeferred, &until
			if reason != "" {
				raw, _ := json.Marshal(map[string]any{agentdesk.MetaDeferReason: reason})
				i.Metadata = raw
			}
		})
		return tracker.Result{}, nil
	}
}

func TestWriteDeferAndUndefer(t *testing.T) {
	env := newWriteEnv(t, nil)
	before := getMeta(t, env.h)
	if q := before.Counts.Questions; q.Decision != 1 || q.Deferred != 0 {
		t.Fatalf("questions before = %+v", q)
	}

	env.writesDeferred("fx-decide", true, "wait for the demo")
	got := decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/defer", `{"until":"+7d","reason":"  wait for the demo "}`))
	if got.ID != "fx-decide" || got.Generation != before.Generation+1 || got.DataHash == before.DataHash {
		t.Fatalf("defer response = %+v", got)
	}

	// The question left the tab count and sits in the deferred section of the inbox.
	after := getMeta(t, env.h)
	if q := after.Counts.Questions; q.Decision != 0 || q.Deferred != 1 || q.Waiting != 0 || after.Counts.Awaiting != 1 {
		t.Fatalf("questions after = %+v, awaiting %d", q, after.Counts.Awaiting)
	}
	inbox := getJSON[agentdesk.Inbox](t, env.h, "/api/v1/inbox")
	if inbox.Total != 1 || inbox.Deferred != 1 || inbox.Waiting != 0 || inbox.Ready != 0 {
		t.Fatalf("inbox = %+v", inbox)
	}
	it := inbox.Items()[0]
	if it.ID != "fx-decide" || !it.Deferred || it.DeferReason != "wait for the demo" || it.DeferUntil == nil || !it.DeferUntil.Equal(goldenNow.Add(7*24*time.Hour)) {
		t.Fatalf("item = %+v", it)
	}

	// Deferring again moves the date; it is not a no-op.
	env.writesDeferred("fx-decide", true, "")
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/defer", `{"until":"2099-01-01"}`))

	// Undefer: the question is back among the ones to answer.
	env.writesDeferred("fx-decide", false, "")
	back := decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/undefer", ``))
	if back.ID != "fx-decide" {
		t.Fatalf("undefer response = %+v", back)
	}
	if q := getMeta(t, env.h).Counts.Questions; q.Decision != 1 || q.Deferred != 0 {
		t.Fatalf("questions after undefer = %+v", q)
	}
	// Undeferring what is not deferred is a no-op that runs nothing.
	again := decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/undefer", ``))
	if again.Generation != back.Generation || again.DataHash != back.DataHash {
		t.Fatalf("repeated undefer = %+v, want the view of %+v", again, back)
	}

	want := []string{`defer until="+7d" reason="wait for the demo"`, `defer until="2099-01-01" reason=""`, "undefer"}
	if calls := env.fw.callList(); !slices.Equal(calls, want) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}
}

// With no date the bead is deferred until someone undefers it: until stays empty.
func TestWriteDeferWithoutDate(t *testing.T) {
	env := newWriteEnv(t, nil)
	env.writesDeferred("fx-decide", true, "")
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/defer", `{}`))
	if calls := env.fw.callList(); !slices.Equal(calls, []string{`defer until="" reason=""`}) {
		t.Fatalf("calls = %q", calls)
	}
}

// A deferral set by a date in the future (bd update --defer) counts as deferred too.
func TestInboxCountsFutureDeferUntilAsDeferred(t *testing.T) {
	issues := goldenIssues()
	until := goldenNow.Add(48 * time.Hour)
	issueByID(issues, "fx-decide").DeferUntil = &until
	h := deskHandler(t, issues, goldenNow)
	inbox := getJSON[agentdesk.Inbox](t, h, "/api/v1/inbox")
	if inbox.Deferred != 1 || !inbox.Items()[0].Deferred {
		t.Fatalf("inbox = %+v", inbox)
	}
	if q := getJSON[MetaResponse](t, h, "/api/v1/meta").Counts.Questions; q.Deferred != 1 || q.Decision != 0 {
		t.Fatalf("questions = %+v", q)
	}
}

// The inbox with one question set aside by date and one by status: the fixture
// the TS types check (inbox-deferred.json).
func TestGoldenInboxDeferred(t *testing.T) {
	until := goldenNow.Add(7 * 24 * time.Hour)
	raw, _ := json.Marshal(map[string]any{agentdesk.MetaDeferReason: "after the demo"})
	issues := []model.Issue{
		{ID: "fx-open", Title: "Pick the font", Description: "Question: Which font?", Status: model.StatusOpen, Priority: 2, IssueType: model.TypeTask,
			Labels: []string{"needs-decision"}, CreatedAt: ts(1, 9), UpdatedAt: ts(2, 9)},
		{ID: "fx-snooze", Title: "Play the new jump", Status: model.StatusDeferred, DeferUntil: &until, Priority: 1, IssueType: model.TypeTask,
			Labels: []string{"needs-playtest"}, CreatedAt: ts(1, 9), UpdatedAt: ts(3, 9), Metadata: raw},
		{ID: "fx-ice", Title: "Define the trinkets", Status: model.StatusDeferred, Priority: 0, IssueType: model.TypeTask,
			Labels: []string{"needs-spec"}, CreatedAt: ts(1, 9), UpdatedAt: ts(4, 9)},
	}
	h := deskHandler(t, issues, goldenNow)
	rec := do(h, http.MethodGet, "/api/v1/inbox", withSession())
	var got any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	testutil.NewGoldenFile(t, goldenDir, "inbox-deferred.json").AssertJSON(got)

	inbox := getJSON[agentdesk.Inbox](t, h, "/api/v1/inbox")
	var order []string
	for _, it := range inbox.Items() {
		order = append(order, it.ID)
	}
	if want := []string{"fx-open", "fx-ice", "fx-snooze"}; !slices.Equal(order, want) || inbox.Deferred != 2 {
		t.Fatalf("order = %v, deferred = %d", order, inbox.Deferred)
	}
}

func TestWriteDeferRefusals(t *testing.T) {
	env := newWriteEnv(t, nil)
	long := strings.Repeat("x", maxDeferReason+1)
	for name, tc := range map[string]struct {
		target, body string
		opts         []reqOpt
		status       int
		code         string
	}{
		"relative word":   {"/api/v1/issues/fx-decide/defer", `{"until":"tomorrow"}`, nil, 400, "bad_request"},
		"zero offset":     {"/api/v1/issues/fx-decide/defer", `{"until":"+0d"}`, nil, 400, "bad_request"},
		"past date":       {"/api/v1/issues/fx-decide/defer", `{"until":"2000-01-01"}`, nil, 400, "bad_request"},
		"a flag":          {"/api/v1/issues/fx-decide/defer", `{"until":"--priority=0"}`, nil, 400, "bad_request"},
		"reason too long": {"/api/v1/issues/fx-decide/defer", `{"reason":"` + long + `"}`, nil, 400, "bad_request"},
		"reason NUL":      {"/api/v1/issues/fx-decide/defer", `{"reason":"a\u0000b"}`, nil, 400, "bad_request"},
		"unknown field":   {"/api/v1/issues/fx-decide/defer", `{"when":"+1d"}`, nil, 400, "bad_request"},
		"not JSON":        {"/api/v1/issues/fx-decide/defer", `{}`, []reqOpt{withContentType("text/plain")}, 415, "unsupported_media_type"},
		"no such issue":   {"/api/v1/issues/nope/defer", `{}`, nil, 404, "not_found"},
		"closed issue":    {"/api/v1/issues/fx-done/defer", `{}`, nil, 409, "conflict"},
		"no origin":       {"/api/v1/issues/fx-decide/defer", `{}`, []reqOpt{withoutOrigin()}, 403, ""},
	} {
		t.Run(name, func(t *testing.T) {
			rec := sendJSON(env.h, http.MethodPost, tc.target, tc.body, tc.opts...)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d: %s", rec.Code, tc.status, rec.Body.String())
			}
			if tc.code != "" {
				expectError(t, rec, tc.status, tc.code)
			}
		})
	}
	expectError(t, sendJSON(env.h, http.MethodGet, "/api/v1/issues/fx-decide/defer", ``), http.StatusMethodNotAllowed, "method_not_allowed")
	expectError(t, sendJSON(env.h, http.MethodPut, "/api/v1/issues/fx-decide/undefer", ``), http.StatusMethodNotAllowed, "method_not_allowed")
	expectNoCalls(t, env.fw)

	// Read-only wins over everything else.
	env.setFactoryErr(tracker.OriginError(nil))
	expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/defer", `{}`), http.StatusForbidden, "read_only")
	expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/fx-decide/undefer", ``), http.StatusForbidden, "read_only")
	expectNoCalls(t, env.fw)
}

func TestCheckDeferUntil(t *testing.T) {
	now := time.Date(2026, 3, 10, 12, 0, 0, 0, time.Local)
	for _, tc := range []struct {
		in, want string
		bad      bool
	}{
		{"", "", false},
		{"  ", "", false},
		{"+7d", "+7d", false},
		{" +30min ", "+30min", false},
		{"+1y", "+1y", false},
		{"2026-03-11", "2026-03-11", false},
		{"2026-03-10", "", true}, // today: bd would say it is in the past
		{"2026-03-09", "", true},
		{"2026-13-01", "", true},
		{"+7", "", true},
		{"-7d", "", true},
		{"+7days", "", true},
		{"next monday", "", true},
		{"2026-03-11T10:00:00Z", "", true},
	} {
		got, msg := checkDeferUntil(tc.in, now)
		if (msg != "") != tc.bad || got != tc.want {
			t.Errorf("checkDeferUntil(%q) = %q, %q; want %q, bad=%v", tc.in, got, msg, tc.want, tc.bad)
		}
	}
}

// A deferred approval stays on the approval list, last, and leaves the count.
func TestApprovalEndpointAndMetaCountDeferred(t *testing.T) {
	issues := []model.Issue{
		{ID: "ap-open", Title: "Open", Status: model.StatusOpen, Priority: 2, IssueType: model.TypeTask, Labels: []string{"needs-approval"}, CreatedAt: ts(1, 9), UpdatedAt: ts(1, 9)},
		{ID: "ap-ice", Title: "Iced", Status: model.StatusDeferred, Priority: 0, IssueType: model.TypeTask, Labels: []string{"needs-approval"}, CreatedAt: ts(1, 8), UpdatedAt: ts(1, 9)},
	}
	h := deskHandler(t, issues, goldenNow)
	resp := getJSON[ApprovalResponse](t, h, "/api/v1/approval")
	if resp.Total != 2 || resp.Deferred != 1 || resp.Groups[0].Items[0].ID != "ap-open" || !resp.Groups[0].Items[1].Deferred {
		t.Fatalf("approval = %+v", resp)
	}
	if got := getJSON[MetaResponse](t, h, "/api/v1/meta").Counts.ApprovalPending; got != 1 {
		t.Fatalf("approval_pending = %d, want 1", got)
	}
}
