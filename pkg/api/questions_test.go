package api

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/tracker"
)

// questionIssues is one open bead per readiness case of the agent desk.
func questionIssues() []model.Issue {
	q := func(id, label string) model.Issue {
		return model.Issue{
			ID: id, Title: id, Status: model.StatusOpen, Priority: 2, IssueType: model.TypeTask,
			Labels: []string{label}, CreatedAt: ts(1, 9), UpdatedAt: ts(1, 9),
		}
	}
	wait := q("q-wait", agentdesk.LabelNeedsDesign)
	wait.Metadata = []byte(`{"link.mock":[{"url":"https://example.com/old-mock","at":"2026-03-01T09:00:00Z"}],` +
		`"wait":"mock","wait_note":"a mock of the new layout","wait_at":"2026-03-02T09:00:00Z","wait_by":"coder"}`)
	capture := q("q-capture", agentdesk.LabelNeedsDesign)
	capture.Metadata = []byte(`{"link.capture":[{"url":"https://example.com/capture.png","at":"2026-03-02T09:00:00Z"}]}`)
	old := q("q-old", agentdesk.LabelNeedsDesign)
	old.Description = "Next artifact: an HTML slider mock."
	answered := q("q-answered", agentdesk.LabelNeedsDesign)
	answered.Description = "Question: Which one?\n\nOptions:\n(a) wide\n(b) narrow"
	answered.Comments = []*model.Comment{{ID: "c1", Author: "jon", Text: "bd-kind: answer\nDecision: (a) wide", CreatedAt: ts(3, 9)}}
	play := q("q-play", agentdesk.LabelNeedsPlaytest)
	play.Metadata = []byte(`{"link.build":[{"url":"https://example.com/build.zip"}]}`)
	return []model.Issue{
		wait, capture, old, answered, play,
		q("q-spec", agentdesk.LabelNeedsSpec),
		q("q-decision", agentdesk.LabelNeedsDecision),
	}
}

// The inbox, the issue page's decision card and meta counts.questions all come
// from agentdesk.ReadinessOf: they must agree on every bead.
func TestQuestionReadinessAgreesAcrossEndpoints(t *testing.T) {
	h := deskHandler(t, questionIssues(), goldenNow)

	inbox := getJSON[agentdesk.Inbox](t, h, "/api/v1/inbox")
	items := map[string]agentdesk.InboxItem{}
	for _, it := range inbox.Items() {
		items[it.ID] = it
	}
	type want struct {
		category  string
		ready     bool
		waiting   bool
		waitingOn string
		wait      string // the wait kind, "" for none
	}
	for id, w := range map[string]want{
		"q-wait":     {category: "design", waiting: true, waitingOn: "a mock of the new layout", wait: "mock"},
		"q-capture":  {category: "design", ready: true},
		"q-old":      {category: "design", waiting: true, waitingOn: "an HTML slider mock"},
		"q-answered": {category: "design", waiting: true, waitingOn: "the agent to act on your answer"},
		"q-play":     {category: "playtest", ready: true},
		"q-spec":     {category: "spec", ready: true},
		"q-decision": {category: "decision"},
	} {
		it, ok := items[id]
		if !ok {
			t.Fatalf("%s is not in the inbox", id)
		}
		gotWait := ""
		if it.Wait != nil {
			gotWait = it.Wait.On
		}
		if it.Category != w.category || it.ReadyToJudge != w.ready || it.Waiting != w.waiting || it.WaitingOn != w.waitingOn || gotWait != w.wait {
			t.Errorf("inbox %s = category %q ready %v waiting %v on %q wait %q; want %+v",
				id, it.Category, it.ReadyToJudge, it.Waiting, it.WaitingOn, gotWait, w)
		}

		d := getDetail(t, h, id).Decision
		if d == nil {
			t.Fatalf("%s has no decision card", id)
		}
		if d.Label != it.Label || d.Category != it.Category || d.ReadyToJudge != it.ReadyToJudge || d.Waiting != it.Waiting ||
			d.WaitingOn != it.WaitingOn || !waitEqual(d.Wait, it.Wait) || (d.Answer == nil) != (it.Answer == nil) {
			t.Errorf("%s: decision %+v differs from inbox item %+v", id, *d, it)
		}
		if (d.Answer != nil) && (len(d.Options) != 0 || len(it.Options) != 0) {
			t.Errorf("%s: an answered question must not offer options (detail %v, inbox %v)", id, d.Options, it.Options)
		}
	}
	if a := items["q-answered"].Answer; a == nil || a.Text != "Decision: (a) wide" || a.By != "jon" {
		t.Errorf("answer = %+v", a)
	}
	if inbox.Total != 7 || inbox.Waiting != 3 {
		t.Errorf("inbox total %d waiting %d, want 7 and 3", inbox.Total, inbox.Waiting)
	}

	meta := getJSON[MetaResponse](t, h, "/api/v1/meta")
	wantQ := agentdesk.QuestionCounts{Decision: 1, Spec: 1, Design: 1, Playtest: 1, Waiting: 3}
	if meta.Counts.Questions != wantQ {
		t.Errorf("counts.questions = %+v, want %+v", meta.Counts.Questions, wantQ)
	}
	q := meta.Counts.Questions
	if sum := q.Decision + q.Spec + q.Design + q.Playtest + q.Waiting; sum != meta.Counts.Awaiting || meta.Counts.Awaiting != inbox.Total {
		t.Errorf("questions sum %d, counts.awaiting %d, inbox total %d must agree", sum, meta.Counts.Awaiting, inbox.Total)
	}
	// Per tab: the questions counted for a category are the inbox items of it
	// that are not waiting.
	for category, got := range map[string]int{
		"decision": q.Decision, "spec": q.Spec, "design": q.Design, "playtest": q.Playtest,
	} {
		n := 0
		for _, it := range inbox.Items() {
			if it.Category == category && !it.Waiting {
				n++
			}
		}
		if n != got {
			t.Errorf("%s: counts.questions %d, inbox has %d not waiting", category, got, n)
		}
	}
}

