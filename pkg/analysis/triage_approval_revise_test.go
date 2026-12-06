package analysis

import (
	"strings"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// A bead the user sent back for changes keeps needs-approval, so it stays
// withheld; its action and reasons tell the agent to revise it and run
// bd approval --request instead of waiting for the user.
func TestTriage_ChangesRequestedHint(t *testing.T) {
	now := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	stale := now.Add(-45 * 24 * time.Hour)
	back := model.Issue{
		ID: "SENT-BACK", Title: "Sent back", Status: model.StatusOpen, IssueType: model.TypeTask, Priority: 0,
		Labels: []string{model.LabelNeedsApproval}, Metadata: []byte(`{"approval":"changes_requested"}`),
		CreatedAt: stale, UpdatedAt: stale,
	}
	pending := model.Issue{
		ID: "PENDING", Title: "Pending", Status: model.StatusOpen, IssueType: model.TypeTask, Priority: 1,
		Labels: []string{model.LabelNeedsApproval}, CreatedAt: stale, UpdatedAt: stale,
	}
	if !isWithheldIssue(&back) || !sentBackForChanges(&back) || sentBackForChanges(&pending) || sentBackForChanges(nil) {
		t.Fatal("sentBackForChanges / isWithheldIssue misjudge the sent-back bead")
	}

	res := ComputeTriageWithOptionsAndTime([]model.Issue{back, pending}, TriageOptions{TopN: 20, WaitForPhase2: true}, now)
	got := map[string]Recommendation{}
	for _, r := range res.Recommendations {
		got[r.ID] = r
	}
	r, ok := got["SENT-BACK"]
	if !ok {
		t.Fatal("SENT-BACK missing from the unscoped recommendations")
	}
	if r.Claimable || !strings.Contains(r.Action, "Changes requested by the user") || !strings.Contains(r.Action, "bd approval <id> --request") {
		t.Fatalf("sent-back action = %q (claimable %t)", r.Action, r.Claimable)
	}
	if !slicesContain(r.Reasons, "Changes requested by the user") {
		t.Fatalf("sent-back reasons = %q", r.Reasons)
	}
	if p := got["PENDING"]; !strings.Contains(p.Action, "approval") || strings.Contains(p.Action, "Changes requested") {
		t.Fatalf("pending action = %q", p.Action)
	}
}

func slicesContain(list []string, part string) bool {
	for _, s := range list {
		if strings.Contains(s, part) {
			return true
		}
	}
	return false
}
