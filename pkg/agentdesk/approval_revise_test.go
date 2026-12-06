package agentdesk

import (
	"reflect"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

func TestApprovalHeld(t *testing.T) {
	for state, want := range map[string]bool{
		ApprovalPending: true, ApprovalChangesRequested: true,
		ApprovalApproved: false, ApprovalRejected: false, "": false,
	} {
		if got := ApprovalHeld(state); got != want {
			t.Errorf("ApprovalHeld(%q) = %t, want %t", state, got, want)
		}
	}
}

// A bead sent back for changes is listed, with its note and when, after the
// pending ones of its group, and counted apart: Total, Deferred and
// ApprovalCountAt (the tab count and the nav badge) are the pending ones only.
func TestBuildApprovalsChangesRequested(t *testing.T) {
	at := func(d int) time.Time { return time.Date(2026, 11, d, 9, 0, 0, 0, time.UTC) }
	pending := []string{"needs-approval"}
	issues := []model.Issue{
		// The sent-back bead is the most urgent and the oldest, and still sorts last.
		{ID: "back", Title: "back", Priority: 0, Status: model.StatusOpen, CreatedAt: at(1), Labels: pending,
			Metadata: []byte(`{"approval":"changes_requested","approval_at":"2026-11-05T10:00:00Z","approval_by":"jon","approval_note":"split it"}`)},
		{ID: "p1", Title: "p1", Priority: 3, Status: model.StatusOpen, CreatedAt: at(9), Labels: pending},
		{ID: "p2", Title: "p2", Priority: 2, Status: model.StatusOpen, CreatedAt: at(8), Labels: pending},
		// Closed: not listed even in that state.
		{ID: "closed", Status: model.StatusClosed, Labels: pending, Metadata: []byte(`{"approval":"changes_requested"}`)},
	}
	a := BuildApprovalsAt(issues, at(10))

	var ids []string
	for _, it := range a.Items() {
		ids = append(ids, it.ID)
	}
	if want := []string{"p2", "p1", "back"}; !reflect.DeepEqual(ids, want) {
		t.Fatalf("ids = %v, want %v", ids, want)
	}
	if a.Total != 2 || a.Deferred != 0 || a.ChangesRequested != 1 {
		t.Fatalf("total=%d deferred=%d changes_requested=%d, want 2 0 1", a.Total, a.Deferred, a.ChangesRequested)
	}
	back := a.Groups[0].Items[2]
	if back.State != ApprovalChangesRequested || back.ChangesNote != "split it" ||
		back.ChangesAt == nil || !back.ChangesAt.Equal(time.Date(2026, 11, 5, 10, 0, 0, 0, time.UTC)) {
		t.Fatalf("sent-back item = %+v", back)
	}
	if p := a.Groups[0].Items[0]; p.State != ApprovalPending || p.ChangesNote != "" || p.ChangesAt != nil {
		t.Fatalf("pending item carries change fields: %+v", p)
	}
	if got := ApprovalCountAt(issues, at(10)); got != 2 {
		t.Fatalf("ApprovalCountAt = %d, want the 2 pending ones", got)
	}
}
