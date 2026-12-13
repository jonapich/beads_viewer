package agentdesk

// review.go ports beads cmd/bd/comments_findings.go (bd ed0bf657f): the review
// register of `bd comments <id> --findings`. Findings and the lead's triage
// decisions are kinded comments whose body is a JSON record (kinds review and
// code-review for findings, triage for decisions). Storage is append-only and
// the register is a read-time fold over the bead's comments, exactly like the
// tokens kind. The shapes, the validation and the fold rules are
// beads/docs/workflows/review-register.md, "How the register is built"; keep
// the two in step (review_test.go carries the cases of bd's fold table).
//
// bv never validates a record (bd refuses a bad one at write time); it reads
// leniently, like bd's fold: an entry without an id is skipped, and a comment
// that is not a record is ignored (a review or code-review one counts in
// UnstructuredReviews).

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// The comment kinds of the register.
const (
	KindReview     = "review"
	KindCodeReview = "code-review"
	KindTriage     = "triage"
)

// Finding statuses.
const (
	FindingOpen    = "open"
	FindingFixed   = "fixed"
	FindingDropped = "dropped"
)

// Triage decisions.
const (
	DecisionFix   = "fix"
	DecisionDrop  = "drop"
	DecisionFixed = "fixed"
)

// History events of a finding: the triage decisions, and these.
const (
	EventRaised    = "raised"
	EventConfirmed = "confirmed"
	EventStillOpen = "still_open"
)

// findingIDRoundRe finds the round in an id that has two numbers (R2-1 is round
// 2); an id with one number (C3) says nothing about its round.
var findingIDRoundRe = regexp.MustCompile(`^[A-Za-z]+-?([0-9]+)-[0-9]+$`)

var lineDigitsRe = regexp.MustCompile(`^[0-9]+$`)

// FindingEvent is one line of a finding's history.
type FindingEvent struct {
	At     string `json:"at"`
	Author string `json:"author"`
	Kind   string `json:"kind"`
	Event  string `json:"event"`
	Note   string `json:"note,omitempty"`
}

// Finding is one row of the register. The JSON tags are those of
// `bd comments <id> --findings --json`.
type Finding struct {
	ID        string         `json:"id"`
	Round     int            `json:"round"`
	Severity  string         `json:"severity"`
	File      string         `json:"file,omitempty"`
	Line      int            `json:"line,omitempty"`
	Summary   string         `json:"summary"`
	Fix       string         `json:"fix,omitempty"`
	Kind      string         `json:"kind"`
	Author    string         `json:"author"`
	RaisedAt  string         `json:"raised_at"`
	Status    string         `json:"status"`
	Decision  string         `json:"decision,omitempty"`
	Reason    string         `json:"reason,omitempty"`
	DecidedBy string         `json:"decided_by,omitempty"`
	DecidedAt string         `json:"decided_at,omitempty"`
	History   []FindingEvent `json:"history"` // never nil
}

// Counts is findings by status.
type Counts struct {
	Open    int `json:"open"`
	Fixed   int `json:"fixed"`
	Dropped int `json:"dropped"`
}

// RoundCount is the Counts of one round.
type RoundCount struct {
	Round int `json:"round"`
	Counts
}

// Register is bd's findingsReport without issue_id (the API puts it under the
// issue), same field names.
type Register struct {
	Counts Counts `json:"counts"`
	// OpenBlocking counts the open findings whose severity is blocking or
	// should-fix: the commit gate.
	OpenBlocking int `json:"open_blocking"`
	// UnstructuredReviews counts the review and code-review comments that are
	// not a register record.
	UnstructuredReviews int `json:"unstructured_reviews"`
	// Orphans counts the rows made by a decision or confirmation for an id no
	// review ever raised.
	Orphans  int          `json:"orphans"`
	Rounds   []RoundCount `json:"rounds"`   // never nil
	Findings []Finding    `json:"findings"` // never nil
}

// reviewEntry is one decoded entry of a record, before it is applied.
type reviewEntry struct {
	id       string
	finding  *Finding // a findings entry: severity, file, line, summary, fix
	decision string   // a triage decision
	reason   string
	summary  string // a still_open entry given as an object
}

