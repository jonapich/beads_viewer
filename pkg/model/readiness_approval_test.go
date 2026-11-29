package model

import (
	"testing"
	"time"
)

// bd ready excludes a bead labelled needs-approval, so the readiness index
// (behind the snapshot's Ready count) must too, while the bead still gates what
// it blocks until it is done.
func TestReadinessIndex_WithholdsNeedsApproval(t *testing.T) {
	now := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	for name, build := range map[string]func([]Issue) *ReadinessIndex{
		"slice": NewReadinessIndex,
		"map": func(issues []Issue) *ReadinessIndex {
			m := make(map[string]Issue, len(issues))
			for _, issue := range issues {
				m[issue.ID] = issue
			}
			return NewReadinessIndexFromMap(m, nil)
		},
	} {
		t.Run(name, func(t *testing.T) {
			issues := []Issue{
				{ID: "pending", Status: StatusOpen, IssueType: TypeTask, Labels: []string{"other", LabelNeedsApproval}},
				{ID: "pending-wip", Status: StatusInProgress, IssueType: TypeTask, Labels: []string{LabelNeedsApproval}},
				{ID: "approved", Status: StatusOpen, IssueType: TypeTask, Labels: []string{"other"}},
				{ID: "after", Status: StatusOpen, IssueType: TypeTask, Dependencies: []*Dependency{{IssueID: "after", DependsOnID: "pending", Type: DepBlocks}}},
			}
			r := build(issues)
			if r.Ready("pending", now) || r.Ready("pending-wip", now) || r.Claimable("pending", now) {
				t.Error("a needs-approval bead is neither ready nor claimable")
			}
			if !r.Ready("approved", now) || !r.Claimable("approved", now) {
				t.Error("a bead without the label stays ready")
			}
			if r.Ready("after", now) {
				t.Error("a bead blocked by the pending one is not ready")
			}
			// Once approved (the label comes off) it is ready again.
			issues[0].Labels = []string{"other"}
			if again := build(issues); !again.Ready("pending", now) || again.Ready("after", now) {
				t.Errorf("after approval: pending ready=%v, after ready=%v", again.Ready("pending", now), again.Ready("after", now))
			}
		})
	}
}

func TestIssueHasLabel(t *testing.T) {
	issue := Issue{Labels: []string{"a", "b"}}
	if !issue.HasLabel("b") || issue.HasLabel("c") || (Issue{}).HasLabel("a") {
		t.Fatal("HasLabel")
	}
}