func waitEqual(a, b *agentdesk.Wait) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.On == b.On && a.Note == b.Note && a.By == b.By && ((a.At == nil) == (b.At == nil)) && (a.At == nil || a.At.Equal(*b.At))
}

func TestQuestionEndpointsCarryCategoryWaitingAndWait(t *testing.T) {
	h := deskHandler(t, questionIssues(), goldenNow)
	body := do(h, http.MethodGet, "/api/v1/inbox", withSession()).Body.String()
	for _, key := range []string{`"category":"playtest"`, `"waiting":true`, `"waiting":false`, `"wait":{"on":"mock"`} {
		if !strings.Contains(body, key) {
			t.Errorf("inbox lacks %s: %s", key, body)
		}
	}
	meta := do(h, http.MethodGet, "/api/v1/meta", withSession()).Body.String()
	if !strings.Contains(meta, `"questions":{`) {
		t.Errorf("meta lacks counts.questions: %s", meta)
	}
}

// A design review has two buttons. "Approve mock" is the ordinary answer
// ("approved": a comment of kind answer, needs-design removed). "Request
// changes" posts the text as it is, keeps the label, and only a needs-design
// bead takes it.
func TestWriteDesignReviewApproveAndRequestChanges(t *testing.T) {
	env := newWriteEnvWith(t, questionIssues(), nil)
	env.fw.handle = func(string) (tracker.Result, error) { return tracker.Result{}, nil }

	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-capture/answer", `{"text":"approved"}`))
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-old/answer", `{"changes":true,"text":" the slider is too small "}`))
	want := []string{
		`answer text="Decision: approved" remove=needs-design`,
		`changes text="the slider is too small"`,
	}
	if calls := env.fw.callList(); !slices.Equal(calls, want) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}

	// Not a design bead: nothing is written.
	e := expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-spec/answer", `{"changes":true,"text":"x"}`), http.StatusConflict, "conflict")
	if !strings.Contains(e.Message, "design review") {
		t.Fatalf("message = %q", e.Message)
	}
	if calls := env.fw.callList(); len(calls) != 2 {
		t.Fatalf("a refused request changes wrote: %q", calls)
	}
}

// POST answer on a needs-playtest bead removes needs-playtest (d.Label covers
// every awaiting label), and an answered question can still be answered with
// one of its options.
func TestWriteAnswerOnPlaytestAndAnsweredQuestions(t *testing.T) {
	env := newWriteEnvWith(t, questionIssues(), nil)
	env.fw.handle = func(string) (tracker.Result, error) { return tracker.Result{}, nil }

	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-play/answer", `{"text":"feels floaty"}`))
	opts := agentdesk.ParseOptions(issueByID(env.issues, "q-answered").Description)
	if len(opts) != 2 {
		t.Fatalf("fixture options = %+v", opts)
	}
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-answered/answer", `{"option":"b"}`))
	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-spec/answer", `{"text":"collect trinkets in a bag"}`))

	want := []string{
		`answer text="Decision: feels floaty" remove=needs-playtest`,
		`answer text="` + agentdesk.DecisionComment(&opts[1], "") + `" remove=needs-design`,
		`answer text="Decision: collect trinkets in a bag" remove=needs-spec`,
	}
	if calls := env.fw.callList(); !slices.Equal(calls, want) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}
}
