package tracker

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestReviseApproval(t *testing.T) {
	local := "local-1"
	// The fallback's approval_at is the wall clock: compare it as a timestamp.
	norm := func(t *testing.T, args []string) []string {
		t.Helper()
		g := slices.Clone(args)
		for j, a := range g {
			if v, ok := strings.CutPrefix(a, "--set-metadata=approval_at="); ok {
				if _, err := time.Parse(time.RFC3339, v); err != nil {
					t.Fatalf("approval_at %q: %v", v, err)
				}
				g[j] = "--set-metadata=approval_at=<now>"
			}
		}
		return g
	}
	check := func(t *testing.T, fb *fakeBackend, want ...[]string) {
		t.Helper()
		got := fb.runs()
		if len(got) != len(want) {
			t.Fatalf("runs: %q\nwant: %q", got, want)
		}
		for i := range want {
			if g := norm(t, got[i]); !slices.Equal(g, want[i]) {
				t.Fatalf("run %d:\n got %q\nwant %q", i, g, want[i])
			}
		}
	}
	note := "split the API part"
	native := []string{"approval", "--json", "--revise", "--note=" + note, "--", local}
	legacy := [][]string{
		{"comments", "add", "--", local, note},
		{"update", "--json", "--add-label=needs-approval", "--set-metadata=approval=changes_requested",
			"--set-metadata=approval_at=<now>", "--set-metadata=approval_by=bv", "--set-metadata=approval_note=" + note, "--", local},
	}

	t.Run("bd is one native op", func(t *testing.T) {
		fb := &fakeBackend{}
		if _, err := newTestClient(t, "bd", "x.db", fb).ReviseApproval(context.Background(), note, ""); err != nil {
			t.Fatal(err)
		}
		check(t, fb, native)
	})
	t.Run("br comments, then marks", func(t *testing.T) {
		fb := &fakeBackend{}
		if _, err := newTestClient(t, "br", "x.db", fb).ReviseApproval(context.Background(), note, ""); err != nil {
			t.Fatal(err)
		}
		check(t, fb, legacy...)
	})
	t.Run("a bd without approval falls back", func(t *testing.T) {
		fb := &fakeBackend{script: func(args []string) ([]byte, string, error) {
			if args[0] == "approval" {
				return nil, `Error: unknown command "approval" for "bd"`, unknownCommand(args)
			}
			return nil, "", nil
		}}
		if _, err := newTestClient(t, "bd", "x.db", fb).ReviseApproval(context.Background(), note, ""); err != nil {
			t.Fatal(err)
		}
		check(t, fb, append([][]string{native}, legacy...)...)
	})
	t.Run("a real bd failure is not retried as a fallback", func(t *testing.T) {
		fb := &fakeBackend{script: func(args []string) ([]byte, string, error) {
			return nil, "bd: no such issue", &CommandError{Args: args, ExitCode: 1, Stderr: "bd: no such issue", Err: errors.New("exit status 1")}
		}}
		if _, err := newTestClient(t, "bd", "x.db", fb).ReviseApproval(context.Background(), note, ""); err == nil {
			t.Fatal("expected the error")
		}
		if got := fb.runs(); len(got) != 1 {
			t.Fatalf("runs = %q", got)
		}
	})
}
