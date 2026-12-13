package api

import (
	"net/http"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/testutil"
)

// reviewComment is a kinded comment of the review register (what bd's
// `bd comments add --kind review|code-review|triage` writes).
func reviewComment(id string, hour int, author, kind, body string) *model.Comment {
	return &model.Comment{ID: id, Author: author, CreatedAt: ts(5, hour), Text: "bd-kind: " + kind + "\n" + body}
}

// reviewIssues is a small tracker for the review register fixture: a bead with
// a round 1 review (a blocking, a should-fix and a nit), the lead's triage
// (fix, fix, drop), a round 2 re-review (one confirmed, one still open, one new
// finding), a /code-review record, and a prose review; and a bead with only
// prose reviews.
func reviewIssues() []model.Issue {
	mk := func(id, title string) model.Issue {
		return model.Issue{
			ID: id, Title: title, Status: model.StatusInProgress, Priority: 2, IssueType: model.TypeTask,
			CreatedAt: ts(1, 9), UpdatedAt: ts(1, 9), CreatedBy: "agent",
		}
	}
	rev := mk("tk-rev", "Cart totals")
	rev.AcceptanceCriteria = "Totals match the ledger."
	rev.Comments = []*model.Comment{
		reviewComment("r1", 10, "advisor", "review", `{"round":1,"verdict":"CHANGES","findings":[`+
			`{"id":"R1-1","severity":"blocking","file":"pkg/cart/total.go","line":42,"summary":"the total ignores the discount","fix":"apply it before tax"},`+
			`{"id":"R1-2","severity":"should-fix","file":"pkg/cart/total.go","line":"77","summary":"rounding drifts on large carts"},`+
			`{"id":"R1-3","severity":"nit","file":"README.md","summary":"wording"}]}`),
		reviewComment("r2", 11, "lead", "triage", `{"round":1,"decisions":[`+
			`{"id":"R1-1","decision":"fix","reason":"real bug"},{"id":"R1-2","decision":"fix","reason":"yes"},`+
			`{"id":"R1-3","decision":"drop","reason":"style only"}]}`),
		reviewComment("r3", 12, "advisor", "review", `{"round":2,"verdict":"CHANGES","confirmed":["R1-1"],`+
			`"still_open":[{"id":"R1-2","summary":"the large-cart case still drifts"}],`+
			`"findings":[{"id":"R2-1","severity":"should-fix","file":"pkg/cart/total.go","line":90,"summary":"the fix leaks a lock"}]}`),
		reviewComment("r4", 13, "claude", "code-review", `{"findings":[{"id":"C1","severity":"nit","summary":"unused import"}]}`),
		reviewComment("r5", 14, "advisor", "review", "Prose review from before the register: looks fine."),
		{ID: "n1", Author: "jon", CreatedAt: ts(5, 15), Text: "an ordinary comment"},
	}
	prose := mk("tk-prose", "Only prose reviews")
	prose.Comments = []*model.Comment{
		reviewComment("p1", 10, "advisor", "review", "Looks fine, no findings."),
		reviewComment("p2", 11, "lead", "triage", "ship it"),
	}
	return []model.Issue{rev, prose}
}

func reviewStore(t *testing.T) *Store {
	t.Helper()
	store := goldenStore(t, testutil.WriteBeadsFile(t, testutil.TempBeadsDir(t), reviewIssues()))
	waitPhase2(t, store)
	return store
}

func TestGoldenIssueDetailReview(t *testing.T) {
	store := reviewStore(t)
	got, code := getGolden(t, store, "/api/v1/issues/tk-rev")
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	testutil.NewGoldenFile(t, goldenDir, "issue-detail-review.json").AssertJSON(got)
}

func TestIssueDetailReview(t *testing.T) {
	store := reviewStore(t)
	h := newTestHandler(t, func(c *Config) { c.Store = store })

	d := getJSON[IssueDetail](t, h, "/api/v1/issues/tk-rev")
	r := d.Review
	if r == nil {
		t.Fatal("tk-rev has no review")
	}
	// R1-1 confirmed, R1-2 still open after its fix decision, R1-3 dropped, R2-1 and C1 open.
	if r.Counts.Open != 3 || r.Counts.Fixed != 1 || r.Counts.Dropped != 1 || r.OpenBlocking != 2 {
		t.Errorf("counts = %+v, open_blocking %d", r.Counts, r.OpenBlocking)
	}
	if r.UnstructuredReviews != 1 || r.Orphans != 0 || len(r.Findings) != 5 || len(r.Rounds) != 2 {
		t.Errorf("review = %+v", r)
	}
	if f := r.Findings[1]; f.ID != "R1-2" || f.Line != 77 || f.Status != "open" || f.Decision != "fix" {
		t.Errorf("R1-2 = %+v", f)
	}

	// The comment summaries read as records, not as key dumps.
	want := map[string]string{
		"r1": "review R1 · CHANGES · 3 findings",
		"r2": "triage R1 · 2 fix · 1 drop",
		"r3": "review R2 · CHANGES · 1 finding · 1 confirmed · 1 still open",
		"r4": "code-review · 1 finding",
	}
	for _, c := range d.Comments {
		if w, ok := want[c.ID]; ok && c.Summary != w {
			t.Errorf("comment %s summary = %q, want %q", c.ID, c.Summary, w)
		}
	}
}

func TestIssueDetailWithoutRecordsHasNoReview(t *testing.T) {
	store := reviewStore(t)
	got, code := getGolden(t, store, "/api/v1/issues/tk-prose")
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	if _, has := got.(map[string]any)["review"]; has {
		t.Errorf("review present on a bead with only prose reviews: %v", got.(map[string]any)["review"])
	}
}
