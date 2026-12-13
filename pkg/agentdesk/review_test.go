package agentdesk

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// These tests port beads cmd/bd/comments_findings_test.go (bd ed0bf657f) with
// the same inputs and expected figures, so bd's fold and this one stay in step.

var reviewT0 = time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)

// reviewComment builds a kinded comment by author, sec seconds after t0.
func reviewComment(sec int, kind, author, body string) *model.Comment {
	return &model.Comment{
		Text:      KindHeader + kind + "\n" + body,
		Author:    author,
		CreatedAt: reviewT0.Add(time.Duration(sec) * time.Second),
	}
}

func reviewOf(comments ...*model.Comment) *Register {
	return ReviewRegister(model.Issue{ID: "x-1", Comments: comments})
}

func mustRegister(t *testing.T, comments ...*model.Comment) *Register {
	t.Helper()
	rep := reviewOf(comments...)
	if rep == nil {
		t.Fatal("no register")
	}
	return rep
}

func TestReviewRegisterNilWithoutRecords(t *testing.T) {
	if reviewOf() != nil {
		t.Error("an issue with no comments has a register")
	}
	// Prose reviews and a triage that is not a record: nothing structured to show.
	rep := reviewOf(
		reviewComment(1, "review", "advisor", "Findings: R1-1 blocking, some prose"),
		reviewComment(2, "triage", "lead", "R1-1 fix"),
		reviewComment(3, "review", "advisor", `{"findings":[]}`),
	)
	if rep != nil {
		t.Errorf("register = %+v, want nil", rep)
	}
}

