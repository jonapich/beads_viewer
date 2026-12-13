package loader

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLoadBDLeaseTTL(t *testing.T) {
	installTrackerFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	t.Run("reads the value and runs bd in the workspace", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "lease-ttl")
		glossaryPayload(t, `{"key":"lease.ttl","value":"45m","location":"database"}`)
		record := filepath.Join(t.TempDir(), "record")
		t.Setenv("BV_LOADER_TEST_RECORD", record)
		path := glossaryWorkspace(t)
		got, err := LoadBDLeaseTTL(ctx, path)
		if err != nil || got != 45*time.Minute {
			t.Fatalf("got %v, %v; want 45m", got, err)
		}
		data, err := os.ReadFile(record)
		if err != nil {
			t.Fatal(err)
		}
		lines := strings.Split(strings.TrimSpace(string(data)), "\n")
		beadsDir := filepath.Dir(path)
		if len(lines) != 2 || lines[0] != beadsDir || !sameDir(t, lines[1], filepath.Dir(beadsDir)) {
			t.Fatalf("bd started with BEADS_DIR/cwd %q, want %q and %q", lines, beadsDir, filepath.Dir(beadsDir))
		}
	})

	t.Run("an unset or invalid value is an error", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "lease-ttl")
		for _, body := range []string{`{"key":"lease.ttl","value":""}`, `{"value":"soon"}`, `{"value":"-5m"}`, `{"value":60}`, `[]`, ``} {
			glossaryPayload(t, body)
			if got, err := LoadBDLeaseTTL(ctx, glossaryWorkspace(t)); err == nil || got != 0 {
				t.Fatalf("%q: got %v, %v; want 0 and an error", body, got, err)
			}
		}
	})

	t.Run("a failing bd is an error carrying its stderr", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "lease-ttl-fail")
		got, err := LoadBDLeaseTTL(ctx, glossaryWorkspace(t))
		if err == nil || got != 0 || !strings.Contains(err.Error(), "no workspace") {
			t.Fatalf("got %v, %v", got, err)
		}
	})

	t.Run("a non-bd source is unsupported and runs nothing", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "lease-ttl-fail")
		plain := filepath.Join(t.TempDir(), "issues.jsonl")
		for _, path := range []string{plain, "", "git:HEAD~1"} {
			if _, err := LoadBDLeaseTTL(ctx, path); !errors.Is(err, ErrLeaseTTLUnsupported) {
				t.Fatalf("%q: err = %v, want ErrLeaseTTLUnsupported", path, err)
			}
		}
	})
}
