package tracker

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestApprovalNativeVsLegacy(t *testing.T) {
	local := "local-1"
	script := func(refuse bool) func([]string) ([]byte, string, error) {
		return func(args []string) ([]byte, string, error) {
			if args[0] == "approval" && refuse {
				return nil, `Error: unknown command "approval" for "bd"`, unknownCommand(args)
			}
			return nil, "", nil
		}
	}
	// The fallback's approval_at is the wall clock: compare it as a timestamp.
	checkRuns := func(t *testing.T, fb *fakeBackend, want ...[]string) {
		t.Helper()
		got := fb.runs()
		if len(got) != len(want) {
			t.Fatalf("runs: %q\nwant: %q", got, want)
		}
		for i := range want {
			g := slices.Clone(got[i])
			for j, a := range g {
				if v, ok := strings.CutPrefix(a, "--set-metadata=approval_at="); ok {
					if _, err := time.Parse(time.RFC3339, v); err != nil {
						t.Fatalf("approval_at %q: %v", v, err)
					}
					g[j] = "--set-metadata=approval_at=<now>"
				}
			}
			if !slices.Equal(g, want[i]) {
				t.Fatalf("run %d:\n got %q\nwant %q", i, g, want[i])
			}
		}
	}
	approveNative := []string{"approval", "--json", "--approve", "--", local}
	approveLegacy := []string{"update", "--json", "--remove-label=needs-approval", "--set-metadata=approval=approved",
		"--set-metadata=approval_at=<now>", "--set-metadata=approval_by=bv", "--", local}
	rejectNative := func(note string) []string {
		args := []string{"approval", "--json", "--reject"}
		if note != "" {
			args = append(args, "--note="+note)
		}
		return append(args, "--", local)
	}
	rejectLegacy := func(reason, note string) [][]string {
		mark := []string{"update", "--json", "--remove-label=needs-approval", "--set-metadata=approval=rejected",
			"--set-metadata=approval_at=<now>", "--set-metadata=approval_by=bv"}
		if note != "" {
			mark = append(mark, "--set-metadata=approval_note="+note)
		}
		return [][]string{
			{"close", "--json", "--reason=" + reason, "--", local},
			append(mark, "--", local),
		}
	}

	t.Run("bd approve is one native op", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), true, ""); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, approveNative)
	})
	t.Run("bd approve with a note", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), true, "go ahead"); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, []string{"approval", "--json", "--approve", "--note=go ahead", "--", local})
	})
	t.Run("bd reject with a note", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), false, "not now"); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, rejectNative("not now"))
	})
	t.Run("bd reject without a note", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), false, ""); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, rejectNative(""))
	})
	t.Run("br approve uses the legacy list", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "br", "x.db", fb).Approval(context.Background(), true, ""); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, approveLegacy)
	})
	t.Run("br reject closes, then marks", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "br", "x.db", fb).Approval(context.Background(), false, "not now"); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, rejectLegacy("Rejected: not now", "not now")...)
	})
	t.Run("br reject without a note", func(t *testing.T) {
		fb := &fakeBackend{script: script(false)}
		if _, err := newTestClient(t, "br", "x.db", fb).Approval(context.Background(), false, ""); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, rejectLegacy("Rejected by the user", "")...)
	})
	t.Run("old bd approve falls back", func(t *testing.T) {
		fb := &fakeBackend{script: script(true)}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), true, ""); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, approveNative, approveLegacy)
	})
	t.Run("old bd reject falls back", func(t *testing.T) {
		fb := &fakeBackend{script: script(true)}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), false, "not now"); err != nil {
			t.Fatal(err)
		}
		checkRuns(t, fb, append([][]string{rejectNative("not now")}, rejectLegacy("Rejected: not now", "not now")...)...)
	})
	t.Run("a failed close stops the legacy reject before the mark", func(t *testing.T) {
		fb := &fakeBackend{script: func(args []string) ([]byte, string, error) {
			switch args[0] {
			case "approval":
				return nil, "unknown command", unknownCommand(args)
			case "close":
				return nil, "close refused", &CommandError{Args: args, ExitCode: 1, Stderr: "close refused", Err: errors.New("exit status 1")}
			}
			return nil, "", nil
		}}
		res, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), false, "not now")
		if err == nil || res.Output != "close refused" {
			t.Fatalf("err=%v result=%+v", err, res)
		}
		if got := fb.runs(); len(got) != 2 || got[0][0] != "approval" || got[1][0] != "close" {
			t.Fatalf("nothing but the refused approval and the failed close may run: %q", got)
		}
	})
	t.Run("a real bd failure is not retried as a fallback", func(t *testing.T) {
		fb := &fakeBackend{script: func(args []string) ([]byte, string, error) {
			return nil, "bd: no such issue", &CommandError{Args: args, ExitCode: 1, Stderr: "bd: no such issue", Err: errors.New("exit status 1")}
		}}
		if _, err := newTestClient(t, "bd", "x.db", fb).Approval(context.Background(), true, ""); err == nil {
			t.Fatal("expected the error")
		}
		if got := fb.runs(); len(got) != 1 {
			t.Fatalf("runs = %q", got)
		}
	})
}
