package agentdesk

import (
	"reflect"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

var readinessBase = time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)

func at(hours int) time.Time { return readinessBase.Add(time.Duration(hours) * time.Hour) }

func atStr(hours int) string { return at(hours).Format(time.RFC3339) }

func TestCategoryOf(t *testing.T) {
	for label, want := range map[string]string{
		LabelNeedsDecision: CategoryDecision, LabelNeedsSpec: CategorySpec,
		LabelNeedsDesign: CategoryDesign, LabelNeedsPlaytest: CategoryPlaytest, "needs-other": "",
	} {
		if got := CategoryOf(label); got != want {
			t.Errorf("CategoryOf(%q) = %q, want %q", label, got, want)
		}
	}
	want := []string{LabelNeedsDecision, LabelNeedsSpec, LabelNeedsDesign, LabelNeedsPlaytest}
	if !reflect.DeepEqual(AwaitingLabels, want) {
		t.Errorf("AwaitingLabels = %v, want %v", AwaitingLabels, want)
	}
}

func TestWaitOf(t *testing.T) {
	if WaitOf(model.Issue{}) != nil {
		t.Fatal("no metadata must give no wait")
	}
	if WaitOf(model.Issue{Metadata: []byte(`{"wait":"  "}`)}) != nil {
		t.Fatal("an empty wait must give no wait")
	}
	w := WaitOf(model.Issue{Metadata: []byte(`{"wait":"mock","wait_note":"a slider mock","wait_at":"2026-11-29T12:00:00Z","wait_by":"coder"}`)})
	if w == nil || w.On != "mock" || w.Note != "a slider mock" || w.By != "coder" || w.At == nil || !w.At.Equal(at(0)) {
		t.Fatalf("wait = %+v", w)
	}
}

func TestJudgeableAcceptsCapture(t *testing.T) {
	for kind, want := range map[string]bool{
		KindMock: true, KindArtifact: true, KindCapture: true, KindBuild: false, KindCommit: false, KindURL: false,
	} {
		if got := (Link{Kind: kind}).Judgeable(); got != want {
			t.Errorf("Judgeable(%s) = %v, want %v", kind, got, want)
		}
	}
}