// reviewRecord is one decoded review, code-review or triage comment.
type reviewRecord struct {
	round     int // 0 = the record says none
	findings  []reviewEntry
	confirmed []reviewEntry
	stillOpen []reviewEntry
	decisions []reviewEntry
}

func isFindingKind(kind string) bool { return kind == KindReview || kind == KindCodeReview }

// revObject parses s as a JSON object; ok is false for prose and for any other
// JSON value.
func revObject(s string) (map[string]json.RawMessage, bool) {
	var obj map[string]json.RawMessage
	if json.Unmarshal([]byte(strings.TrimSpace(s)), &obj) != nil || obj == nil {
		return nil, false
	}
	return obj, true
}

// revField returns a present, non-null field.
func revField(obj map[string]json.RawMessage, key string) (json.RawMessage, bool) {
	raw, ok := obj[key]
	if !ok || strings.TrimSpace(string(raw)) == "null" {
		return nil, false
	}
	return raw, true
}

func revArray(raw json.RawMessage) ([]json.RawMessage, bool) {
	var arr []json.RawMessage
	if json.Unmarshal(raw, &arr) != nil || arr == nil {
		return nil, false
	}
	return arr, true
}

// revString reads a string field (no coercion), trimmed.
func revString(raw json.RawMessage) (string, bool) {
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return "", false
	}
	return strings.TrimSpace(s), true
}

func revFieldString(obj map[string]json.RawMessage, key string) string {
	raw, ok := revField(obj, key)
	if !ok {
		return ""
	}
	s, _ := revString(raw)
	return s
}

// revLine reads a line number: a whole number from 1 to 2^31-1, as a JSON
// number or as a string of digits (the same bound on both paths, like bd's
// jsonLine). 0 when it is neither.
func revLine(raw json.RawMessage) int {
	if n, ok := wholeJSONNumber(raw); ok {
		if n >= 1 && n < 1<<31 {
			return int(n)
		}
		return 0
	}
	if s, ok := revString(raw); ok && lineDigitsRe.MatchString(s) {
		if n, err := strconv.ParseInt(s, 10, 64); err == nil && n >= 1 && n < 1<<31 {
			return int(n)
		}
	}
	return 0
}

// parseReviewRecord decodes the body of a comment of kind. ok is false when the
// body is not a record of that kind.
func parseReviewRecord(kind, body string) (reviewRecord, bool) {
	var rec reviewRecord
	obj, ok := revObject(body)
	if !ok {
		return rec, false
	}
	if raw, ok := revField(obj, "round"); ok {
		if n, ok := wholeJSONNumber(raw); ok && n >= 1 && n < 1<<31 {
			rec.round = int(n)
		}
	}
	array := func(key string) ([]json.RawMessage, bool) {
		raw, ok := revField(obj, key)
		if !ok {
			return nil, false
		}
		return revArray(raw)
	}
	if kind == KindTriage {
		items, ok := array("decisions")
		if !ok {
			return rec, false
		}
		for _, raw := range items {
			o, id, ok := revEntryObject(raw)
			if !ok {
				continue
			}
			e := reviewEntry{id: id, decision: revFieldString(o, "decision"), reason: revFieldString(o, "reason")}
			if e.decision == DecisionFix || e.decision == DecisionDrop || e.decision == DecisionFixed {
				rec.decisions = append(rec.decisions, e)
			}
		}
		return rec, true
	}
	findings, hasFindings := array("findings")
	confirmed, hasConfirmed := array("confirmed")
	stillOpen, hasStillOpen := array("still_open")
	if !hasFindings && !hasConfirmed && !hasStillOpen {
		return rec, false
	}
	for _, raw := range findings {
		o, id, ok := revEntryObject(raw)
		if !ok {
			continue
		}
		f := &Finding{
			Severity: revFieldString(o, "severity"),
			File:     revFieldString(o, "file"),
			Summary:  revFieldString(o, "summary"),
			Fix:      revFieldString(o, "fix"),
		}
		if line, ok := revField(o, "line"); ok {
			f.Line = revLine(line)
		}
		rec.findings = append(rec.findings, reviewEntry{id: id, finding: f})
	}
	for _, raw := range confirmed {
		if id := revRefID(raw); id != "" {
			rec.confirmed = append(rec.confirmed, reviewEntry{id: id})
		}
	}
	for _, raw := range stillOpen {
		e := reviewEntry{id: revRefID(raw)}
		if o, ok := revObject(string(raw)); ok {
			e.summary = revFieldString(o, "summary")
		}
		if e.id != "" {
			rec.stillOpen = append(rec.stillOpen, e)
		}
	}
	return rec, true
}

