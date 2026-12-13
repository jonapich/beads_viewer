package agentdesk

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// The RollupTokens tests port beads cmd/bd/comments_tokens_test.go with the
// same inputs and expected numbers.

var tokensT0 = time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)

// tokensComment builds a kind tokens comment created sec seconds after t0.
func tokensComment(sec int, body string) *model.Comment {
	return &model.Comment{Text: KindHeader + KindTokens + "\n" + body, CreatedAt: tokensT0.Add(time.Duration(sec) * time.Second)}
}

func tokenBody(agentType, agentID string, tokens any, toolUses, minutes any) string {
	m := map[string]any{"agent_type": agentType, "agent_id": agentID, "tokens": tokens, "tool_uses": toolUses, "minutes": minutes}
	b, _ := json.Marshal(m)
	return string(b)
}

func tokenIssue(id string, comments ...*model.Comment) *model.Issue {
	return &model.Issue{ID: id, Comments: comments}
}

func TestRollupTokensNewestRecordPerAgentWins(t *testing.T) {
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		tokensComment(1, tokenBody("coder", "a1", 100, 5, 2.5)),
		tokensComment(9, tokenBody("coder", "a1", 400, 9, 6.0)), // a resume: a larger running total
		tokensComment(5, tokenBody("coder", "a1", 250, 7, 4.0)), // older by created_at, later in order
	)})
	if rep.Self.Tokens != 400 || rep.Self.Agents != 1 || rep.Self.ToolUses != 9 || rep.Self.Minutes != 6 {
		t.Errorf("self = %+v", rep.Self.TokenRoleTotals)
	}
	if rep.Total.Tokens != 400 || rep.Descendants.Tokens != 0 {
		t.Errorf("total %d, descendants %d", rep.Total.Tokens, rep.Descendants.Tokens)
	}
}

func TestRollupTokensSameSecondTieGoesToTheLaterRecord(t *testing.T) {
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		tokensComment(3, tokenBody("coder", "a1", 100, 1, 1)),
		tokensComment(3, tokenBody("coder", "a1", 200, 2, 2)),
	)})
	if rep.Total.Tokens != 200 {
		t.Errorf("tokens = %d, want the later of two same-second records (200)", rep.Total.Tokens)
	}
}

func TestRollupTokensRecordWithoutAgentIDIsNeverDeduplicated(t *testing.T) {
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		tokensComment(1, `{"agent_type":"coder","tokens":10}`),
		tokensComment(2, `{"agent_type":"coder","tokens":20}`),
		tokensComment(3, `{"agent_type":"coder","agent_id":"  ","tokens":30}`),
		tokensComment(4, `{"agent_type":"coder","agent_id":7,"tokens":40}`),
	)})
	if rep.Total.Tokens != 100 || rep.Total.Agents != 4 {
		t.Errorf("total = %+v, want 100 tokens over 4 agents", rep.Total.TokenRoleTotals)
	}
}

func TestRollupTokensUnknownAgents(t *testing.T) {
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		tokensComment(1, tokenBody("coder", "null", nil, 3, 1.0)),
		tokensComment(2, tokenBody("coder", "neg", -5, 4, 2.0)),
		tokensComment(3, tokenBody("coder", "frac", 12.5, nil, nil)),
		tokensComment(4, tokenBody("coder", "str", "99", 1, 1)),
		tokensComment(5, tokenBody("coder", "whole", 1500.0, 1, 1)),
	)})
	c := rep.Total.ByRole["coder"]
	if c.Agents != 5 || c.UnknownAgents != 4 || c.Tokens != 1500 {
		t.Errorf("coder = %+v, want 5 agents, 4 unknown, 1500 tokens", c)
	}
	// tool_uses and minutes are still summed for an agent without a token figure.
	if c.ToolUses != 3+4+1+1 || c.Minutes != 5 {
		t.Errorf("coder tool_uses %d minutes %v, want 9 and 5", c.ToolUses, c.Minutes)
	}
}

func TestRollupTokensByRoleSums(t *testing.T) {
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		tokensComment(1, tokenBody("coder", "c1", 100, 1, 1.0)),
		tokensComment(2, tokenBody("coder", "c2", 50, 2, 0.5)),
		tokensComment(3, tokenBody("advisor", "v1", 70, 3, 2.0)),
		tokensComment(4, `{"agent_id":"n1","tokens":5}`), // no agent_type
	)})
	want := map[string]TokenRoleTotals{
		"coder":   {Tokens: 150, Agents: 2, ToolUses: 3, Minutes: 1.5},
		"advisor": {Tokens: 70, Agents: 1, ToolUses: 3, Minutes: 2},
		"none":    {Tokens: 5, Agents: 1},
	}
	if !reflect.DeepEqual(rep.Total.ByRole, want) {
		t.Errorf("by_role = %+v\nwant %+v", rep.Total.ByRole, want)
	}
	if rep.Total.Tokens != 225 || rep.Total.Agents != 4 {
		t.Errorf("total = %+v", rep.Total.TokenRoleTotals)
	}
}

