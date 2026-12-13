package tracker

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

// ReviseApproval with a wait (beads-zun.9): bd gets --wait-on only when one is
// named, and the fallback records the wait metadata without bd's marker.
func TestReviseApprovalWaitOn(t *testing.T) {
	local := "local-1"
	note := "need a capture to decide"

	t.Run("bd appends --wait-on", func(t *testing.T) {
		fb := &fakeBackend{}
		if _, err := newTestClient(t, "bd", "x.db", fb).ReviseApproval(context.Background(), note, "capture"); err != nil {
			t.Fatal(err)
		}
		want := []string{"approval", "--json", "--revise", "--note=" + note, "--wait-on=capture", "--", local}
		if got := fb.runs(); len(got) != 1 || !slices.Equal(got[0], want) {
			t.Fatalf("runs = %q\nwant %q", got, want)
		}
	})
	t.Run("br marks the wait in metadata", func(t *testing.T) {
		fb := &fakeBackend{}
		if _, err := newTestClient(t, "br", "x.db", fb).ReviseApproval(context.Background(), note, "build"); err != nil {
			t.Fatal(err)
		}
		got := fb.runs()
		if len(got) != 2 || got[0][0] != "comments" || got[1][0] != "update" {
			t.Fatalf("runs = %q", got)
		}
		update := got[1]
		for _, want := range []string{"--set-metadata=wait=build", "--set-metadata=wait_by=bv", "--set-metadata=approval=changes_requested"} {
			if !slices.Contains(update, want) {
				t.Errorf("update lacks %q: %q", want, update)
			}
		}
		i := slices.IndexFunc(update, func(a string) bool { return strings.HasPrefix(a, "--set-metadata=wait_at=") })
		if i < 0 {
			t.Fatalf("update lacks wait_at: %q", update)
		}
		if _, err := time.Parse(time.RFC3339, strings.TrimPrefix(update[i], "--set-metadata=wait_at=")); err != nil {
			t.Errorf("wait_at: %v", err)
		}
		// bd's marker is bd's own: the fallback never writes it.
		if slices.ContainsFunc(update, func(a string) bool { return strings.Contains(a, "approval_wait") }) {
			t.Errorf("fallback wrote approval_wait: %q", update)
		}
	})
	t.Run("no wait leaves the fallback without wait keys", func(t *testing.T) {
		fb := &fakeBackend{}
		if _, err := newTestClient(t, "br", "x.db", fb).ReviseApproval(context.Background(), note, ""); err != nil {
			t.Fatal(err)
		}
		if update := fb.runs()[1]; slices.ContainsFunc(update, func(a string) bool { return strings.Contains(a, "=wait") || strings.Contains(a, "wait_") }) {
			t.Errorf("update has wait keys: %q", update)
		}
	})
	t.Run("a bd that predates --wait-on is not retried as a fallback", func(t *testing.T) {
		fb := &fakeBackend{script: func(args []string) ([]byte, string, error) {
			return nil, "Error: unknown flag: --wait-on", &CommandError{Args: args, ExitCode: 1, Stderr: "Error: unknown flag: --wait-on", Err: errors.New("exit status 1")}
		}}
		if _, err := newTestClient(t, "bd", "x.db", fb).ReviseApproval(context.Background(), note, "capture"); err == nil {
			t.Fatal("expected the error")
		}
		if got := fb.runs(); len(got) != 1 {
			t.Fatalf("runs = %q", got)
		}
	})
}