// revEntryObject decodes an object entry that has an id.
func revEntryObject(raw json.RawMessage) (map[string]json.RawMessage, string, bool) {
	obj, ok := revObject(string(raw))
	if !ok {
		return nil, "", false
	}
	idRaw, present := revField(obj, "id")
	if !present {
		return nil, "", false
	}
	id, ok := revString(idRaw)
	if !ok || id == "" {
		return nil, "", false
	}
	return obj, id, true
}

// revRefID reads the id of a confirmed / still_open entry, a string or an object.
func revRefID(raw json.RawMessage) string {
	if s, ok := revString(raw); ok {
		return s
	}
	if obj, ok := revObject(string(raw)); ok {
		return revFieldString(obj, "id")
	}
	return ""
}

// idRound is the round an id names: R2-1 is round 2. 0 when it names none.
func idRound(id string) int {
	m := findingIDRoundRe.FindStringSubmatch(id)
	if m == nil {
		return 0
	}
	n, err := strconv.Atoi(m[1])
	if err != nil || n < 1 {
		return 0
	}
	return n
}

// entryRound is the round of a finding first seen in rec: the record's round,
// else the digits of the id, else 1.
func entryRound(rec reviewRecord, id string) int {
	if rec.round > 0 {
		return rec.round
	}
	if n := idRound(id); n > 0 {
		return n
	}
	return 1
}

type findingRow struct {
	Finding
	raised bool // a review record has carried the finding itself
}

// ReviewRegister is the register of issue's comments, or nil when none of them
// is a record that names a finding (a bead with only prose reviews, or none,
// has no register). The fold rules, from the review register doc:
//
//  1. Comments are read in the bead's order. Records are the JSON-object
//     bodies of kinds review and code-review (with a findings, confirmed or
//     still_open array) and triage (with a decisions array). Other comments
//     are ignored; a review or code-review comment that is not a record counts
//     in UnstructuredReviews.
//  2. A finding first seen sets round (the record's round, else the digits
//     after the id's letters, else 1), kind, author, raised_at and status
//     open. A later entry with the same id updates the severity, file, line,
//     summary and fix it carries (newest wins, an omitted field is kept) and
//     never the round.
//  3. Triage fix sets the status open and records the decision; drop sets
//     dropped; fixed sets fixed.
//  4. A later review's confirmed sets fixed; its still_open sets open (the
//     decision is kept) and adds the summary it carries to the history.
//  5. The newest event wins. A decision or confirmation for an id never raised
//     is kept as an orphan row with the status of the event and an empty
//     summary, and counts in Orphans. If the finding is raised afterwards, the
//     row takes the raise's round, kind, author and raised_at and keeps its
//     status.
//  6. Ids are compared exactly after trimming; case matters. They are unique
//     per bead, so parallel reviewers use distinct prefixes.
func ReviewRegister(issue model.Issue) *Register {
	var rows []*findingRow
	byID := map[string]*findingRow{}
	unstructured := 0

	row := func(id string, round int) *findingRow {
		if r, ok := byID[id]; ok {
			return r
		}
		r := &findingRow{Finding: Finding{ID: id, Round: round, Status: FindingOpen, History: []FindingEvent{}}}
		byID[id] = r
		rows = append(rows, r)
		return r
	}

	for _, c := range issue.Comments {
		if c == nil {
			continue
		}
		p := ParseComment(c.Text)
		if !isFindingKind(p.Kind) && p.Kind != KindTriage {
			continue
		}
		at := c.CreatedAt.UTC().Format("2006-01-02T15:04:05Z")
		rec, ok := parseReviewRecord(p.Kind, p.Body)
		if !ok {
			if isFindingKind(p.Kind) {
				unstructured++
			}
			continue
		}
		kind := p.Kind
		event := func(r *findingRow, ev, note string) {
			r.History = append(r.History, FindingEvent{At: at, Author: c.Author, Kind: kind, Event: ev, Note: note})
		}
		for _, e := range rec.findings {
			r := row(e.id, entryRound(rec, e.id))
			if !r.raised {
				r.raised = true
				r.Round = entryRound(rec, e.id)
				r.Kind, r.Author, r.RaisedAt = kind, c.Author, at
			}
			f := e.finding
			setIf(&r.Severity, f.Severity)
			setIf(&r.File, f.File)
			setIf(&r.Summary, f.Summary)
			setIf(&r.Fix, f.Fix)
			if f.Line > 0 {
				r.Line = f.Line
			}
			event(r, EventRaised, "")
		}
		for _, e := range rec.confirmed {
			r := row(e.id, entryRound(rec, e.id))
			r.Status = FindingFixed
			event(r, EventConfirmed, "")
		}
		for _, e := range rec.stillOpen {
			r := row(e.id, entryRound(rec, e.id))
			r.Status = FindingOpen
			event(r, EventStillOpen, e.summary)
		}
		for _, e := range rec.decisions {
			r := row(e.id, entryRound(rec, e.id))
			switch e.decision {
			case DecisionDrop:
				r.Status = FindingDropped
			case DecisionFixed:
				r.Status = FindingFixed
			default:
				r.Status = FindingOpen
			}
			r.Decision, r.Reason, r.DecidedBy, r.DecidedAt = e.decision, e.reason, c.Author, at
			event(r, e.decision, e.reason)
		}
	}
	if len(rows) == 0 {
		return nil
	}

	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Round < rows[j].Round })
	rep := &Register{UnstructuredReviews: unstructured, Rounds: []RoundCount{}, Findings: []Finding{}}
	for _, r := range rows {
		rep.Findings = append(rep.Findings, r.Finding)
		if !r.raised {
			rep.Orphans++
		}
		if n := len(rep.Rounds); n == 0 || rep.Rounds[n-1].Round != r.Round {
			rep.Rounds = append(rep.Rounds, RoundCount{Round: r.Round})
		}
		round := &rep.Rounds[len(rep.Rounds)-1]
		switch r.Status {
		case FindingFixed:
			rep.Counts.Fixed++
			round.Fixed++
		case FindingDropped:
			rep.Counts.Dropped++
			round.Dropped++
		default:
			rep.Counts.Open++
			round.Open++
			if r.Severity == "blocking" || r.Severity == "should-fix" {
				rep.OpenBlocking++
			}
		}
	}
	return rep
}

