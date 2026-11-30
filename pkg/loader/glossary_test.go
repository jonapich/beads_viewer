package loader

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// glossaryWorkspace makes a bd workspace and returns its issues.jsonl path.
func glossaryWorkspace(t *testing.T) string {
	t.Helper()
	beadsDir := filepath.Join(t.TempDir(), ".beads")
	if err := os.MkdirAll(filepath.Join(beadsDir, "embeddeddolt"), 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(beadsDir, "issues.jsonl")
	if err := os.WriteFile(path, []byte("\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func glossaryPayload(t *testing.T, body string) {
	t.Helper()
	payload := filepath.Join(t.TempDir(), "glossary.json")
	if err := os.WriteFile(payload, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("BV_LOADER_TEST_PAYLOAD", payload)
}

func TestLoadBDGlossary(t *testing.T) {
	installTrackerFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	t.Run("reads the array, ignores extra fields and drops empty terms", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary")
		glossaryPayload(t, `[
 {"term":"Lifeline","definition":"A **thing**.\n\nSecond paragraph.","created_by":"x"},
 {"term":"  ","definition":"nameless"},
 {"term":"ADR","definition":"Architecture decision record"}
]`)
		record := filepath.Join(t.TempDir(), "record")
		t.Setenv("BV_LOADER_TEST_RECORD", record)
		path := glossaryWorkspace(t)
		got, err := LoadBDGlossary(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		want := []GlossaryEntry{
			{Term: "Lifeline", Definition: "A **thing**.\n\nSecond paragraph."},
			{Term: "ADR", Definition: "Architecture decision record"},
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("entries = %#v, want %#v", got, want)
		}
		// bd runs from the parent of .beads with BEADS_DIR naming this workspace.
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

	t.Run("empty array is an empty list, not nil", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary")
		glossaryPayload(t, "[]\n")
		got, err := LoadBDGlossary(ctx, glossaryWorkspace(t))
		if err != nil || got == nil || len(got) != 0 {
			t.Fatalf("got %#v, %v", got, err)
		}
	})

	t.Run("an old bd is unsupported", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary-old")
		_, err := LoadBDGlossary(ctx, glossaryWorkspace(t))
		if !errors.Is(err, ErrGlossaryUnsupported) {
			t.Fatalf("err = %v, want ErrGlossaryUnsupported", err)
		}
	})

	t.Run("a non-bd source is unsupported and runs nothing", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary-fail")
		plain := filepath.Join(t.TempDir(), "issues.jsonl") // no bd workspace markers
		for _, path := range []string{plain, "", "git:HEAD~1", filepath.Join(filepath.Dir(glossaryWorkspace(t)), "beads.jsonl")} {
			if _, err := LoadBDGlossary(ctx, path); !errors.Is(err, ErrGlossaryUnsupported) {
				t.Fatalf("%q: err = %v, want ErrGlossaryUnsupported", path, err)
			}
		}
	})

	t.Run("a failing bd is an error carrying its stderr", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary-fail")
		_, err := LoadBDGlossary(ctx, glossaryWorkspace(t))
		if err == nil || errors.Is(err, ErrGlossaryUnsupported) || !strings.Contains(err.Error(), "dolt exploded") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("output over the cap is an error", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary-huge")
		_, err := LoadBDGlossary(ctx, glossaryWorkspace(t))
		if err == nil || !strings.Contains(err.Error(), "exceeds") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("a cancelled context stops before running bd", func(t *testing.T) {
		t.Setenv(trackerTestModeEnv, "glossary")
		glossaryPayload(t, "[]")
		done, stop := context.WithCancel(ctx)
		stop()
		if _, err := LoadBDGlossary(done, glossaryWorkspace(t)); !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
	})
}

func sameDir(t *testing.T, a, b string) bool {
	t.Helper()
	ai, err := os.Stat(a)
	if err != nil {
		return false
	}
	bi, err := os.Stat(b)
	if err != nil {
		return false
	}
	return os.SameFile(ai, bi)
}

func TestDecodeGlossaryRejectsNonArrays(t *testing.T) {
	for name, body := range map[string]string{
		"empty":    "",
		"object":   `{"term":"a","definition":"b"}`,
		"text":     "No glossary terms\n",
		"trailing": `[] []`,
		"bad item": `[{"term":1}]`,
		"null":     "null",
	} {
		if _, err := decodeGlossary([]byte(body)); err == nil {
			t.Errorf("%s: accepted %q", name, body)
		}
	}
}
