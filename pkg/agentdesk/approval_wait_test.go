package agentdesk

import (
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// A bead sent back for changes carries the wait it was sent back with (bd
// approval --revise --wait-on, beads-zun.9), in the list and in its record; a
// wait on any other state is not shown.
func TestApprovalWait(t *testing.T) {
	waiting := model.Issue{ID: "w", Status: model.StatusOpen, Labels: []string{"needs-approval"}, Metadata: []byte(
		`{"approval":"changes_requested","approval_at":"2026-03-05T08:00:00Z","approval_note":"need a capture to decide","approval_wait":"capture","wait":"capture","wait_at":"2026-03-05T08:00:00Z","wait_by":"jon"}`)}
	plain := model.Issue{ID: "p", Status: model.StatusOpen, Labels: []string{"needs-approval"}, Metadata: []byte(
		`{"approval":"changes_requested","approval_note":"rename it"}`)}
	pending := model.Issue{ID: "q", Status: model.StatusOpen, Labels: []string{"needs-approval"}, Metadata: []byte(
		`{"approval":"pending","wait":"build"}`)}

	if rec := ApprovalOf(waiting); rec == nil || rec.Wait == nil || rec.Wait.On != "capture" || rec.Wait.By != "jon" || rec.Wait.At == nil {
		t.Fatalf("waiting record = %+v", rec)
	}
	if rec := ApprovalOf(plain); rec == nil || rec.Wait != nil {
		t.Fatalf("plain record = %+v", rec)
	}
	if rec := ApprovalOf(pending); rec == nil || rec.Wait != nil {
		t.Fatalf("a pending bead shows no wait, got %+v", rec)
	}

	got := BuildApprovals([]model.Issue{waiting, plain, pending}).Items()
	byID := map[string]ApprovalItem{}
	for _, it := range got {
		byID[it.ID] = it
	}
	if len(byID) != 3 {
		t.Fatalf("items = %+v", got)
	}
	if w := byID["w"].Wait; w == nil || w.On != "capture" || byID["w"].ChangesNote != "need a capture to decide" {
		t.Fatalf("waiting item = %+v", byID["w"])
	}
	if byID["p"].Wait != nil || byID["q"].Wait != nil {
		t.Fatalf("only the sent-back bead with a wait carries one: p=%+v q=%+v", byID["p"].Wait, byID["q"].Wait)
	}
}
