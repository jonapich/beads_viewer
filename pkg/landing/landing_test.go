package landing

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
)

// run executes git in dir with a fixed identity and returns its trimmed stdout.
func run(t *testing.T, dir string, args ...string) string {
	t.Helper()
	full := append([]string{"-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"}, args...)
	out, err := exec.Command("git", full...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return strings.TrimSpace(string(out))
}

// newRepo makes a repository on branch main with one commit and returns its
// directory.
func newRepo(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	run(t, dir, "init", "-q", "-b", "main")
	commit(t, dir, "base")
}

// commit adds a file and commits it; it returns the new commit's sha.
func commit(t *testing.T, dir, name string) string {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(name), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, dir, "add", name)
	run(t, dir, "commit", "-q", "-m", name)
	return run(t, dir, "rev-parse", "HEAD")
}

func commitLink(sha, branch, repo string) agentdesk.Link {
	return agentdesk.Link{Kind: agentdesk.KindCommit, URL: sha, Branch: branch, Repo: repo, Source: agentdesk.SourceTyped}
}

func TestCheckStatesAndMerge(t *testing.T) {
	t.Parallel()
	base := t.TempDir()
	newRepo(t, base)
	onMain := run(t, base, "rev-parse", "HEAD")
	run(t, base, "checkout", "-q", "-b", "lane2")
	lane := commit(t, base, "lane-work")
	run(t, base, "checkout", "-q", "main")

	c := New(base)
	ctx := context.Background()
	links := []agentdesk.Link{commitLink(onMain, "main", ""), commitLink(strings.ToUpper(lane), "lane2", "")}
	got := c.Check(ctx, links)
	if len(got) != 2 {
		t.Fatalf("got %+v", got)
	}
	if got[0].State != OnMain || got[0].MainRef != "main" {
		t.Errorf("main commit = %+v", got[0])
	}
	if got[1].State != NotOnMain || got[1].SHA != lane || got[1].Branch != "lane2" {
		t.Errorf("lane commit = %+v (SHA is lower-cased)", got[1])
	}
	if !Flagged(got) {
		t.Error("Flagged = false with a lane commit off main")
	}
	before := c.Tips(ctx, links)
	if before == "" {
		t.Fatal("Tips is empty for commit links")
	}
	if again := c.Tips(ctx, links); again != before {
		t.Errorf("Tips changed with no merge: %s -> %s", before, again)
	}

	// Merging the lane moves main: a new main OID is a new cache key, so the
	// cached not_on_main verdict does not stick, and the tips change.
	run(t, base, "merge", "-q", "--ff-only", "lane2")
	after := c.Tips(ctx, links)
	if after == before {
		t.Error("Tips did not change when main moved")
	}
	got = c.Check(ctx, links)
	if got[1].State != OnMain || Flagged(got) {
		t.Errorf("after the merge: %+v", got)
	}
}

