// Package landing answers one question about a closed bead: is the commit it
// was closed with reachable from the repository's main branch yet? bd records
// the commit as a typed link (metadata link.commit: url = the full sha, plus
// branch and repo); a lane that was closed but not merged keeps "not on main"
// until main contains it.
//
// It is pure git and read-only: it never fetches, pushes or writes, and it
// resolves "main" from local refs only, the same way `bd orphans --unmerged`
// does, so the two agree. Reachability is never stored: it changes when a lane
// is merged, with no tracker write involved, so it is computed when asked.
package landing

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
)

// State is where a recorded commit stands against main.
type State string

const (
	OnMain    State = "on_main"
	NotOnMain State = "not_on_main"
	// Unknown means the commit could not be checked (its repo directory is
	// missing, the sha is not in the repo, there is no main branch). It is never
	// flagged: Commit.Reason says why.
	Unknown State = "unknown"
)

// Commit is one recorded commit and its state.
type Commit struct {
	SHA     string `json:"sha"`
	Branch  string `json:"branch,omitempty"`
	Repo    string `json:"repo,omitempty"`
	MainRef string `json:"main_ref,omitempty"`
	State   State  `json:"state"`
	// Reason says why the state is unknown; empty otherwise.
	Reason string `json:"reason,omitempty"`
}

// Flagged reports whether any commit is known not to be on main.
func Flagged(commits []Commit) bool {
	for _, c := range commits {
		if c.State == NotOnMain {
			return true
		}
	}
	return false
}

var shaPattern = regexp.MustCompile(`^[0-9a-fA-F]{7,64}$`)

// maxCache bounds the verdict cache; it is cleared when it fills.
const maxCache = 4096

type cacheKey struct {
	dir, sha, mainOID string
}

// Checker decides the state of recorded commits. Base is the tracker's project
// directory (api Config.FileBase): a link's Repo resolves against it. The zero
// value is not usable; use New.
type Checker struct {
	Base string

	mu    sync.Mutex
	cache map[cacheKey]State
}

// New returns a Checker for the project directory base.
func New(base string) *Checker {
	return &Checker{Base: base, cache: map[cacheKey]State{}}
}

// commitLinks returns the typed commit links whose url is a hex sha.
func commitLinks(links []agentdesk.Link) []agentdesk.Link {
	var out []agentdesk.Link
	for _, l := range links {
		if l.Source == agentdesk.SourceTyped && l.Kind == agentdesk.KindCommit && shaPattern.MatchString(l.URL) {
			out = append(out, l)
		}
	}
	return out
}

// repoDir is the directory a link's git commands run in: Base joined with the
// recorded repo ("" is the tracker's own). "" when there is no Base.
func (c *Checker) repoDir(repo string) string {
	if c.Base == "" {
		return ""
	}
	repo = filepath.FromSlash(repo)
	switch {
	case repo == "":
		return c.Base
	case filepath.IsAbs(repo):
		return repo
	default:
		return filepath.Join(c.Base, repo)
	}
}

// mainRef is the main branch of one repository, or why there is none.
type mainRef struct {
	Name string // short name: main, origin/main
	OID  string
	Err  string // "" when Name and OID are set
}

// resolveMain finds the commit "main" means in dir from local refs only:
// refs/remotes/origin/HEAD names git's default branch, and the local branch of
// that name comes before the remote-tracking one, so a lane merged by hand but
// not pushed yet counts as landed. Without origin/HEAD: refs/heads/main, then
// refs/heads/master.
func resolveMain(ctx context.Context, dir string) mainRef {
	if dir == "" {
		return mainRef{Err: "no project directory"}
	}
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		return mainRef{Err: "repository directory not found"}
	}
	verify := func(ref string) (string, bool) {
		oid, _, err := git(ctx, dir, "rev-parse", "--verify", "-q", "--end-of-options", ref+"^{commit}")
		return oid, err == nil && oid != ""
	}
	var candidates []string
	if head, _, err := git(ctx, dir, "symbolic-ref", "-q", "refs/remotes/origin/HEAD"); err == nil {
		if name, ok := strings.CutPrefix(head, "refs/remotes/origin/"); ok && name != "" {
			candidates = append(candidates, "refs/heads/"+name, "refs/remotes/origin/"+name)
		}
	}
	candidates = append(candidates, "refs/heads/main", "refs/heads/master")
	for _, ref := range candidates {
		if oid, ok := verify(ref); ok {
			name := strings.TrimPrefix(ref, "refs/heads/")
			name = strings.TrimPrefix(name, "refs/remotes/")
			return mainRef{Name: name, OID: oid}
		}
	}
	if _, _, err := git(ctx, dir, "rev-parse", "--git-dir"); err != nil {
		return mainRef{Err: "not a git repository"}
	}
	return mainRef{Err: "no main branch"}
}

