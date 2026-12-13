package agentdesk

// tokens.go ports beads cmd/bd/comments_tokens.go (bd c44b43cf0): the agent
// token cost that `bd claude-hook SubagentStop` (or any other writer of kind
// `tokens` comments) records on beads. The rules are
// beads/docs/integrations/claude-code.md, "Subagent token cost" > "How the
// totals are deduplicated"; keep the two in step.
//
// Storage is append-only: every stop of an agent adds a kind `tokens` comment,
// and a resumed agent writes a new running total. Nothing is edited or deleted;
// the figures are deduplicated here, at read time, by agent_id.

import (
	"encoding/json"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// KindTokens is the comment kind that carries one agent's figures.
const KindTokens = "tokens"

// TokensNoRole is the by_role key of a record without an agent_type.
const TokensNoRole = "none"

// TokenRoleTotals is the figures of the agents of one role (agent_type). The
// JSON tags are those of `bd comments <id> --tokens --json`, so the API block
// reads exactly like bd's.
type TokenRoleTotals struct {
	Tokens int64 `json:"tokens"`
	// Agents counts distinct agents, those without a usable token figure
	// included; UnknownAgents is the part of Agents without one.
	Agents        int     `json:"agents"`
	UnknownAgents int     `json:"unknown_agents"`
	ToolUses      int     `json:"tool_uses"`
	Minutes       float64 `json:"minutes"`
}

// TokenTotals is TokenRoleTotals over every role, with the per-role split.
type TokenTotals struct {
	TokenRoleTotals
	ByRole map[string]TokenRoleTotals `json:"by_role"` // never nil: {} when empty, as bd emits
}

// TokenDescendantTotals adds the number of descendant issues that were read.
type TokenDescendantTotals struct {
	Issues int `json:"issues"`
	TokenTotals
}

// TokenReport is bd's tokensReport without issue_id (the API puts it under the
// issue).
type TokenReport struct {
	Self        TokenTotals           `json:"self"`
	Descendants TokenDescendantTotals `json:"descendants"`
	Total       TokenTotals           `json:"total"`
}

// tokenRecord is one decoded kind `tokens` comment.
type tokenRecord struct {
	issueID  string
	at       time.Time
	agentID  string // "" = an agent of its own, never deduplicated
	role     string
	tokens   int64
	known    bool // tokens is a whole number >= 0
	toolUses int
	minutes  float64
}

func newTokenTotals() TokenTotals {
	return TokenTotals{ByRole: map[string]TokenRoleTotals{}}
}

// add counts one agent's newest record.
func (t *TokenTotals) add(r tokenRecord) {
	addTokenRecord(&t.TokenRoleTotals, r)
	role := t.ByRole[r.role]
	addTokenRecord(&role, r)
	t.ByRole[r.role] = role
}

func addTokenRecord(t *TokenRoleTotals, r tokenRecord) {
	t.Agents++
	if r.known {
		t.Tokens += r.tokens
	} else {
		t.UnknownAgents++
	}
	t.ToolUses += r.toolUses
	t.Minutes += r.minutes
}

// finish rounds the summed minutes to 0.1, so float noise never reaches the output.
func (t *TokenTotals) finish() {
	t.Minutes = roundTenth(t.Minutes)
	for role, tot := range t.ByRole {
		tot.Minutes = roundTenth(tot.Minutes)
		t.ByRole[role] = tot
	}
}

func roundTenth(v float64) float64 { return math.Round(v*10) / 10 }

// parseTokenRecords decodes the kind `tokens` comments of issue, in comment
// order. A comment of another kind, or whose body is not a JSON object, is not
// a record.
func parseTokenRecords(issue *model.Issue) []tokenRecord {
	var out []tokenRecord
	for _, c := range issue.Comments {
		if c == nil {
			continue
		}
		p := ParseComment(c.Text)
		if p.Kind != KindTokens {
			continue
		}
		// Decode the raw body, not p.Data: bd's integer path is ParseInt first,
		// which a float64 would lose.
		var data map[string]json.RawMessage
		if json.Unmarshal([]byte(strings.TrimSpace(p.Body)), &data) != nil || data == nil {
			continue
		}
		rec := tokenRecord{issueID: issue.ID, at: c.CreatedAt, role: TokensNoRole}
		var s string
		if json.Unmarshal(data["agent_id"], &s) == nil {
			rec.agentID = strings.TrimSpace(s)
		}
		if json.Unmarshal(data["agent_type"], &s) == nil && strings.TrimSpace(s) != "" {
			rec.role = strings.TrimSpace(s)
		}
		rec.tokens, rec.known = wholeJSONNumber(data["tokens"])
		if rec.known && rec.tokens < 0 {
			rec.tokens, rec.known = 0, false
		}
		if v, ok := jsonNumber(data["tool_uses"]); ok && v >= 0 {
			rec.toolUses = int(math.Round(v))
		}
		if v, ok := jsonNumber(data["minutes"]); ok && v >= 0 {
			rec.minutes = v
		}
		out = append(out, rec)
	}
	return out
}

// jsonNumber reads a JSON number; anything else (null, a string, an object, a
// missing field) is not one.
func jsonNumber(raw json.RawMessage) (float64, bool) {
	s := strings.TrimSpace(string(raw))
	if s == "" || (s[0] != '-' && (s[0] < '0' || s[0] > '9')) {
		return 0, false
	}
	var f float64
	if json.Unmarshal([]byte(s), &f) != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0, false
	}
	return f, true
}