func setIf(dst *string, v string) {
	if v != "" {
		*dst = v
	}
}

// registerSummary is the one-line summary of a review, code-review or triage
// comment that is a register record: "review R2 · CHANGES · 3 findings",
// "triage R1 · 4 fix · 1 drop". ok is false for any other comment, which keeps
// the generic summary.
func (p ParsedComment) registerSummary() (string, bool) {
	if !isFindingKind(p.Kind) && p.Kind != KindTriage {
		return "", false
	}
	rec, ok := parseReviewRecord(p.Kind, p.Body)
	if !ok {
		return "", false
	}
	head := p.Kind
	round := rec.round
	if round == 0 {
		for _, list := range [][]reviewEntry{rec.findings, rec.confirmed, rec.stillOpen, rec.decisions} {
			if len(list) > 0 {
				round = idRound(list[0].id)
				break
			}
		}
	}
	if round > 0 {
		head += " R" + strconv.Itoa(round)
	}
	parts := []string{head}
	if p.Kind == KindTriage {
		for _, d := range []string{DecisionFix, DecisionDrop, DecisionFixed} {
			n := 0
			for _, e := range rec.decisions {
				if e.decision == d {
					n++
				}
			}
			if n > 0 {
				parts = append(parts, fmt.Sprintf("%d %s", n, d))
			}
		}
		return strings.Join(parts, " · "), true
	}
	if verdict := scalar(p.Data["verdict"]); verdict != "" {
		parts = append(parts, verdict)
	}
	if n := len(rec.findings); n > 0 {
		noun := "findings"
		if n == 1 {
			noun = "finding"
		}
		parts = append(parts, fmt.Sprintf("%d %s", n, noun))
	}
	if n := len(rec.confirmed); n > 0 {
		parts = append(parts, fmt.Sprintf("%d confirmed", n))
	}
	if n := len(rec.stillOpen); n > 0 {
		parts = append(parts, fmt.Sprintf("%d still open", n))
	}
	return strings.Join(parts, " · "), true
}