func TestRollupTokensTwoLevelsIncludingAClosedChild(t *testing.T) {
	rep := RollupTokens([]*model.Issue{
		tokenIssue("x-1", tokensComment(1, tokenBody("advisor", "v1", 10, 1, 1))),
		tokenIssue("x-1.1", tokensComment(2, tokenBody("coder", "c1", 100, 1, 1))),
		tokenIssue("x-1.1.1", tokensComment(3, tokenBody("coder", "c2", 1000, 1, 1))),
		tokenIssue("x-1.2"), // a closed child with no comments still counts as a descendant
	})
	if rep.Descendants.Issues != 3 {
		t.Errorf("descendants.issues %d", rep.Descendants.Issues)
	}
	if rep.Self.Tokens != 10 || rep.Descendants.Tokens != 1100 || rep.Total.Tokens != 1110 {
		t.Errorf("self %d, descendants %d, total %d", rep.Self.Tokens, rep.Descendants.Tokens, rep.Total.Tokens)
	}
	if rep.Descendants.ByRole["coder"].Agents != 2 || rep.Total.ByRole["advisor"].Tokens != 10 {
		t.Errorf("by_role: descendants %+v total %+v", rep.Descendants.ByRole, rep.Total.ByRole)
	}
}

func TestRollupTokensSameAgentOnTwoBeadsCountsOnce(t *testing.T) {
	rep := RollupTokens([]*model.Issue{
		tokenIssue("x-1", tokensComment(1, tokenBody("coder", "a1", 100, 1, 1))),
		tokenIssue("x-1.1", tokensComment(9, tokenBody("coder", "a1", 300, 3, 3))),
	})
	if rep.Total.Tokens != 300 || rep.Total.Agents != 1 {
		t.Errorf("total = %+v, want the newest record (300) once", rep.Total.TokenRoleTotals)
	}
	// The agent is attributed to the bead that holds its newest record.
	if rep.Self.Agents != 0 || rep.Descendants.Agents != 1 || rep.Descendants.Tokens != 300 {
		t.Errorf("self %+v descendants %+v", rep.Self.TokenRoleTotals, rep.Descendants.TokenRoleTotals)
	}
}

func TestRollupTokensPongShapedRecordCounts(t *testing.T) {
	// What pong's slice_tokens.ps1 writes: no model, no usage.
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		tokensComment(1, `{"agent_type":"coder-senior","agent_id":"a1","tokens":123456,"tool_uses":42,"minutes":12.5}`),
	)})
	if rep.Total.Tokens != 123456 || rep.Total.ToolUses != 42 || rep.Total.Minutes != 12.5 {
		t.Errorf("total = %+v", rep.Total.TokenRoleTotals)
	}
	if _, ok := rep.Total.ByRole["coder-senior"]; !ok {
		t.Errorf("by_role = %+v, want the raw agent_type", rep.Total.ByRole)
	}
}

func TestRollupTokensIgnoresOtherKindsAndNonObjectBodies(t *testing.T) {
	rep := RollupTokens([]*model.Issue{tokenIssue("x-1",
		&model.Comment{Text: "plain comment", CreatedAt: tokensT0},
		&model.Comment{Text: KindHeader + "handoff\n" + `{"agent_id":"h","tokens":999}`, CreatedAt: tokensT0},
		tokensComment(1, `[1,2,3]`),
		tokensComment(2, `null`),
		tokensComment(3, `not json`),
		tokensComment(4, `"a string"`),
		tokensComment(5, tokenBody("coder", "a1", 7, 1, 1)),
	)})
	if rep.Total.Agents != 1 || rep.Total.Tokens != 7 {
		t.Errorf("total = %+v, want only the one object record", rep.Total.TokenRoleTotals)
	}
}

func TestRollupTokensSkipsNilEntries(t *testing.T) {
	rep := RollupTokens([]*model.Issue{
		tokenIssue("x-1", tokensComment(1, tokenBody("coder", "a1", 7, 1, 1))),
		nil,
		tokenIssue("x-1.1", nil, tokensComment(2, tokenBody("coder", "a2", 3, 1, 1))),
	})
	if rep.Total.Tokens != 10 || rep.Descendants.Issues != 1 {
		t.Errorf("total %d, descendants.issues %d", rep.Total.Tokens, rep.Descendants.Issues)
	}
}

