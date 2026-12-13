package loader

import (
	"bytes"
	"context"
	stdjson "encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// ErrLeaseTTLUnsupported means the source has no bd workspace to ask for its
// lease length: it is not a bd compatibility export.
var ErrLeaseTTLUnsupported = errors.New("tracker has no lease.ttl setting")

const (
	leaseTTLOutputLimit = 64 << 10
	leaseTTLTimeout     = 10 * time.Second
)

// LoadBDLeaseTTL runs `bd config get lease.ttl --json` for the bd workspace
// behind sourcePath, resolving and invoking bd the way LoadBDGlossary does, and
// returns the configured claim lease length.
//
// It returns 0 and an error when the length cannot be read: the source is not a
// bd workspace (ErrLeaseTTLUnsupported), bd is missing or fails, the key is
// unset (empty value) or the value is not a duration greater than zero. The
// caller falls back to bd's default.
func LoadBDLeaseTTL(ctx context.Context, sourcePath string) (time.Duration, error) {
	if !IsBDExportPath(sourcePath) {
		return 0, ErrLeaseTTLUnsupported
	}
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(ctx, leaseTTLTimeout)
	defer cancel()
	executable, err := exec.LookPath("bd")
	if err != nil {
		return 0, fmt.Errorf("bd binary not found in PATH")
	}
	executable, err = filepath.Abs(executable)
	if err != nil {
		return 0, fmt.Errorf("resolve bd executable: %w", err)
	}
	absBeadsDir, err := filepath.Abs(filepath.Dir(sourcePath))
	if err != nil {
		return 0, fmt.Errorf("resolve bd workspace path %s: %w", sourcePath, err)
	}
	cmd := exec.CommandContext(ctx, executable, "config", "get", "lease.ttl", "--json")
	cmd.Dir = filepath.Dir(absBeadsDir)
	cmd.Env = append(withoutBeadsAuthorityEnv(gitLoaderEnvironment()), BeadsDirEnvVar+"="+absBeadsDir)
	stdout, stderr, err := runTrackerCommand(ctx, cmd, leaseTTLOutputLimit)
	if err != nil {
		if detail := stderr.diagnostic(); detail != "" {
			return 0, fmt.Errorf("bd config get lease.ttl failed: %w: %s", err, detail)
		}
		return 0, fmt.Errorf("bd config get lease.ttl failed: %w", err)
	}
	if stdout.truncated {
		return 0, fmt.Errorf("bd config get lease.ttl output exceeds %d bytes", leaseTTLOutputLimit)
	}
	return decodeLeaseTTL(stdout.buffer.Bytes())
}

// decodeLeaseTTL reads the {"value": "..."} object bd prints. Other fields
// (key, location) are ignored.
func decodeLeaseTTL(data []byte) (time.Duration, error) {
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' {
		return 0, errors.New("bd config get lease.ttl: output is not a JSON object")
	}
	var out struct {
		Value any `json:"value"`
	}
	if err := stdjson.Unmarshal(data, &out); err != nil {
		return 0, fmt.Errorf("bd config get lease.ttl: decode: %w", err)
	}
	raw, _ := out.Value.(string)
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, errors.New("bd config get lease.ttl: not set")
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("bd config get lease.ttl: %q is not a positive duration", raw)
	}
	return d, nil
}