// wholeJSONNumber reads a JSON number that is a whole number (1500 and 1500.0
// both are; 12.5, null and "12" are not).
func wholeJSONNumber(raw json.RawMessage) (int64, bool) {
	if n, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64); err == nil {
		return n, true
	}
	f, ok := jsonNumber(raw)
	if !ok || f != math.Trunc(f) || math.Abs(f) >= 1<<62 {
		return 0, false
	}
	return int64(f), true
}

// RollupTokens applies the dedup rule to root and its descendants. issues[0]
// must be the root; the rest are its descendants in TokenDescendants order.
// nil entries are skipped.
//
//  1. Only comments of kind tokens whose body is a JSON object count.
//  2. Records are grouped by agent_id; a record without one is an agent of its
//     own and is never deduplicated.
//  3. The newest record of a group counts: the highest created_at, and on a
//     tie the later one in the bead's comment order. Across beads a tie goes
//     to the later one in read order: the root is earliest, then its
//     descendants in breadth-first order, level by level.
//  4. An agent's tokens count when its newest record has a whole number >= 0.
//     Otherwise the agent is counted in unknown_agents and adds 0. tool_uses
//     and minutes are summed when they are numbers.
//  5. The records of the root and of every descendant are pooled, and step 2
//     runs over the whole pool. Each agent is then attributed to the issue that
//     holds its newest record: the root is "self", the others "descendants".
func RollupTokens(issues []*model.Issue) TokenReport {
	rep := TokenReport{
		Self:        newTokenTotals(),
		Descendants: TokenDescendantTotals{TokenTotals: newTokenTotals()},
		Total:       newTokenTotals(),
	}
	var live []*model.Issue
	for _, is := range issues {
		if is != nil {
			live = append(live, is)
		}
	}
	if len(live) == 0 {
		return rep
	}
	root := live[0].ID
	rep.Descendants.Issues = len(live) - 1

	var winners []tokenRecord
	byAgent := map[string]int{}
	for _, issue := range live {
		for _, rec := range parseTokenRecords(issue) {
			if rec.agentID == "" {
				winners = append(winners, rec)
				continue
			}
			i, seen := byAgent[rec.agentID]
			switch {
			case !seen:
				byAgent[rec.agentID] = len(winners)
				winners = append(winners, rec)
			case !rec.at.Before(winners[i].at):
				winners[i] = rec
			}
		}
	}
	for _, rec := range winners {
		rep.Total.add(rec)
		if rec.issueID == root {
			rep.Self.add(rec)
		} else {
			rep.Descendants.TokenTotals.add(rec)
		}
	}
	rep.Self.finish()
	rep.Descendants.TokenTotals.finish()
	rep.Total.finish()
	return rep
}

// tokenSkipType reports the issue types bd's default listing leaves out
// (beads/internal/storage/domain/infra_types.go): they are never descendants.
func tokenSkipType(t model.IssueType) bool {
	switch t {
	case "agent", "role", "message":
		return true
	}
	return false
}

// TokenDescendants returns rootID's persistent descendants in breadth-first
// order, level by level, each once. It reproduces bd's child set: an issue is a
// child of the target of each of its parent-child dependencies, and an issue
// with no parent-child dependency at all is also a child of every dotted-id
// prefix of its id (the edge-less arm of bd's ParentID filter, at any depth).
// Wisps (ephemeral), templates and agent, role and message issues are left out;
// closed issues and gates are kept. Within a level, the order of all is kept.
func TokenDescendants(all []model.Issue, rootID string) []*model.Issue {
	children := map[string][]*model.Issue{}
	for i := range all {
		is := &all[i]
		if is.Ephemeral || is.IsTemplate || tokenSkipType(is.IssueType) {
			continue
		}
		hasEdge := false
		for _, d := range is.Dependencies {
			if d == nil || d.Type != model.DepParentChild {
				continue
			}
			hasEdge = true
			if d.DependsOnID != "" {
				children[d.DependsOnID] = append(children[d.DependsOnID], is)
			}
		}
		if hasEdge {
			continue
		}
		for j := 0; j < len(is.ID); j++ {
			if is.ID[j] == '.' {
				prefix := is.ID[:j]
				children[prefix] = append(children[prefix], is)
			}
		}
	}
	var out []*model.Issue
	visited := map[string]bool{rootID: true}
	for queue := []string{rootID}; len(queue) > 0; queue = queue[1:] {
		for _, c := range children[queue[0]] {
			if visited[c.ID] {
				continue
			}
			visited[c.ID] = true
			queue = append(queue, c.ID)
			out = append(out, c)
		}
	}
	return out
}
