package api

import (
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/landing"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/testutil"
)

func gitIn(t *testing.T, dir string, args ...string) string {
	t.Helper()
	full := append([]string{"-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"}, args...)
	out, err := exec.Command("git", full...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return strings.TrimSpace(string(out))
}

// landingFixture is a project directory that is a git repository with a lane
// commit not on main, and a handler whose tracker has beads closed with it.
type landingFixture struct {
	repo string
	lane string
	h    http.Handler
}

func newLandingFixture(t *testing.T) *landingFixture {
	t.Helper()
	repo := t.TempDir()
	gitIn(t, repo, "init", "-q", "-b", "main")
	write := func(name string) string {
		t.Helper()
		if err := os.WriteFile(filepath.Join(repo, name), []byte(name), 0o644); err != nil {
			t.Fatal(err)
		}
		gitIn(t, repo, "add", name)
		gitIn(t, repo, "commit", "-q", "-m", name)
		return gitIn(t, repo, "rev-parse", "HEAD")
	}
	write("base")
	gitIn(t, repo, "checkout", "-q", "-b", "lane2")
	lane := write("lane-work")
	gitIn(t, repo, "checkout", "-q", "main")

	link := `{"link.commit":[{"url":"` + lane + `","branch":"lane2"}]}`
	mk := func(id string, status model.Status, labels []string) model.Issue {
		issue := model.Issue{ID: id, Title: id, Status: status, Priority: 2, IssueType: model.TypeTask,
			Labels: labels, CreatedAt: ts(1, 9), UpdatedAt: ts(1, 9), Metadata: []byte(link)}
		if status == model.StatusClosed {
			issue.ClosedAt = tsp(2, 9)
		}
		return issue
	}
	issues := []model.Issue{
		mk("lz-closed", model.StatusClosed, []string{"needs-signoff"}),
		mk("lz-open", model.StatusOpen, nil),
	}
	store := goldenStore(t, testutil.WriteBeadsFile(t, testutil.TempBeadsDir(t), issues))
	waitPhase2(t, store)
	h := newTestHandler(t, func(c *Config) { c.Store = store; c.FileBase = repo })
	return &landingFixture{repo: repo, lane: lane, h: h}
}

func (f *landingFixture) get(t *testing.T, target string, etag string) (code int, tag string, body []byte) {
	t.Helper()
	rec := do(f.h, "GET", target, withSession(), func(r *http.Request) {
		if etag != "" {
			r.Header.Set("If-None-Match", etag)
		}
	})
	return rec.Code, rec.Header().Get("ETag"), rec.Body.Bytes()
}

func TestIssueDetailLandingAndMergeBustsTheETag(t *testing.T) {
	f := newLandingFixture(t)

	code, etag, body := f.get(t, "/api/v1/issues/lz-closed", "")
	if code != http.StatusOK || etag == "" {
		t.Fatalf("detail: %d %q", code, etag)
	}
	var d IssueDetail
	if err := json.Unmarshal(body, &d); err != nil {
		t.Fatal(err)
	}
	if len(d.Landing) != 1 || d.Landing[0].State != landing.NotOnMain || d.Landing[0].SHA != f.lane || d.Landing[0].Branch != "lane2" {
		t.Fatalf("landing = %+v", d.Landing)
	}
	if d.Signoff == nil || len(d.Signoff.Landing) != 1 {
		t.Fatalf("the sign-off card needs the landing too: %+v", d.Signoff)
	}
	if code, _, _ := f.get(t, "/api/v1/issues/lz-closed", etag); code != http.StatusNotModified {
		t.Fatalf("same tips and snapshot: %d, want 304", code)
	}
	_, listTag, listBody := f.get(t, "/api/v1/signoff", "")
	var list SignoffResponse
	if err := json.Unmarshal(listBody, &list); err != nil {
		t.Fatal(err)
	}
	if list.Total != 1 || len(list.Groups[0].Items[0].Landing) != 1 || list.Groups[0].Items[0].Landing[0].State != landing.NotOnMain {
		t.Fatalf("signoff list = %+v", list)
	}

	// Merging the lane changes no tracker file; the ETag must still move.
	gitIn(t, f.repo, "merge", "-q", "--ff-only", "lane2")

	code, newTag, body := f.get(t, "/api/v1/issues/lz-closed", etag)
	if code != http.StatusOK || newTag == etag {
		t.Fatalf("after the merge: %d, ETag %q vs %q (want a fresh 200)", code, newTag, etag)
	}
	d = IssueDetail{}
	if err := json.Unmarshal(body, &d); err != nil {
		t.Fatal(err)
	}
	if len(d.Landing) != 1 || d.Landing[0].State != landing.OnMain {
		t.Fatalf("landing after the merge = %+v", d.Landing)
	}
	code, newListTag, listBody := f.get(t, "/api/v1/signoff", listTag)
	if code != http.StatusOK || newListTag == listTag {
		t.Fatalf("signoff after the merge: %d, ETag %q vs %q", code, newListTag, listTag)
	}
	list = SignoffResponse{}
	if err := json.Unmarshal(listBody, &list); err != nil {
		t.Fatal(err)
	}
	if got := list.Groups[0].Items[0].Landing; len(got) != 1 || got[0].State != landing.OnMain {
		t.Fatalf("signoff landing after the merge = %+v", got)
	}
}

func TestIssueDetailLandingOnlyForClosedIssues(t *testing.T) {
	f := newLandingFixture(t)
	_, _, body := f.get(t, "/api/v1/issues/lz-open", "")
	if strings.Contains(string(body), `"landing"`) {
		t.Errorf("an open issue carries landing: %s", body)
	}
}

func TestIssueDetailWithoutCommitLinksKeepsItsETag(t *testing.T) {
	h := goldenHandler(t)
	rec := do(h, "GET", "/api/v1/issues/fx-done", withSession())
	if strings.Contains(rec.Body.String(), `"landing"`) {
		t.Errorf("no commit link, yet landing: %s", rec.Body.String())
	}
	if tag := rec.Header().Get("ETag"); strings.Contains(tag, "~g") {
		t.Errorf("ETag %q carries tips with no commit link", tag)
	}
}
