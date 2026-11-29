package tracker

import (
	"context"
	"encoding/json"
	"slices"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// A client over an open issue that already carries a defer_reason copy.
func newDeferredClient(t *testing.T, trackerName string, fb *fakeBackend, reason string) *Client {
	t.Helper()
	issue := testIssue(t, trackerName)
	issue.Status = model.StatusDeferred
	if reason != "" {
		raw, _ := json.Marshal(map[string]any{agentdesk.MetaDeferReason: reason})
		issue.Metadata = raw
	}
	c, err := New(issue, "x.db") // .db source: no refresh
	if err != nil {
		t.Fatal(err)
	}
	c.b = fb.backend()
	return c
}

func assertRunList(t *testing.T, fb *fakeBackend, want ...[]string) {
	t.Helper()
	got := fb.runs()
	if len(got) != len(want) {
		t.Fatalf("runs %q, want %q", got, want)
	}
	for i := range want {
		if !slices.Equal(got[i], want[i]) {
			t.Fatalf("run %d: %q, want %q", i, got[i], want[i])
		}
	}
}

func TestDeferArgs(t *testing.T) {
	cases := []struct {
		name          string
		until, reason string
		existing      string // a defer_reason the issue already carries
		want          [][]string
	}{
		{"icebox", "", "", "", [][]string{{"defer", "--json", "--", "local-1"}}},
		{"one week", "+7d", "", "", [][]string{{"defer", "--json", "--until=+7d", "--", "local-1"}}},
		{"date and reason", "2026-12-06", "waiting for art", "", [][]string{
			{"defer", "--json", "--until=2026-12-06", "--reason=waiting for art", "--", "local-1"},
			{"update", "--json", "--set-metadata=defer_reason=waiting for art", "--", "local-1"},
		}},
		{"reason without date", "", "later", "", [][]string{
			{"defer", "--json", "--reason=later", "--", "local-1"},
			{"update", "--json", "--set-metadata=defer_reason=later", "--", "local-1"},
		}},
		{"no reason drops the old copy", "+7d", "", "old", [][]string{
			{"defer", "--json", "--until=+7d", "--", "local-1"},
			{"update", "--json", "--unset-metadata=defer_reason", "--", "local-1"},
		}},
		{"a new reason replaces the old copy", "", "new", "old", [][]string{
			{"defer", "--json", "--reason=new", "--", "local-1"},
			{"update", "--json", "--set-metadata=defer_reason=new", "--", "local-1"},
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fb := &fakeBackend{}
			c := newDeferredClient(t, "bd", fb, tc.existing)
			if _, err := c.Defer(context.Background(), tc.until, tc.reason); err != nil {
				t.Fatal(err)
			}
			assertRunList(t, fb, tc.want...)
			for _, call := range fb.calls {
				if call.kind == "run" && !call.mutating {
					t.Fatalf("every op of a defer is a mutating run: %+v", fb.calls)
				}
			}
		})
	}
}

func TestUndeferArgs(t *testing.T) {
	fb := &fakeBackend{}
	c := newDeferredClient(t, "bd", fb, "")
	if _, err := c.Undefer(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertRunList(t, fb, []string{"undefer", "--json", "--", "local-1"})

	// The reason copy goes with the deferral.
	fb = &fakeBackend{}
	c = newDeferredClient(t, "bd", fb, "waiting for art")
	if _, err := c.Undefer(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertRunList(t, fb,
		[]string{"undefer", "--json", "--", "local-1"},
		[]string{"update", "--json", "--unset-metadata=defer_reason", "--", "local-1"},
	)
}

// A tracker without defer and undefer gets the update that does the same.
func TestDeferUndeferFallBackToUpdate(t *testing.T) {
	unknown := func(args []string) ([]byte, string, error) {
		if args[0] == "defer" || args[0] == "undefer" {
			return nil, "", unknownCommand(args)
		}
		return nil, "", nil
	}

	fb := &fakeBackend{script: unknown}
	c := newDeferredClient(t, "br", fb, "")
	if _, err := c.Defer(context.Background(), "+7d", "later"); err != nil {
		t.Fatal(err)
	}
	assertRunList(t, fb,
		[]string{"defer", "--json", "--until=+7d", "--reason=later", "--", "local-1"},
		[]string{"update", "--json", "--status=deferred", "--defer=+7d", "--", "local-1"},
		[]string{"update", "--json", "--set-metadata=defer_reason=later", "--", "local-1"},
	)

	fb = &fakeBackend{script: unknown}
	c = newDeferredClient(t, "br", fb, "")
	if _, err := c.Undefer(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertRunList(t, fb,
		[]string{"undefer", "--json", "--", "local-1"},
		[]string{"update", "--json", "--status=open", "--defer=", "--", "local-1"},
	)
}

func TestDeferFailureStopsBeforeTheMetadata(t *testing.T) {
	fb := &fakeBackend{script: func(args []string) ([]byte, string, error) {
		return nil, "boom", &CommandError{Args: args, ExitCode: 1, Stderr: "boom"}
	}}
	c := newDeferredClient(t, "bd", fb, "")
	if _, err := c.Defer(context.Background(), "", "why"); err == nil {
		t.Fatal("a failing bd defer must fail the write")
	}
	if got := fb.runs(); len(got) != 1 {
		t.Fatalf("runs = %q, want only the failed defer", got)
	}
}