// mains resolves the main ref of each distinct repo directory once.
func (c *Checker) mains(ctx context.Context, commits []agentdesk.Link) map[string]mainRef {
	out := map[string]mainRef{}
	for _, l := range commits {
		dir := c.repoDir(l.Repo)
		if _, ok := out[dir]; !ok {
			out[dir] = resolveMain(ctx, dir)
		}
	}
	return out
}

// Tips is a short hash of where main points in each repository the links
// involve (or why it cannot be resolved), "" when no link is a checkable
// commit. A lane merge changes no tracker file, so a response that shows the
// state must fold this into its ETag or "not on main" would stay cached.
func (c *Checker) Tips(ctx context.Context, links []agentdesk.Link) string {
	commits := commitLinks(links)
	if len(commits) == 0 {
		return ""
	}
	mains := c.mains(ctx, commits)
	dirs := make([]string, 0, len(mains))
	for d := range mains {
		dirs = append(dirs, d)
	}
	sort.Strings(dirs)
	h := sha256.New()
	for _, d := range dirs {
		m := mains[d]
		fmt.Fprintf(h, "%s\x00%s\x00%s\x00%s\n", d, m.Name, m.OID, m.Err)
	}
	return hex.EncodeToString(h.Sum(nil)[:6])
}

// Check returns the state of each typed commit link whose url is a hex sha, in
// link order. Other links (GitHub URLs, "owner/repo sha" text) are skipped.
func (c *Checker) Check(ctx context.Context, links []agentdesk.Link) []Commit {
	commits := commitLinks(links)
	if len(commits) == 0 {
		return nil
	}
	mains := c.mains(ctx, commits)
	out := make([]Commit, 0, len(commits))
	for _, l := range commits {
		out = append(out, c.check(ctx, l, mains[c.repoDir(l.Repo)]))
	}
	return out
}

func (c *Checker) check(ctx context.Context, l agentdesk.Link, main mainRef) Commit {
	sha := strings.ToLower(l.URL)
	res := Commit{SHA: sha, Branch: l.Branch, Repo: l.Repo, State: Unknown}
	if main.Err != "" {
		res.Reason = main.Err
		return res
	}
	res.MainRef = main.Name
	dir := c.repoDir(l.Repo)
	key := cacheKey{dir: dir, sha: sha, mainOID: main.OID}
	c.mu.Lock()
	state, ok := c.cache[key]
	c.mu.Unlock()
	if ok {
		res.State = state
		return res
	}
	if _, _, err := git(ctx, dir, "cat-file", "-e", sha+"^{commit}"); err != nil {
		res.Reason = "commit not found in the repository"
		return res
	}
	_, code, err := git(ctx, dir, "merge-base", "--is-ancestor", "--end-of-options", sha, main.OID)
	switch code {
	case 0:
		res.State = OnMain
	case 1:
		res.State = NotOnMain
	default:
		res.Reason = fmt.Sprintf("could not compare with %s: %v", main.Name, err)
		return res
	}
	// Both verdicts are facts about (sha, main OID): they hold until main moves,
	// and a moved main is a different key. Unknown is never cached.
	c.mu.Lock()
	if len(c.cache) >= maxCache {
		c.cache = map[cacheKey]State{}
	}
	c.cache[key] = res.State
	c.mu.Unlock()
	return res
}

// git runs git in dir and returns its trimmed stdout and exit code. A command
// that ran and failed reports its first stderr line as the error; -1 means git
// did not run (or the context ended).
func git(ctx context.Context, dir string, args ...string) (string, int, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	full := append([]string{"-C", dir, "--no-replace-objects"}, args...)
	cmd := exec.CommandContext(ctx, "git", full...)
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0")
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err := cmd.Run()
	out := strings.TrimSpace(stdout.String())
	if err == nil {
		return out, 0, nil
	}
	msg := strings.TrimSpace(stderr.String())
	if first, _, _ := strings.Cut(msg, "\n"); first != "" {
		msg = first
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		if msg == "" {
			msg = err.Error()
		}
		return out, exitErr.ExitCode(), errors.New(msg)
	}
	return out, -1, err
}