func TestReadinessOf(t *testing.T) {
	const mockLink = `"link.mock":[{"url":"https://example.com/m","at":"2026-11-29T11:00:00Z"}]`
	const captureLink = `"link.capture":[{"url":"https://example.com/c","at":"2026-11-29T11:00:00Z"}]`
	tests := []struct {
		name         string
		category     string
		issue        model.Issue
		ready        bool
		waiting      bool
		waitingOn    string
		hasWait      bool
		answered     bool
		answeredText string
	}{
		{
			name: "a wait wins over an attached link of that kind", category: CategoryDesign,
			issue:   model.Issue{Metadata: []byte(`{` + mockLink + `,"wait":"mock","wait_note":"the slider mock","wait_at":"2026-11-29T13:00:00Z"}`)},
			waiting: true, waitingOn: "the slider mock", hasWait: true,
		},
		{
			name: "a wait without a note names its kind", category: CategoryPlaytest,
			issue:   model.Issue{Metadata: []byte(`{"wait":"build","wait_at":"2026-11-29T13:00:00Z"}`)},
			waiting: true, waitingOn: "a build", hasWait: true,
		},
		{
			name: "a wait holds a decision too", category: CategoryDecision,
			issue:   model.Issue{Metadata: []byte(`{"wait":"capture"}`)},
			waiting: true, waitingOn: "a capture", hasWait: true,
		},
		{
			name: "design with a capture link is ready", category: CategoryDesign,
			issue: model.Issue{Metadata: []byte(`{` + captureLink + `}`)},
			ready: true,
		},
		{
			name: "design with only a build link is waiting", category: CategoryDesign,
			issue:   model.Issue{Description: "Next artifact: a mock.", Metadata: []byte(`{"link.build":[{"url":"https://example.com/b"}]}`)},
			waiting: true, waitingOn: "a mock",
		},
		{
			name: "design with neither wait nor link guesses from the description", category: CategoryDesign,
			issue:   model.Issue{Description: "Next artifact: poet direction, then an HTML mock."},
			waiting: true, waitingOn: "poet direction, then an HTML mock",
		},
		{name: "playtest is ready", category: CategoryPlaytest, issue: model.Issue{}, ready: true},
		{name: "spec is ready", category: CategorySpec, issue: model.Issue{}, ready: true},
		{name: "decision without links is neither", category: CategoryDecision, issue: model.Issue{}},
		{
			name: "decision with a mock is ready", category: CategoryDecision,
			issue: model.Issue{Metadata: []byte(`{` + mockLink + `}`)}, ready: true,
		},
		{
			name: "an answer newer than the question waits on the agent", category: CategoryDesign,
			issue: model.Issue{Comments: []*model.Comment{
				{Text: "bd-kind: answer\nDecision: (a) compact", Author: "jon", CreatedAt: at(1)},
			}},
			waiting: true, waitingOn: answeredWaitingOn, answered: true, answeredText: "Decision: (a) compact",
		},
		{
			name: "the legacy answer prefix counts, with CRLF and blank space", category: CategorySpec,
			issue: model.Issue{Comments: []*model.Comment{
				{Text: "\r\n bd-kind: answer\r\nDecision: option A", CreatedAt: at(1)},
			}},
			waiting: true, waitingOn: answeredWaitingOn, answered: true, answeredText: "Decision: option A",
		},
		{
			name: "the newest answer is quoted", category: CategoryPlaytest,
			issue: model.Issue{Comments: []*model.Comment{
				{Text: "bd-kind: answer\nDecision: first", CreatedAt: at(1)},
				{Text: "bd-kind: answer\nDecision: second", CreatedAt: at(2)},
				{Text: "bd-kind: answer\nDecision: stale", CreatedAt: at(0)},
			}},
			waiting: true, waitingOn: answeredWaitingOn, answered: true, answeredText: "Decision: second",
		},
		{
			name: "an answer older than a new link no longer stands", category: CategoryDesign,
			issue: model.Issue{
				Metadata: []byte(`{` + mockLink + `}`),
				Comments: []*model.Comment{{Text: "bd-kind: answer\nDecision: (a)", CreatedAt: at(-2)}},
			},
			ready: true,
		},
		{
			name: "an answer older than a new wait no longer stands", category: CategoryDesign,
			issue: model.Issue{
				Metadata: []byte(`{"wait":"mock","wait_at":"2026-11-29T13:00:00Z"}`),
				Comments: []*model.Comment{{Text: "bd-kind: answer\nDecision: (a)", CreatedAt: at(1)}},
			},
			waiting: true, waitingOn: "a mock", hasWait: true,
		},
		{
			name: "an answer newer than a wait and its link stands", category: CategoryDesign,
			issue: model.Issue{
				Metadata: []byte(`{` + mockLink + `,"wait":"mock","wait_at":"2026-11-29T10:00:00Z"}`),
				Comments: []*model.Comment{{Text: "bd-kind: answer\nDecision: (a)", CreatedAt: at(1)}},
			},
			waiting: true, waitingOn: answeredWaitingOn, hasWait: true, answered: true, answeredText: "Decision: (a)",
		},
		{
			name: "a decision never counts as answered", category: CategoryDecision,
			issue: model.Issue{Comments: []*model.Comment{{Text: "bd-kind: answer\nDecision: (a)", CreatedAt: at(1)}}},
		},
		{
			name: "other kinds are not answers", category: CategoryPlaytest,
			issue: model.Issue{Comments: []*model.Comment{{Text: "bd-kind: handoff\nDecision: (a)", CreatedAt: at(1)}, {Text: "Decision: plain", CreatedAt: at(1)}}},
			ready: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rd := ReadinessOf(tt.issue, tt.category, Links(tt.issue))
			if rd.Ready != tt.ready || rd.Waiting != tt.waiting || rd.WaitingOn != tt.waitingOn {
				t.Fatalf("readiness = ready %v waiting %v on %q; want %v %v %q", rd.Ready, rd.Waiting, rd.WaitingOn, tt.ready, tt.waiting, tt.waitingOn)
			}
			if (rd.Wait != nil) != tt.hasWait {
				t.Errorf("wait = %+v, want present %v", rd.Wait, tt.hasWait)
			}
			if (rd.Answer != nil) != tt.answered || (tt.answered && rd.Answer.Text != tt.answeredText) {
				t.Errorf("answer = %+v, want answered %v %q", rd.Answer, tt.answered, tt.answeredText)
			}
		})
	}
}