func TestCheckUnknown(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	base := t.TempDir()
	newRepo(t, base)
	head := run(t, base, "rev-parse", "HEAD")

	t.Run("sha not in the repo", func(t *testing.T) {
		t.Parallel()
		got := New(base).Check(ctx, []agentdesk.Link{commitLink(strings.Repeat("a", 40), "", "")})
		if len(got) != 1 || got[0].State != Unknown || got[0].Reason == "" {
			t.Fatalf("got %+v", got)
		}
		if Flagged(got) {
			t.Error("an unknown commit is flagged")
		}
	})
	t.Run("repo directory missing", func(t *testing.T) {
		t.Parallel()
		got := New(base).Check(ctx, []agentdesk.Link{commitLink(head, "", "gone")})
		if len(got) != 1 || got[0].State != Unknown || !strings.Contains(got[0].Reason, "not found") {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("no project directory", func(t *testing.T) {
		t.Parallel()
		got := New("").Check(ctx, []agentdesk.Link{commitLink(head, "", "")})
		if len(got) != 1 || got[0].State != Unknown {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("no main branch", func(t *testing.T) {
		t.Parallel()
		dir := t.TempDir()
		newRepo(t, dir)
		run(t, dir, "branch", "-m", "main", "trunk")
		sha := run(t, dir, "rev-parse", "HEAD")
		got := New(dir).Check(ctx, []agentdesk.Link{commitLink(sha, "", "")})
		if len(got) != 1 || got[0].State != Unknown || got[0].Reason != "no main branch" {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("not a git repository", func(t *testing.T) {
		t.Parallel()
		dir := t.TempDir()
		got := New(dir).Check(ctx, []agentdesk.Link{commitLink(head, "", "")})
		if len(got) != 1 || got[0].State != Unknown || got[0].Reason != "not a git repository" {
			t.Fatalf("got %+v", got)
		}
	})
}

func TestCheckMasterAndOriginDefault(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	t.Run("master is the fallback", func(t *testing.T) {
		t.Parallel()
		dir := t.TempDir()
		newRepo(t, dir)
		run(t, dir, "branch", "-m", "main", "master")
		sha := run(t, dir, "rev-parse", "HEAD")
		got := New(dir).Check(ctx, []agentdesk.Link{commitLink(sha, "", "")})
		if got[0].State != OnMain || got[0].MainRef != "master" {
			t.Fatalf("got %+v", got[0])
		}
	})
	t.Run("origin/HEAD names the default branch and the local branch counts first", func(t *testing.T) {
		t.Parallel()
		dir := t.TempDir()
		newRepo(t, dir)
		run(t, dir, "branch", "-m", "main", "develop")
		// A remote-tracking develop that lags the local one: a commit merged
		// locally but not pushed is on main.
		old := run(t, dir, "rev-parse", "HEAD")
		run(t, dir, "update-ref", "refs/remotes/origin/develop", old)
		run(t, dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop")
		newer := commit(t, dir, "unpushed")
		got := New(dir).Check(ctx, []agentdesk.Link{commitLink(newer, "", "")})
		if got[0].State != OnMain || got[0].MainRef != "develop" {
			t.Fatalf("got %+v", got[0])
		}
	})
}

func TestCheckRepoRelativeToBase(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	base := t.TempDir()
	child := filepath.Join(base, "beads_viewer")
	newRepo(t, child)
	run(t, child, "checkout", "-q", "-b", "lane")
	lane := commit(t, child, "lane")
	run(t, child, "checkout", "-q", "main")

	c := New(base)
	// The base itself is no repository: only the recorded repo makes the sha known.
	got := c.Check(ctx, []agentdesk.Link{commitLink(lane, "lane", "beads_viewer"), commitLink(lane, "lane", "")})
	if got[0].State != NotOnMain || got[0].Repo != "beads_viewer" {
		t.Errorf("with repo: %+v", got[0])
	}
	if got[1].State != Unknown {
		t.Errorf("without repo, in a base that is not a repository: %+v", got[1])
	}
}

func TestCheckSkipsOtherLinks(t *testing.T) {
	t.Parallel()
	base := t.TempDir()
	newRepo(t, base)
	sha := run(t, base, "rev-parse", "HEAD")
	links := []agentdesk.Link{
		{Kind: agentdesk.KindCommit, URL: "https://github.com/o/r/commit/" + sha, Source: agentdesk.SourceTyped},
		{Kind: agentdesk.KindCommit, URL: "owner/repo " + sha, Source: agentdesk.SourceTyped},
		{Kind: agentdesk.KindCommit, URL: sha, Source: agentdesk.SourceComment},
		{Kind: agentdesk.KindURL, URL: sha, Source: agentdesk.SourceTyped},
		{Kind: agentdesk.KindCommit, URL: "abc12", Source: agentdesk.SourceTyped},
	}
	c := New(base)
	if got := c.Check(context.Background(), links); got != nil {
		t.Errorf("Check = %+v, want none", got)
	}
	if tips := c.Tips(context.Background(), links); tips != "" {
		t.Errorf("Tips = %q, want empty", tips)
	}
}
