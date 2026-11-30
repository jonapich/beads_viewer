package loader

import (
	"bytes"
	"context"
	stdjson "encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// GlossaryEntry is one project term and its Markdown definition, as
// `bd glossary list --json` prints it. Only these two fields are read: a newer
// bd may add more.
type GlossaryEntry struct {
	Term       string `json:"term"`
	Definition string `json:"definition"`
}

// ErrGlossaryUnsupported means the tracker behind the source has no glossary:
// it is not a bd workspace, or its bd predates `bd glossary`.
var ErrGlossaryUnsupported = errors.New("tracker has no glossary")

const (
	glossaryOutputLimit = 1 << 20
	glossaryTimeout     = 10 * time.Second
)

// LoadBDGlossary runs `bd glossary list --json` for the bd workspace behind
// sourcePath, resolving and invoking bd the way the export refresh does
// (exportBDIssuesJSONLContext): bd from PATH, run from the parent of .beads, with
// the inherited tracker authority variables replaced by this workspace.
//
// It returns ErrGlossaryUnsupported when sourcePath is not a bd compatibility
// export, or when bd does not know the glossary command. Entries with an empty
// term are dropped.
func LoadBDGlossary(ctx context.Context, sourcePath string) ([]GlossaryEntry, error) {
	if !IsBDExportPath(sourcePath) {
		return nil, ErrGlossaryUnsupported
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, glossaryTimeout)
	defer cancel()
	executable, err := exec.LookPath("bd")
	if err != nil {
		return nil, fmt.Errorf("bd binary not found in PATH")
	}
	executable, err = filepath.Abs(executable)
	if err != nil {
		return nil, fmt.Errorf("resolve bd executable: %w", err)
	}
	absBeadsDir, err := filepath.Abs(filepath.Dir(sourcePath))
	if err != nil {
		return nil, fmt.Errorf("resolve bd workspace path %s: %w", sourcePath, err)
	}
	cmd := exec.CommandContext(ctx, executable, "glossary", "list", "--json")
	cmd.Dir = filepath.Dir(absBeadsDir)
	cmd.Env = append(withoutBeadsAuthorityEnv(gitLoaderEnvironment()), BeadsDirEnvVar+"="+absBeadsDir)
	stdout, stderr, err := runTrackerCommand(ctx, cmd, glossaryOutputLimit)
	if err != nil {
		if strings.Contains(stderr.buffer.String(), `unknown command "glossary"`) {
			return nil, ErrGlossaryUnsupported
		}
		if detail := stderr.diagnostic(); detail != "" {
			return nil, fmt.Errorf("bd glossary list failed: %w: %s", err, detail)
		}
		return nil, fmt.Errorf("bd glossary list failed: %w", err)
	}
	if stdout.truncated {
		return nil, fmt.Errorf("bd glossary list output exceeds %d bytes", glossaryOutputLimit)
	}
	return decodeGlossary(stdout.buffer.Bytes())
}

// decodeGlossary reads the bare JSON array bd prints. Anything else (an object,
// text before or after the array) is an error; unknown fields are ignored.
func decodeGlossary(data []byte) ([]GlossaryEntry, error) {
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '[' {
		return nil, errors.New("bd glossary list: output is not a JSON array")
	}
	dec := stdjson.NewDecoder(bytes.NewReader(data))
	var raw []GlossaryEntry
	if err := dec.Decode(&raw); err != nil {
		return nil, fmt.Errorf("bd glossary list: decode: %w", err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return nil, errors.New("bd glossary list: unexpected data after the JSON array")
	}
	entries := make([]GlossaryEntry, 0, len(raw))
	for _, e := range raw {
		if strings.TrimSpace(e.Term) == "" {
			continue
		}
		entries = append(entries, e)
	}
	return entries, nil
}