func TestRollupTokensEmptyShapesEmitObjectsNotNull(t *testing.T) {
	b, err := json.Marshal(RollupTokens([]*model.Issue{tokenIssue("x-1")}))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"self":{"tokens":0,"agents":0,"unknown_agents":0,"tool_uses":0,"minutes":0,"by_role":{}},` +
		`"descendants":{"issues":0,"tokens":0,"agents":0,"unknown_agents":0,"tool_uses":0,"minutes":0,"by_role":{}},` +
		`"total":{"tokens":0,"agents":0,"unknown_agents":0,"tool_uses":0,"minutes":0,"by_role":{}}}`
	if string(b) != want {
		t.Errorf("json =\n%s\nwant\n%s", b, want)
	}
}

func tokenTree(issues ...model.Issue) []model.Issue { return issues }

func tokenChild(id, parent string) model.Issue {
	return model.Issue{ID: id, Dependencies: []*model.Dependency{{IssueID: id, DependsOnID: parent, Type: model.DepParentChild}}}
}

func tokenIDs(in []*model.Issue) []string {
	out := []string{}
	for _, is := range in {
		out = append(out, is.ID)
	}
	return out
}

func TestTokenDescendantsEdgeChildrenOverTwoLevels(t *testing.T) {
	all := tokenTree(
		model.Issue{ID: "r"},
		tokenChild("a", "r"), tokenChild("b", "r"),
		tokenChild("a1", "a"),
		model.Issue{ID: "unrelated"},
	)
	got := tokenIDs(TokenDescendants(all, "r"))
	// Level 1 before level 2, whatever the position in all.
	if want := []string{"a", "b", "a1"}; !reflect.DeepEqual(got, want) {
		t.Errorf("descendants = %v, want %v", got, want)
	}
}

func TestTokenDescendantsBreadthFirstOrder(t *testing.T) {
	// The grandchild is listed before the second child: BFS still puts level 1 first.
	all := tokenTree(
		model.Issue{ID: "r"},
		tokenChild("a", "r"),
		tokenChild("a1", "a"),
		tokenChild("b", "r"),
	)
	if got, want := tokenIDs(TokenDescendants(all, "r")), []string{"a", "b", "a1"}; !reflect.DeepEqual(got, want) {
		t.Errorf("descendants = %v, want %v", got, want)
	}
}

func TestTokenDescendantsEdgeLessDottedIDsAtAnyDepth(t *testing.T) {
	all := tokenTree(
		model.Issue{ID: "r"},
		model.Issue{ID: "r.1"},
		model.Issue{ID: "r.1.2"}, // reached under r.1 and, edge-less, under r too
		// r.3 has a parent-child edge to another issue: not under r.
		tokenChild("r.3", "other"),
		model.Issue{ID: "other"},
		// a non-parent-child edge does not stop the dotted arm
		model.Issue{ID: "r.4", Dependencies: []*model.Dependency{{IssueID: "r.4", DependsOnID: "other", Type: model.DepBlocks}}},
	)
	got := tokenIDs(TokenDescendants(all, "r"))
	if want := []string{"r.1", "r.1.2", "r.4"}; !reflect.DeepEqual(got, want) {
		t.Errorf("descendants = %v, want %v", got, want)
	}
	if got := tokenIDs(TokenDescendants(all, "other")); !reflect.DeepEqual(got, []string{"r.3"}) {
		t.Errorf("under other = %v", got)
	}
}

func TestTokenDescendantsLeavesOutWispsTemplatesAndInfraTypes(t *testing.T) {
	wisp := tokenChild("w", "r")
	wisp.Ephemeral = true
	tmpl := tokenChild("t", "r")
	tmpl.IsTemplate = true
	agent := tokenChild("ag", "r")
	agent.IssueType = "agent"
	role := tokenChild("ro", "r")
	role.IssueType = "role"
	msg := model.Issue{ID: "r.msg", IssueType: "message"}
	closed := tokenChild("c", "r")
	closed.Status = model.StatusClosed
	gate := tokenChild("g", "r")
	gate.IssueType = "gate"
	// a child of a wisp is not reached through it
	underWisp := tokenChild("w1", "w")

	all := tokenTree(model.Issue{ID: "r"}, wisp, tmpl, agent, role, msg, closed, gate, underWisp)
	if got, want := tokenIDs(TokenDescendants(all, "r")), []string{"c", "g"}; !reflect.DeepEqual(got, want) {
		t.Errorf("descendants = %v, want %v", got, want)
	}
}

func TestTokenDescendantsTerminatesOnACycle(t *testing.T) {
	all := tokenTree(tokenChild("a", "b"), tokenChild("b", "a"), tokenChild("c", "a"))
	if got, want := tokenIDs(TokenDescendants(all, "a")), []string{"b", "c"}; !reflect.DeepEqual(got, want) {
		t.Errorf("descendants = %v, want %v", got, want)
	}
}

func TestTokenDescendantsEachOnce(t *testing.T) {
	// Two edges to the same parent, plus a repeat through another path.
	x := tokenChild("x", "r")
	x.Dependencies = append(x.Dependencies, &model.Dependency{IssueID: "x", DependsOnID: "r", Type: model.DepParentChild},
		&model.Dependency{IssueID: "x", DependsOnID: "a", Type: model.DepParentChild})
	all := tokenTree(model.Issue{ID: "r"}, tokenChild("a", "r"), x)
	if got, want := tokenIDs(TokenDescendants(all, "r")), []string{"a", "x"}; !reflect.DeepEqual(got, want) {
		t.Errorf("descendants = %v, want %v", got, want)
	}
}
