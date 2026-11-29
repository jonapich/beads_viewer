package agentdesk

import (
	"slices"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

func TestDeferredAt(t *testing.T) {
	now := readinessBase
	future, past := at(48), at(-48)
	for name, tc := range map[string]struct {
		issue model.Issue
		want  bool
	}{
		"open":                    {model.Issue{Status: model.StatusOpen}, false},
		"status deferred":         {model.Issue{Status: model.StatusDeferred}, true},
		"status deferred, mixed":  {model.Issue{Status: " Deferred "}, true},
		"deferred with a date":    {model.Issue{Status: model.StatusDeferred, DeferUntil: &future}, true},
		"snooze that has lapsed":  {model.Issue{Status: model.StatusOpen, DeferUntil: &past}, false},
		"open with a future date": {model.Issue{Status: model.StatusOpen, DeferUntil: &future}, true},
		"in progress":             {model.Issue{Status: model.StatusInProgress}, false},
	} {
		if got := DeferredAt(tc.issue, now); got != tc.want {
			t.Errorf("%s: DeferredAt = %v, want %v", name, got, tc.want)
		}
	}
}

func TestDeferReasonOf(t *testing.T) {
	if got := DeferReasonOf(model.Issue{}); got != "" {
		t.Errorf("no metadata: %q", got)
	}
	if got := DeferReasonOf(model.Issue{Metadata: []byte(`{"defer_reason":"  waiting for art "}`)}); got != "waiting for art" {
		t.Errorf("reason = %q", got)
	}
}

// A deferred question is set aside whatever its readiness: it sorts last, keeps
// its date and reason, and is counted in Deferred only, so the four tab counts,
// Waiting and Deferred still add up to the awaiting total.
func TestInboxDeferredSectionAndCounts(t *testing.T) {
	until := at(24 * 7)
	issues := []model.Issue{
		{ID: "dec", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsDecision}},
		{ID: "play", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsPlaytest}},
		{ID: "wait", Status: model.StatusOpen, Priority: 2, Labels: []string{LabelNeedsDesign}, Description: "Next artifact: a mock."},
		// Deferred, P0 and ready: still after everything else.
		{ID: "ice", Status: model.StatusDeferred, Priority: 0, Labels: []string{LabelNeedsPlaytest},
			Metadata: []byte(`{"defer_reason":"after the demo"}`)},
		// A snooze, and also waiting on the agent: deferred wins.
		{ID: "snooze", Status: model.StatusDeferred, DeferUntil: &until, Priority: 1, Labels: []string{LabelNeedsDesign}, Description: "Next artifact: a mock."},
		{ID: "closed", Status: model.StatusClosed, Labels: []string{LabelNeedsPlaytest}},
	}
	in := BuildInboxAt(issues, nil, readinessBase)
	var order []string
	items := map[string]InboxItem{}
	for _, it := range in.Items() {
		order = append(order, it.ID)
		items[it.ID] = it
	}
	if want := []string{"play", "dec", "wait", "ice", "snooze"}; !slices.Equal(order, want) {
		// Not waiting first (ready before the decision), waiting, then the deferred by priority.
		t.Fatalf("order = %v, want %v", order, want)
	}
	if in.Total != 5 || in.Deferred != 2 || in.Waiting != 1 || in.Ready != 1 {
		t.Fatalf("totals: total %d deferred %d waiting %d ready %d", in.Total, in.Deferred, in.Waiting, in.Ready)
	}
	ice, snooze := items["ice"], items["snooze"]
	if !ice.Deferred || ice.DeferReason != "after the demo" || ice.DeferUntil != nil {
		t.Errorf("ice = %+v", ice)
	}
	if !snooze.Deferred || snooze.DeferUntil == nil || !snooze.DeferUntil.Equal(until) || snooze.DeferReason != "" || !snooze.Waiting {
		t.Errorf("snooze = %+v", snooze)
	}
	if items["dec"].Deferred || items["dec"].DeferUntil != nil {
		t.Errorf("an open question is not deferred: %+v", items["dec"])
	}

	qc := QuestionCountsAt(issues, readinessBase)
	want := QuestionCounts{Decision: 1, Playtest: 1, Waiting: 1, Deferred: 2}
	if qc != want {
		t.Fatalf("QuestionCounts = %+v, want %+v", qc, want)
	}
	awaiting, _ := BadgeCounts(issues)
	if sum := qc.Decision + qc.Spec + qc.Design + qc.Playtest + qc.Waiting + qc.Deferred; sum != awaiting || awaiting != in.Total {
		t.Errorf("sum %d, awaiting %d, inbox total %d must agree", sum, awaiting, in.Total)
	}
	if qc.Waiting != in.Waiting || qc.Deferred != in.Deferred {
		t.Errorf("counts waiting %d deferred %d, inbox %d and %d", qc.Waiting, qc.Deferred, in.Waiting, in.Deferred)
	}
	// The groups' ready counts leave the deferred out.
	for _, g := range in.Groups {
		if g.Ready != 1 {
			t.Errorf("group %q ready = %d, want 1", g.Epic, g.Ready)
		}
	}
}

// A snooze set through a date alone lapses with the clock.
func TestInboxDeferUntilLapses(t *testing.T) {
	until := at(24)
	issues := []model.Issue{{ID: "s", Status: model.StatusOpen, DeferUntil: &until, Labels: []string{LabelNeedsSpec}}}
	if in := BuildInboxAt(issues, nil, readinessBase); in.Deferred != 1 {
		t.Fatalf("before the date: %+v", in)
	}
	if in := BuildInboxAt(issues, nil, readinessBase.Add(48*time.Hour)); in.Deferred != 0 || in.Items()[0].Deferred {
		t.Fatalf("after the date: %+v", in)
	}
}

// A deferred approval is listed last in its group, with its date and reason, and
// is left out of ApprovalCountAt (the tab count and the nav badge).
func TestApprovalsDeferred(t *testing.T) {
	until := at(24 * 7)
	issues := []model.Issue{
		{ID: "late", Status: model.StatusOpen, Priority: 3, Labels: []string{LabelNeedsApproval}, CreatedAt: at(-5)},
		{ID: "ice", Status: model.StatusDeferred, DeferUntil: &until, Priority: 0, Labels: []string{LabelNeedsApproval}, CreatedAt: at(-9),
			Metadata: []byte(`{"defer_reason":"after the demo"}`)},
		{ID: "soon", Status: model.StatusOpen, Priority: 1, Labels: []string{LabelNeedsApproval}, CreatedAt: at(-3)},
	}
	a := BuildApprovalsAt(issues, readinessBase)
	var order []string
	for _, it := range a.Items() {
		order = append(order, it.ID)
	}
	if want := []string{"soon", "late", "ice"}; !slices.Equal(order, want) || a.Total != 3 || a.Deferred != 1 {
		t.Fatalf("order %v total %d deferred %d", order, a.Total, a.Deferred)
	}
	ice := a.Items()[2]
	if !ice.Deferred || ice.DeferReason != "after the demo" || ice.DeferUntil == nil || !ice.DeferUntil.Equal(until) {
		t.Fatalf("ice = %+v", ice)
	}
	if got := ApprovalCountAt(issues, readinessBase); got != a.Total-a.Deferred {
		t.Fatalf("ApprovalCountAt = %d, want total %d less deferred %d", got, a.Total, a.Deferred)
	}
}
