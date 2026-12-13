package api

import (
	"net/http"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/testutil"
)

// tokensRecord is a kind tokens comment (what bd's SubagentStop hook writes).
func tokensRecord(id string, hour int, body string) *model.Comment {
	return &model.Comment{ID: id, Author: "hook", CreatedAt: ts(5, hour), Text: "bd-kind: tokens\n" + body}
}

// costIssues is a small tracker for the agent cost fixtures: an epic with one
// self record, a child that re-fired an agent (two records, the newer larger)
// and has a record without a figure, a closed grandchild with a record, a wisp
// whose record never rolls up, and a bead with no records at all.
func costIssues() []model.Issue {
	mk := func(id, title string, status model.Status) model.Issue {
		return model.Issue{
			ID: id, Title: title, Status: status, Priority: 2, IssueType: model.TypeTask,
			CreatedAt: ts(1, 9), UpdatedAt: ts(1, 9), CreatedBy: "agent",
		}
	}
	epic := mk("tk-epic", "Agent cost epic", model.StatusOpen)
	epic.IssueType = model.TypeEpic
	epic.Comments = []*model.Comment{
		tokensRecord("t1", 9, `{"agent_type":"advisor","agent_id":"adv-1","tokens":50000,"tool_uses":10,"minutes":4.5}`),
	}

	a := mk("tk-a", "Cart model", model.StatusInProgress)
	a.Dependencies = []*model.Dependency{dep("tk-a", "tk-epic", model.DepParentChild)}
	a.Comments = []*model.Comment{
		tokensRecord("t2", 10, `{"agent_type":"coder","agent_id":"cod-1","tokens":100000,"tool_uses":20,"minutes":10}`),
		tokensRecord("t3", 12, `{"agent_type":"coder","agent_id":"cod-1","tokens":250000,"tool_uses":45,"minutes":22.5}`),
		tokensRecord("t4", 13, `{"agent_type":"coder","agent_id":"cod-2","tokens":null,"error":"no assistant usage in the transcript"}`),
		{ID: "n1", Author: "jon", CreatedAt: ts(5, 14), Text: "an ordinary comment"},
	}

	a1 := mk("tk-a.1", "Cart totals", model.StatusClosed)
	a1.ClosedAt = tsp(5, 15)
	a1.Dependencies = []*model.Dependency{dep("tk-a.1", "tk-a", model.DepParentChild)}
	a1.Comments = []*model.Comment{
		tokensRecord("t5", 11, `{"agent_type":"coder","agent_id":"cod-3","tokens":30000,"tool_uses":5,"minutes":2}`),
	}

	wisp := mk("tk-wisp", "A wisp", model.StatusOpen)
	wisp.Ephemeral = true
	wisp.Dependencies = []*model.Dependency{dep("tk-wisp", "tk-epic", model.DepParentChild)}
	wisp.Comments = []*model.Comment{
		tokensRecord("t6", 9, `{"agent_type":"coder","agent_id":"cod-w","tokens":999999,"tool_uses":1,"minutes":1}`),
	}

	quiet := mk("tk-quiet", "Never ran an agent", model.StatusOpen)

	return []model.Issue{epic, a, a1, wisp, quiet}
}

func costStore(t *testing.T) *Store {
	t.Helper()
	store := goldenStore(t, testutil.WriteBeadsFile(t, testutil.TempBeadsDir(t), costIssues()))
	waitPhase2(t, store)
	return store
}

func TestGoldenIssueDetailCost(t *testing.T) {
	store := costStore(t)
	got, code := getGolden(t, store, "/api/v1/issues/tk-epic")
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	testutil.NewGoldenFile(t, goldenDir, "issue-detail-cost.json").AssertJSON(got)
}

func TestIssueDetailTokenCost(t *testing.T) {
	store := costStore(t)
	h := newTestHandler(t, func(c *Config) { c.Store = store })

	epic := getJSON[IssueDetail](t, h, "/api/v1/issues/tk-epic")
	r := epic.TokenCost
	if r == nil {
		t.Fatal("tk-epic has no token_cost")
	}
	// The newest cod-1 record (250000) counts once; the wisp's record is ignored.
	if r.Self.Tokens != 50000 || r.Self.Agents != 1 {
		t.Errorf("self = %+v", r.Self.TokenRoleTotals)
	}
	if r.Descendants.Issues != 2 || r.Descendants.Tokens != 280000 || r.Descendants.Agents != 3 || r.Descendants.UnknownAgents != 1 {
		t.Errorf("descendants = issues %d %+v", r.Descendants.Issues, r.Descendants.TokenRoleTotals)
	}
	if r.Total.Tokens != 330000 || r.Total.Agents != 4 || r.Total.UnknownAgents != 1 || r.Total.ToolUses != 60 || r.Total.Minutes != 29 {
		t.Errorf("total = %+v", r.Total.TokenRoleTotals)
	}
	if got := r.Total.ByRole["coder"]; got.Tokens != 280000 || got.Agents != 3 || got.UnknownAgents != 1 {
		t.Errorf("coder = %+v", got)
	}
	if got := r.Total.ByRole["advisor"]; got.Tokens != 50000 || got.Agents != 1 {
		t.Errorf("advisor = %+v", got)
	}

	// A child sees its own subtree only.
	a := getJSON[IssueDetail](t, h, "/api/v1/issues/tk-a")
	if a.TokenCost == nil || a.TokenCost.Total.Tokens != 280000 || a.TokenCost.Descendants.Issues != 1 || a.TokenCost.Self.Tokens != 250000 {
		t.Errorf("tk-a token_cost = %+v", a.TokenCost)
	}
}

func TestIssueDetailWithoutRecordsHasNoTokenCost(t *testing.T) {
	store := costStore(t)
	got, code := getGolden(t, store, "/api/v1/issues/tk-quiet")
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	if _, has := got.(map[string]any)["token_cost"]; has {
		t.Errorf("token_cost present on a bead without records: %v", got.(map[string]any)["token_cost"])
	}
	// The wisp itself has a record, so it shows its own cost.
	w := getJSON[IssueDetail](t, newTestHandler(t, func(c *Config) { c.Store = store }), "/api/v1/issues/tk-wisp")
	if w.TokenCost == nil || w.TokenCost.Self.Tokens != 999999 {
		t.Errorf("wisp token_cost = %+v", w.TokenCost)
	}
}
