package agentdesk

import (
	"reflect"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

func TestApprovalState(t *testing.T) {
	if ApprovalState(model.Issue{}) != "" {
		t.Fatal("no approval expected")
	}
	if ApprovalState(model.Issue{Labels: []string{"needs-approval"}}) != ApprovalPending {
		t.Fatal("the label alone means pending")
	}
	if ApprovalState(model.Issue{Labels: []string{"needs-approval"}, Metadata: []byte(`{"approval":"approved"}`)}) != ApprovalApproved {
		t.Fatal("metadata state wins over the label")
	}
	if ApprovalState(model.Issue{Metadata: []byte(`{"approval":"rejected"}`)}) != ApprovalRejected {
		t.Fatal("rejected metadata")
	}
	if ApprovalState(model.Issue{Metadata: []byte(`{"approval":"pending"}`)}) != ApprovalPending {
		t.Fatal("pending metadata without the label")
	}
}

func TestApprovalOf(t *testing.T) {
	if ApprovalOf(model.Issue{}) != nil {
		t.Fatal("not in the flow")
	}
	got := ApprovalOf(model.Issue{Metadata: []byte(`{"approval":"rejected","approval_at":"2026-03-04T09:00:00Z","approval_by":"jon","approval_note":"not now"}`)})
	if got == nil || got.State != ApprovalRejected || got.By != "jon" || got.Note != "not now" ||
		got.At == nil || !got.At.Equal(time.Date(2026, 3, 4, 9, 0, 0, 0, time.UTC)) {
		t.Fatalf("record = %+v", got)
	}
	if got := ApprovalOf(model.Issue{Labels: []string{"needs-approval"}}); got == nil || got.State != ApprovalPending || got.At != nil {
		t.Fatalf("label-only record = %+v", got)
	}
}

func TestBuildApprovals(t *testing.T) {
	at := func(d int) time.Time { return time.Date(2026, 11, d, 9, 0, 0, 0, time.UTC) }
	parent := func(id string) []*model.Dependency {
		return []*model.Dependency{{DependsOnID: id, Type: model.DepParentChild}}
	}
	pending := []string{"needs-approval"}
	issues := []model.Issue{
		{ID: "e1", Title: "Epic one", IssueType: model.TypeEpic, Status: model.StatusOpen, CreatedAt: at(1)},
		{ID: "e2", Title: "Epic two", IssueType: model.TypeEpic, Status: model.StatusOpen, CreatedAt: at(1)},
		{ID: "e3", Title: "Epic three", IssueType: model.TypeEpic, Status: model.StatusOpen, CreatedAt: at(1)},
		// e1: a P2 old, a P1 new, a P1 older, a P1 as old with a later id.
		{ID: "e1.a", Title: "a", Priority: 2, Status: model.StatusOpen, CreatedAt: at(2), Labels: pending, Dependencies: parent("e1")},
		{ID: "e1.b", Title: "b", Priority: 1, Status: model.StatusOpen, CreatedAt: at(9), Labels: pending, Dependencies: parent("e1")},
		{ID: "e1.c", Title: "c", Priority: 1, Status: model.StatusOpen, CreatedAt: at(5), Labels: pending, Dependencies: parent("e1")},
		{ID: "e1.d", Title: "d", Priority: 1, Status: model.StatusOpen, CreatedAt: at(5), Labels: pending, Dependencies: parent("e1")},
		// e2: best priority P1 like e1, but its oldest item (day 1) is older than e1's (day 2, the P2).
		{ID: "e2.a", Title: "a", Priority: 1, Status: model.StatusInProgress, CreatedAt: at(1), Labels: pending, Dependencies: parent("e2"),
			Metadata: []byte(`{"approval":"pending"}`)},
		// e3: a P0 beats the others whatever its age.
		{ID: "e3.a", Title: "a", Priority: 0, Status: model.StatusOpen, CreatedAt: at(20), Labels: pending, Dependencies: parent("e3")},
		// No epic: always last, even at P0.
		{ID: "solo", Title: "solo", Priority: 0, Status: model.StatusOpen, CreatedAt: at(1), Labels: pending},
		// Absent: approved, rejected, closed, closed with the label, wrong label.
		{ID: "x.approved", Status: model.StatusOpen, Labels: pending, Metadata: []byte(`{"approval":"approved"}`), Dependencies: parent("e1")},
		{ID: "x.rejected", Status: model.StatusOpen, Labels: pending, Metadata: []byte(`{"approval":"rejected"}`), Dependencies: parent("e1")},
		{ID: "x.closed", Status: model.StatusClosed, Labels: pending, Dependencies: parent("e1")},
		{ID: "x.plain", Status: model.StatusOpen, Labels: []string{"needs-decision"}},
	}
	a := BuildApprovals(issues)

	var ids []string
	for _, it := range a.Items() {
		ids = append(ids, it.ID)
	}
	want := []string{
		"e3.a",                         // P0 group first
		"e2.a",                         // P1, its oldest item before e1's
		"e1.c", "e1.d", "e1.b", "e1.a", // P1 oldest first, id tie-break, then P2
		"solo", // no epic last
	}
	if a.Total != 7 || !reflect.DeepEqual(ids, want) {
		t.Fatalf("total=%d ids=%v, want %v", a.Total, ids, want)
	}
	var epics []string
	for _, g := range a.Groups {
		epics = append(epics, g.Epic)
	}
	if !reflect.DeepEqual(epics, []string{"e3", "e2", "e1", NoEpic}) {
		t.Fatalf("groups = %v", epics)
	}
	if g := a.Groups[2]; g.EpicTitle != "Epic one" || g.Items[0].Epic != "e1" || g.Items[0].State != ApprovalPending || g.Items[0].IssueType != "" {
		t.Fatalf("group = %+v", g)
	}
	if ApprovalCount(issues) != a.Total {
		t.Fatalf("ApprovalCount = %d, total = %d", ApprovalCount(issues), a.Total)
	}
}

func TestBuildApprovalsFields(t *testing.T) {
	created := time.Date(2026, 11, 2, 8, 0, 0, 0, time.UTC)
	a := BuildApprovals([]model.Issue{{
		ID: "x-1", Title: "Do it", IssueType: model.TypeFeature, Priority: 3, Status: model.StatusOpen,
		CreatedAt: created, CreatedBy: "agent-7", Labels: []string{"needs-approval"},
	}})
	if len(a.Groups) != 1 || len(a.Groups[0].Items) != 1 {
		t.Fatalf("approvals = %+v", a)
	}
	got := a.Groups[0].Items[0]
	if got.ID != "x-1" || got.Title != "Do it" || got.IssueType != "feature" || got.Priority != 3 ||
		!got.CreatedAt.Equal(created) || got.CreatedBy != "agent-7" || got.State != ApprovalPending || got.Epic != NoEpic {
		t.Fatalf("item = %+v", got)
	}
	if empty := BuildApprovals(nil); empty.Total != 0 || len(empty.Items()) != 0 {
		t.Fatalf("empty = %+v", empty)
	}
}