func TestReviewRegisterJSONNeverNull(t *testing.T) {
	rep := mustRegister(t, reviewComment(1, "review", "a", `{"findings":[{"id":"R1-1","severity":"nit","summary":"s"}]}`))
	b, err := json.Marshal(rep)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"counts":{"open":1,"fixed":0,"dropped":0},"open_blocking":0,"unstructured_reviews":0,"orphans":0,` +
		`"rounds":[{"round":1,"open":1,"fixed":0,"dropped":0}],` +
		`"findings":[{"id":"R1-1","round":1,"severity":"nit","summary":"s","kind":"review","author":"a",` +
		`"raised_at":"2026-12-12T10:00:01Z","status":"open",` +
		`"history":[{"at":"2026-12-12T10:00:01Z","author":"a","kind":"review","event":"raised"}]}]}`
	if string(b) != want {
		t.Errorf("json:\n got %s\nwant %s", b, want)
	}
}

func TestReviewRegisterRaiseAndIgnoreOtherKinds(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "advisor", `{"round":1,"verdict":"CHANGES","findings":[`+
			`{"id":"R1-1","severity":"blocking","file":"a.go","line":42,"summary":"leak","fix":"close it","failure_scenario":"x"},`+
			`{"id":"R1-2","severity":"nit","summary":"typo","line":"7"}]}`),
		reviewComment(2, "handoff", "coder", `{"findings":[{"id":"H1-1","severity":"nit","summary":"not a record"}]}`),
		&model.Comment{Text: `{"findings":[{"id":"P1-1","severity":"nit","summary":"no kind header"}]}`, CreatedAt: reviewT0},
	)
	if len(rep.Findings) != 2 || rep.Counts != (Counts{Open: 2}) || rep.OpenBlocking != 1 {
		t.Fatalf("report = %+v", rep)
	}
	f := rep.Findings[0]
	if f.ID != "R1-1" || f.Round != 1 || f.Severity != "blocking" || f.File != "a.go" || f.Line != 42 || f.Summary != "leak" ||
		f.Fix != "close it" || f.Kind != "review" || f.Author != "advisor" || f.RaisedAt != "2026-12-12T10:00:01Z" || f.Status != "open" {
		t.Errorf("R1-1 = %+v", f)
	}
	if len(f.History) != 1 || f.History[0] != (FindingEvent{At: "2026-12-12T10:00:01Z", Author: "advisor", Kind: "review", Event: "raised"}) {
		t.Errorf("history = %+v", f.History)
	}
	if rep.Findings[1].Line != 7 {
		t.Errorf("a digit-string line is normalised: %d", rep.Findings[1].Line)
	}
}

// A line is a whole number from 1 to 2^31-1, as a JSON number or a digit string
// (beads-zun.20); anything else is no line. Mirrors bd's
// TestFoldFindingsDropsAnInvalidLine.
func TestReviewRegisterLineBound(t *testing.T) {
	cases := []struct {
		line string
		want int
	}{
		{`2147483647`, 2147483647},
		{`"2147483647"`, 2147483647},
		{`2147483648`, 0},
		{`"2147483648"`, 0},
		{`"99999999999999999999"`, 0},
		{`"0"`, 0},
		{`"007"`, 7},
		{`"-3"`, 0},
		{`"1.5"`, 0},
		{`1.5`, 0},
		{`0`, 0},
	}
	for _, c := range cases {
		rep := mustRegister(t, reviewComment(1, "review", "a", `{"findings":[{"id":"R1-1","severity":"nit","summary":"s","line":`+c.line+`}]}`))
		if got := rep.Findings[0].Line; got != c.want {
			t.Errorf("line %s = %d, want %d", c.line, got, c.want)
		}
	}
}

func TestReviewRegisterTriage(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "advisor", `{"round":1,"findings":[`+
			`{"id":"R1-1","severity":"blocking","summary":"a"},{"id":"R1-2","severity":"should-fix","summary":"b"},`+
			`{"id":"R1-3","severity":"nit","summary":"c"},{"id":"R1-4","severity":"nit","summary":"d"}]}`),
		reviewComment(2, "triage", "lead", `{"round":1,"decisions":[`+
			`{"id":"R1-1","decision":"fix","reason":"real"},{"id":"R1-2","decision":"fix","reason":"real"},`+
			`{"id":"R1-3","decision":"drop","reason":"style only"},{"id":"R1-4","decision":"fixed"}]}`),
	)
	status := map[string]string{}
	for _, f := range rep.Findings {
		status[f.ID] = f.Status
	}
	if status["R1-1"] != "open" || status["R1-2"] != "open" || status["R1-3"] != "dropped" || status["R1-4"] != "fixed" {
		t.Errorf("statuses = %v", status)
	}
	if rep.Counts != (Counts{Open: 2, Fixed: 1, Dropped: 1}) || rep.OpenBlocking != 2 {
		t.Errorf("counts = %+v, open_blocking %d", rep.Counts, rep.OpenBlocking)
	}
	drop := rep.Findings[2]
	if drop.Decision != "drop" || drop.Reason != "style only" || drop.DecidedBy != "lead" || drop.DecidedAt != "2026-12-12T10:00:02Z" {
		t.Errorf("R1-3 decision = %+v", drop)
	}
	if len(drop.History) != 2 || drop.History[1].Event != "drop" || drop.History[1].Kind != "triage" || drop.History[1].Note != "style only" {
		t.Errorf("R1-3 history = %+v", drop.History)
	}
}

func TestReviewRegisterConfirmedAndStillOpen(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "advisor", `{"round":1,"findings":[`+
			`{"id":"R1-1","severity":"blocking","summary":"a"},{"id":"R1-2","severity":"blocking","summary":"b"}]}`),
		reviewComment(2, "triage", "lead", `{"decisions":[{"id":"R1-1","decision":"fix"},{"id":"R1-2","decision":"fix"}]}`),
		// Round 2: R1-1 is confirmed fixed, R1-2 is still wrong, and a new finding is raised.
		reviewComment(3, "review", "advisor", `{"round":2,"confirmed":["R1-1"],"still_open":[{"id":"R1-2","summary":"still leaks"}],`+
			`"findings":[{"id":"R2-1","severity":"should-fix","summary":"new"}]}`),
	)
	by := map[string]Finding{}
	for _, f := range rep.Findings {
		by[f.ID] = f
	}
	if by["R1-1"].Status != "fixed" || by["R1-1"].Decision != "fix" {
		t.Errorf("R1-1 = %+v, want fixed with its decision kept", by["R1-1"])
	}
	r2 := by["R1-2"]
	if r2.Status != "open" || r2.Decision != "fix" || r2.Round != 1 {
		t.Errorf("R1-2 = %+v, want open, decision kept, round 1", r2)
	}
	if last := r2.History[len(r2.History)-1]; last.Event != "still_open" || last.Note != "still leaks" {
		t.Errorf("R1-2 history = %+v", r2.History)
	}
	if by["R2-1"].Round != 2 {
		t.Errorf("R2-1 round = %d", by["R2-1"].Round)
	}
	if len(rep.Rounds) != 2 ||
		rep.Rounds[0] != (RoundCount{Round: 1, Counts: Counts{Open: 1, Fixed: 1}}) ||
		rep.Rounds[1] != (RoundCount{Round: 2, Counts: Counts{Open: 1}}) {
		t.Errorf("rounds = %+v", rep.Rounds)
	}
	if rep.OpenBlocking != 2 {
		t.Errorf("open_blocking = %d, want R1-2 and R2-1", rep.OpenBlocking)
	}
}

func TestReviewRegisterNewestEventWins(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "advisor", `{"findings":[{"id":"R1-1","severity":"nit","summary":"a"}]}`),
		reviewComment(2, "triage", "lead", `{"decisions":[{"id":"R1-1","decision":"drop","reason":"no"}]}`),
		reviewComment(3, "triage", "lead", `{"decisions":[{"id":"R1-1","decision":"fix","reason":"on second thought"}]}`),
	)
	f := rep.Findings[0]
	if f.Status != "open" || f.Decision != "fix" || f.Reason != "on second thought" {
		t.Errorf("a later fix reopens a drop: %+v", f)
	}
	// A confirmation after a drop is the newest event too.
	rep = mustRegister(t,
		reviewComment(1, "review", "advisor", `{"findings":[{"id":"R1-1","severity":"nit","summary":"a"}]}`),
		reviewComment(2, "triage", "lead", `{"decisions":[{"id":"R1-1","decision":"drop","reason":"no"}]}`),
		reviewComment(3, "review", "advisor", `{"confirmed":["R1-1"]}`),
	)
	if got := rep.Findings[0].Status; got != "fixed" {
		t.Errorf("status = %s, want fixed", got)
	}
}

func TestReviewRegisterRepostUpdatesButKeepsRound(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "advisor", `{"round":1,"findings":[{"id":"R1-1","severity":"nit","file":"a.go","line":3,"summary":"old","fix":"f"}]}`),
		reviewComment(2, "code-review", "claude", `{"round":4,"findings":[{"id":"R1-1","severity":"blocking","summary":"new"}]}`),
	)
	if len(rep.Findings) != 1 {
		t.Fatalf("findings = %+v", rep.Findings)
	}
	f := rep.Findings[0]
	if f.Round != 1 || f.Severity != "blocking" || f.Summary != "new" || f.File != "a.go" || f.Line != 3 || f.Fix != "f" {
		t.Errorf("repost = %+v (newest wins, omitted fields kept, round stays 1)", f)
	}
	if f.Kind != "review" || f.Author != "advisor" || len(f.History) != 2 {
		t.Errorf("kind/author stay those of the first sight; history has both: %+v", f)
	}
}

func TestReviewRegisterRound(t *testing.T) {
	tests := []struct {
		name, body string
		want       int
	}{
		{"record round wins over the id", `{"round":3,"findings":[{"id":"R1-1","severity":"nit","summary":"s"}]}`, 3},
		{"digits of the id", `{"findings":[{"id":"R2-1","severity":"nit","summary":"s"}]}`, 2},
		{"prefix of several letters", `{"findings":[{"id":"CR5-2","severity":"nit","summary":"s"}]}`, 5},
		{"an id with one number names no round", `{"findings":[{"id":"C3","severity":"nit","summary":"s"}]}`, 1},
		{"round zero in the id falls back to 1", `{"findings":[{"id":"R0-4","severity":"nit","summary":"s"}]}`, 1},
		{"default", `{"findings":[{"id":"A7","severity":"nit","summary":"s"}]}`, 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rep := mustRegister(t, reviewComment(1, "review", "a", tt.body))
			if got := rep.Findings[0].Round; got != tt.want {
				t.Errorf("round = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestReviewRegisterOrderedByRoundThenFirstSeen(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "a", `{"round":2,"findings":[{"id":"R2-2","severity":"nit","summary":"s"},{"id":"R2-1","severity":"nit","summary":"s"}]}`),
		reviewComment(2, "code-review", "c", `{"findings":[{"id":"C1","severity":"nit","summary":"s"}]}`),
		reviewComment(3, "review", "a", `{"round":1,"findings":[{"id":"R1-1","severity":"nit","summary":"s"}]}`),
	)
	var ids []string
	for _, f := range rep.Findings {
		ids = append(ids, f.ID)
	}
	if got := strings.Join(ids, " "); got != "C1 R1-1 R2-2 R2-1" {
		t.Errorf("order = %s", got)
	}
}

func TestReviewRegisterOrphans(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "triage", "lead", `{"round":3,"decisions":[{"id":"R3-1","decision":"drop","reason":"r"},{"id":"R3-2","decision":"fix"}]}`),
		reviewComment(2, "review", "a", `{"confirmed":["R9-1"],"still_open":["R9-2"]}`),
	)
	if rep.Orphans != 4 || len(rep.Findings) != 4 {
		t.Fatalf("orphans %d, findings %+v", rep.Orphans, rep.Findings)
	}
	by := map[string]Finding{}
	for _, f := range rep.Findings {
		by[f.ID] = f
	}
	if by["R3-1"].Status != "dropped" || by["R3-2"].Status != "open" || by["R9-1"].Status != "fixed" || by["R9-2"].Status != "open" {
		t.Errorf("statuses = %+v", by)
	}
	if o := by["R3-1"]; o.Summary != "" || o.Severity != "" || o.Round != 3 {
		t.Errorf("orphan = %+v", o)
	}
	if rep.Counts != (Counts{Open: 2, Fixed: 1, Dropped: 1}) {
		t.Errorf("counts = %+v", rep.Counts)
	}

	// Raised after its decision: the row stops being an orphan and keeps its status.
	rep = mustRegister(t,
		reviewComment(1, "triage", "lead", `{"decisions":[{"id":"R1-1","decision":"drop","reason":"r"}]}`),
		reviewComment(2, "review", "a", `{"findings":[{"id":"R1-1","severity":"nit","summary":"late"}]}`),
	)
	f := rep.Findings[0]
	if rep.Orphans != 0 || f.Status != "dropped" || f.Summary != "late" || f.Author != "a" {
		t.Errorf("late raise: orphans %d, %+v", rep.Orphans, f)
	}
}

func TestReviewRegisterProseIsCounted(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "advisor", "Findings: R1-1 blocking, some prose"),
		reviewComment(2, "code-review", "claude", `["not","an","object"]`),
		reviewComment(3, "review", "advisor", `{"verdict":"APPROVE"}`),
		reviewComment(4, "triage", "lead", "R1-1 fix"),
		reviewComment(5, "review", "advisor", `{"findings":[{"id":"R1-1","severity":"nit","summary":"s"}]}`),
	)
	if rep.UnstructuredReviews != 3 {
		t.Errorf("unstructured_reviews = %d, want 3 (prose triage is not counted)", rep.UnstructuredReviews)
	}
	if len(rep.Findings) != 1 || rep.Findings[0].Status != "open" {
		t.Errorf("findings = %+v", rep.Findings)
	}
}

// TestReviewRegisterPongShapes folds the records the pong dispatcher already
// posts, verbatim: a review hand-off with failure_scenario and a numeric string
// line, a triage with decisions only, and a re-review with confirmed and
// still_open.
func TestReviewRegisterPongShapes(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "reviewer", `{"round":1,"verdict":"CHANGES","findings":[`+
			`{"id":"R1-1","severity":"blocking","file":"tools/dispatch.ps1","line":120,"summary":"races","failure_scenario":"two lanes","fix":"lock"},`+
			`{"id":"R1-2","severity":"should-fix","file":"tools/slice_log.ps1","line":"8","summary":"drops rows","failure_scenario":"x","fix":"keep"},`+
			`{"id":"R1-3","severity":"nit","file":"README.md","line":1,"summary":"wording","failure_scenario":"","fix":""}],`+
			`"confirmed":[],"still_open":[]}`),
		reviewComment(2, "triage", "lead", `{"round":1,"decisions":[`+
			`{"id":"R1-1","decision":"fix","reason":"real race"},`+
			`{"id":"R1-2","decision":"fix","reason":"yes"},`+
			`{"id":"R1-3","decision":"drop","reason":"not worth it"}]}`),
		reviewComment(3, "review", "reviewer", `{"round":2,"verdict":"CHANGES","findings":[],"confirmed":["R1-1"],"still_open":["R1-2"]}`),
		reviewComment(4, "review", "reviewer", `{"round":3,"verdict":"APPROVE","findings":[],"confirmed":["R1-2"],"still_open":[]}`),
	)
	if rep.Counts != (Counts{Fixed: 2, Dropped: 1}) || rep.OpenBlocking != 0 || rep.Orphans != 0 || rep.UnstructuredReviews != 0 {
		t.Errorf("report = %+v", rep)
	}
	if len(rep.Rounds) != 1 || rep.Rounds[0].Round != 1 {
		t.Errorf("rounds = %+v", rep.Rounds)
	}
	if got := rep.Findings[1].Line; got != 8 {
		t.Errorf("R1-2 line = %d", got)
	}
}

func TestReviewRegisterSkipsEntriesWithoutAnId(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "a", `{"findings":[{"severity":"nit","summary":"no id"},"x",{"id":"","summary":"blank"},{"id":"R1-1","severity":"nit","summary":"ok"}]}`),
		reviewComment(2, "triage", "a", `{"decisions":[{"decision":"fix"},{"id":"R1-1","decision":"later"}]}`),
	)
	if len(rep.Findings) != 1 || rep.Findings[0].Status != "open" || rep.Findings[0].Decision != "" {
		t.Errorf("findings = %+v", rep.Findings)
	}
}

// Ids are compared exactly after trimming; case matters.
func TestReviewRegisterIdsAreExact(t *testing.T) {
	rep := mustRegister(t,
		reviewComment(1, "review", "a", `{"findings":[{"id":" R1-3 ","severity":"nit","summary":"s"}]}`),
		reviewComment(2, "triage", "lead", `{"decisions":[{"id":"r1-3","decision":"drop","reason":"x"}]}`),
	)
	if len(rep.Findings) != 2 || rep.Orphans != 1 {
		t.Fatalf("findings = %+v, orphans %d", rep.Findings, rep.Orphans)
	}
	if rep.Findings[0].ID != "R1-3" || rep.Findings[0].Status != "open" {
		t.Errorf("R1-3 = %+v", rep.Findings[0])
	}
}

func TestSummaryOfRegisterRecords(t *testing.T) {
	tests := []struct {
		kind, body, want string
	}{
		{"review", `{"round":2,"verdict":"CHANGES","findings":[{"id":"R2-1","severity":"nit","summary":"a"},{"id":"R2-2","severity":"nit","summary":"b"},{"id":"R2-3","severity":"nit","summary":"c"}]}`,
			"review R2 · CHANGES · 3 findings"},
		{"review", `{"verdict":"APPROVE","findings":[{"id":"R3-1","severity":"nit","summary":"a"}],"confirmed":["R2-1","R2-2"],"still_open":["R2-3"]}`,
			"review R3 · APPROVE · 1 finding · 2 confirmed · 1 still open"},
		{"code-review", `{"findings":[{"id":"C1","severity":"nit","summary":"a"}]}`, "code-review · 1 finding"},
		{"triage", `{"round":1,"decisions":[{"id":"R1-1","decision":"fix"},{"id":"R1-2","decision":"fix"},{"id":"R1-3","decision":"fix"},{"id":"R1-4","decision":"fix"},{"id":"R1-5","decision":"drop","reason":"x"}]}`,
			"triage R1 · 4 fix · 1 drop"},
		// Not a record: the generic summary stays.
		{"review", `{"verdict":"APPROVE"}`, "review {verdict}"},
	}
	for _, tt := range tests {
		got := ParseComment(KindHeader + tt.kind + "\n" + tt.body).Summary()
		if got != tt.want {
			t.Errorf("%s summary = %q, want %q", tt.kind, got, tt.want)
		}
	}
	if got := ParseComment(KindHeader + "review\nplain prose").Summary(); got != "review plain prose" {
		t.Errorf("prose summary = %q", got)
	}
}