// The sort puts beads that are not waiting first, then ready ones, and the
// inbox and QuestionCountsOf agree on who waits.
func TestInboxCategoriesWaitingAndCounts(t *testing.T) {
	issues := []model.Issue{
		{ID: "dec", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsDecision}},
		{ID: "spec", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsSpec}},
		{ID: "play", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsPlaytest}},
		{ID: "cap", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsDesign},
			Metadata: []byte(`{"link.capture":[{"url":"https://example.com/c"}]}`)},
		{ID: "old", Status: model.StatusOpen, Priority: 0, Labels: []string{LabelNeedsDesign}, Description: "Next artifact: a mock."},
		{ID: "wait", Status: model.StatusOpen, Priority: 0, Labels: []string{LabelNeedsDesign},
			Metadata: []byte(`{"link.mock":[{"url":"https://example.com/m"}],"wait":"mock","wait_note":"the new mock","wait_at":"2026-11-29T12:00:00Z","wait_by":"coder"}`)},
		{ID: "ans", Status: model.StatusOpen, Priority: 1, Labels: []string{LabelNeedsDesign},
			Description: "Options: (a) yes; (b) no.",
			Comments:    []*model.Comment{{Text: "bd-kind: answer\nDecision: (a) yes", CreatedAt: at(0)}}},
		{ID: "both", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsPlaytest, LabelNeedsSpec}},
		{ID: "closed", Status: model.StatusClosed, Labels: []string{LabelNeedsPlaytest}},
	}
	in := BuildInbox(issues, nil)
	items := map[string]InboxItem{}
	var order []string
	for _, it := range in.Items() {
		items[it.ID] = it
		order = append(order, it.ID)
	}
	if in.Total != 8 || in.Waiting != 3 {
		t.Fatalf("totals: total %d waiting %d", in.Total, in.Waiting)
	}
	for id, want := range map[string]struct {
		category          string
		ready, waiting    bool
		waitingOn, waitOn string
	}{
		"dec":  {category: "decision"},
		"spec": {category: "spec", ready: true},
		"play": {category: "playtest", ready: true},
		"cap":  {category: "design", ready: true},
		"old":  {category: "design", waiting: true, waitingOn: "a mock"},
		"wait": {category: "design", waiting: true, waitingOn: "the new mock", waitOn: "mock"},
		"ans":  {category: "design", waiting: true, waitingOn: answeredWaitingOn},
		"both": {category: "spec", ready: true},
	} {
		it := items[id]
		gotWaitOn := ""
		if it.Wait != nil {
			gotWaitOn = it.Wait.On
		}
		if it.Category != want.category || it.ReadyToJudge != want.ready || it.Waiting != want.waiting || it.WaitingOn != want.waitingOn || gotWaitOn != want.waitOn {
			t.Errorf("%s = category %q ready %v waiting %v on %q wait %q; want %+v", id, it.Category, it.ReadyToJudge, it.Waiting, it.WaitingOn, gotWaitOn, want)
		}
	}
	if items["both"].Label != LabelNeedsSpec || items["both"].Category != CategorySpec {
		t.Errorf("both: label %q category %q, want the first awaiting label", items["both"].Label, items["both"].Category)
	}
	if a := items["ans"].Answer; a == nil || a.Text != "Decision: (a) yes" || len(items["ans"].Options) != 0 {
		t.Errorf("ans: answer %+v options %v, want the answer quoted and no options", a, items["ans"].Options)
	}
	// Priority 0 waiting beads come after every bead that is not waiting.
	pos := map[string]int{}
	for i, id := range order {
		pos[id] = i
	}
	for _, w := range []string{"old", "wait", "ans"} {
		for _, n := range []string{"dec", "spec", "play", "cap", "both"} {
			if pos[w] < pos[n] {
				t.Errorf("waiting %s sorts before %s: %v", w, n, order)
			}
		}
	}
	if pos["spec"] > pos["dec"] && pos["play"] > pos["dec"] {
		t.Errorf("ready beads must sort before the not-ready decision: %v", order)
	}

	qc := QuestionCountsOf(issues)
	want := QuestionCounts{Decision: 1, Spec: 2, Design: 1, Playtest: 1, Waiting: 3}
	if qc != want {
		t.Fatalf("QuestionCounts = %+v, want %+v", qc, want)
	}
	awaiting, _ := BadgeCounts(issues)
	if sum := qc.Decision + qc.Spec + qc.Design + qc.Playtest + qc.Waiting; sum != awaiting || awaiting != in.Total {
		t.Errorf("sum %d, awaiting %d, inbox total %d must agree", sum, awaiting, in.Total)
	}
	if qc.Waiting != in.Waiting {
		t.Errorf("waiting: counts %d, inbox %d", qc.Waiting, in.Waiting)
	}
}
