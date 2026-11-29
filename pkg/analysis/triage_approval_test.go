package analysis

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// A bead labelled needs-approval waits for the user and bd ready excludes it, so
// bv must never recommend claiming it: not in top_picks, quick_wins, the
// actionable-only recommendations that --robot-next picks from, nor as a
// claimable recommendation.
func TestTriage_WithholdsNeedsApproval(t *testing.T) {
	now := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	stale := now.Add(-45 * 24 * time.Hour)

	issues := []model.Issue{
		// The most attractive bead of the tracker: P0 and a hub, but unapproved.
		{ID: "APPROVE-ME", Title: "Waits for the user", Status: model.StatusOpen, IssueType: model.TypeTask, Priority: 0, Labels: []string{model.LabelNeedsApproval}, CreatedAt: stale, UpdatedAt: stale},
		{ID: "READY-HUB", Title: "Actionable hub", Status: model.StatusOpen, IssueType: model.TypeBug, Priority: 1, CreatedAt: stale, UpdatedAt: stale},
	}
	for i := 0; i < 6; i++ {
		id := fmt.Sprintf("DOWN-%d", i)
		blocker := "APPROVE-ME"
		if i%2 == 1 {
			blocker = "READY-HUB"
		}
		issues = append(issues, model.Issue{
			ID: id, Title: "Downstream item", Status: model.StatusOpen, IssueType: model.TypeTask, Priority: 1,
			CreatedAt: stale, UpdatedAt: stale,
			Dependencies: []*model.Dependency{{IssueID: id, DependsOnID: blocker, Type: model.DepBlocks}},
		})
	}

	res := ComputeTriageWithOptionsAndTime(issues, TriageOptions{TopN: 20, WaitForPhase2: true}, now)
	for _, pick := range res.QuickRef.TopPicks {
		if pick.ID == "APPROVE-ME" {
			t.Fatalf("needs-approval bead leaked into TopPicks: %+v", res.QuickRef.TopPicks)
		}
	}
	for _, qw := range res.QuickWins {
		if qw.ID == "APPROVE-ME" {
			t.Fatalf("needs-approval bead leaked into QuickWins: %+v", res.QuickWins)
		}
	}
	var found bool
	for _, r := range res.Recommendations {
		if r.ID != "APPROVE-ME" {
			continue
		}
		found = true
		if r.Claimable {
			t.Fatal("a needs-approval bead must not be Claimable")
		}
		if r.Action == "Start work on this issue" || !strings.Contains(r.Action, "approval") {
			t.Fatalf("action = %q, want the approval hint", r.Action)
		}
		for _, reason := range r.Reasons {
			if strings.Contains(reason, "available for work") {
				t.Fatalf("claimable reason on a needs-approval bead: %q", reason)
			}
		}
	}
	if !found {
		t.Fatal("APPROVE-ME missing from the unscoped recommendations")
	}

	// What --robot-next and the claimable lists read: ActionableOnly drops it.
	actionable := ComputeTriageWithOptionsAndTime(issues, TriageOptions{TopN: 20, ActionableOnly: true, WaitForPhase2: true}, now)
	for _, r := range actionable.Recommendations {
		if r.ID == "APPROVE-ME" {
			t.Fatal("needs-approval bead leaked into ActionableOnly recommendations")
		}
	}
	if len(actionable.Recommendations) == 0 || actionable.Recommendations[0].ID != "READY-HUB" {
		t.Fatalf("first actionable pick = %+v, want READY-HUB", actionable.Recommendations)
	}

	// Approving it (the label comes off) puts it back in play.
	issues[0].Labels = nil
	back := ComputeTriageWithOptionsAndTime(issues, TriageOptions{TopN: 20, ActionableOnly: true, WaitForPhase2: true}, now)
	var returned bool
	for _, r := range back.Recommendations {
		returned = returned || r.ID == "APPROVE-ME"
	}
	if !returned {
		t.Fatal("an approved bead should be recommended again")
	}
}

func TestIsWithheldIssueNeedsApproval(t *testing.T) {
	if !isWithheldIssue(&model.Issue{Labels: []string{"x", model.LabelNeedsApproval}}) {
		t.Error("a needs-approval bead is withheld")
	}
	if isWithheldIssue(&model.Issue{Labels: []string{"needs-decision"}}) || isWithheldIssue(nil) {
		t.Error("other labels and nil are not withheld")
	}
}
