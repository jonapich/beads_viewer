package tracker

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"strconv"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/loader"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// backend is the I/O boundary of a Client: the process run and the two loader
// calls. Production uses defaultBackend; tests substitute a fake.
type backend struct {
	run        func(ctx context.Context, origin model.IssueOrigin, mutating bool, operation []string) (stdout []byte, diagnostic string, err error)
	revalidate func(sourcePath string, origin model.IssueOrigin) error
	exportBD   func(ctx context.Context, origin model.IssueOrigin) error
	// exportFresh reports whether bd's own auto-export rewrote the JSONL since the
	// given instant (see bdExportFresh). Nil means "unknown", which is false.
	exportFresh func(origin model.IssueOrigin, since time.Time) bool
}

var defaultBackend = backend{run: runTracker, revalidate: loader.RevalidateIssueOrigin, exportBD: loader.RefreshBDExport, exportFresh: bdExportFresh}

// Result is what a write reports besides its error. It is filled in even when
// the write failed.
type Result struct {
	// CreatedID is a follow-up issue captured by an op; kept when a later op fails.
	CreatedID string
	// Output is the tracker's diagnostic (ANSI-stripped stderr).
	Output string
	// RefreshErr is set when the write succeeded but refreshing the export failed.
	RefreshErr error
}

// FieldDiff holds the fields Update changes; nil leaves a field alone. Values
// go to the tracker verbatim as --<field>=<value>, exactly as the $EDITOR flow
// sends them.
type FieldDiff struct {
	Title, Status, Priority, Assignee, Type, Description *string
}

// Len is the number of fields the diff changes.
func (d FieldDiff) Len() int {
	n := 0
	for _, f := range []*string{d.Title, d.Status, d.Priority, d.Assignee, d.Type, d.Description} {
		if f != nil {
			n++
		}
	}
	return n
}

// flags renders the diff in the fixed order title, status, priority, assignee,
// type, description.
func (d FieldDiff) flags() []string {
	var flags []string
	for _, f := range []struct {
		name  string
		value *string
	}{
		{"title", d.Title}, {"status", d.Status}, {"priority", d.Priority},
		{"assignee", d.Assignee}, {"type", d.Type}, {"description", d.Description},
	} {
		if f.value != nil {
			flags = append(flags, "--"+f.name+"="+*f.value)
		}
	}
	return flags
}

// Client writes to the tracker of one issue. Methods are synchronous and apply
// no timeout of their own; the caller's context bounds them.
type Client struct {
	issue      model.Issue
	origin     model.IssueOrigin
	sourcePath string
	b          backend
	// lastOpStart is when the last tracker command of the last write began; see refreshAfterWrite.
	lastOpStart time.Time
}

// New binds a Client to issue and the tracker route in issue.Origin. sourcePath
// is the file the caller's view reads ("" when unknown); it decides whether a
// write is followed by an export refresh. It returns the OriginError when the
// issue cannot be written to.
func New(issue model.Issue, sourcePath string) (*Client, error) {
	if err := OriginError(issue.Origin); err != nil {
		return nil, err
	}
	issue = issue.Clone()
	return &Client{issue: issue, origin: *issue.Origin, sourcePath: sourcePath, b: defaultBackend}, nil
}

// Origin returns the tracker route the client writes to.
func (c *Client) Origin() model.IssueOrigin { return c.origin }

// write runs ops, then refreshes the export when the write succeeded and the
// view needs it.
func (c *Client) write(ctx context.Context, ops []op) (Result, error) {
	result, err := c.runOps(ctx, ops)
	if err == nil {
		c.refreshAfterWrite(ctx, &result)
	}
	return result, err
}

// refreshAfterWrite refreshes the export after a successful write, unless bd
// already did: bd exports after a mutating command when export.auto is on and
// its interval has passed, and a second `bd export` then costs a whole bd
// process (about 1.3 s here) for nothing. The skip needs proof, not a guess at
// bd's config (it layers files and BD_* variables, and has guards that skip an
// export silently): the state file bd writes after an export and the JSONL
// itself must both be newer than the start of the last command the write ran.
// The last command, not the first: with bd's interval throttle an earlier one
// can export and a later one not. Residual risk, accepted: another bd process
// exports during that command while ours is throttled, and the view lags until
// the next change (the same failure as a RefreshErr warning).
func (c *Client) refreshAfterWrite(ctx context.Context, result *Result) {
	if !needsRefresh(c.origin, c.sourcePath) {
		return
	}
	if c.origin.Tracker == "bd" && c.b.exportFresh != nil && !c.lastOpStart.IsZero() && c.b.exportFresh(c.origin, c.lastOpStart) {
		return
	}
	result.RefreshErr = c.RefreshExport(ctx)
}

// SetPriority runs `update --json --priority=<p>`.
func (c *Client) SetPriority(ctx context.Context, p int) (Result, error) {
	return c.write(ctx, []op{{args: []string{"update", "--json", "--priority=" + strconv.Itoa(p)}}})
}

// SetLabel adds or removes one label.
func (c *Client) SetLabel(ctx context.Context, label string, on bool) (Result, error) {
	flag := "--remove-label="
	if on {
		flag = "--add-label="
	}
	return c.write(ctx, []op{{args: []string{"update", "--json", flag + label}}})
}

// Defer sets the bead aside with `defer --json [--until=<until>] [--reason=<reason>]`.
// until is what bd accepts (+7d, tomorrow, 2026-12-06); empty is the icebox
// (deferred until someone undefers it), a date a snooze that bd reopens by
// itself. bd keeps the reason in the bead's notes, so bv records a copy in the
// defer_reason metadata (agentdesk.MetaDeferReason) as well, which it can show
// next to the date; a deferral without a reason drops the copy of an earlier one.
// A tracker without `defer` gets the equivalent `update --status=deferred
// [--defer=<until>]` (the reason then lives in the metadata only).
func (c *Client) Defer(ctx context.Context, until, reason string) (Result, error) {
	return c.write(ctx, c.deferOps(until, reason))
}

func (c *Client) deferOps(until, reason string) []op {
	args := []string{"defer", "--json"}
	legacy := []string{"update", "--json", "--status=deferred"}
	if until != "" {
		args = append(args, "--until="+until)
		legacy = append(legacy, "--defer="+until)
	}
	if reason != "" {
		args = append(args, "--reason="+reason)
	}
	ops := []op{{args: args, fallback: []op{{args: legacy}}}}
	if reason != "" {
		ops = append(ops, op{args: []string{"update", "--json", "--set-metadata=" + agentdesk.MetaDeferReason + "=" + reason}})
	} else if agentdesk.DeferReasonOf(c.issue) != "" {
		ops = append(ops, c.dropDeferReasonOp())
	}
	return ops
}

func (c *Client) dropDeferReasonOp() op {
	return op{args: []string{"update", "--json", "--unset-metadata=" + agentdesk.MetaDeferReason}}
}

// Undefer brings a deferred bead back with `undefer --json` (status open, the
// date cleared), dropping the defer_reason copy when the bead has one. A tracker
// without `undefer` gets `update --status=open --defer=`.
func (c *Client) Undefer(ctx context.Context) (Result, error) {
	ops := []op{{args: []string{"undefer", "--json"}, fallback: []op{{args: []string{"update", "--json", "--status=open", "--defer="}}}}}
	if agentdesk.DeferReasonOf(c.issue) != "" {
		ops = append(ops, c.dropDeferReasonOp())
	}
	return c.write(ctx, ops)
}

// AddComment runs `comments add -- <id> <text>`.
func (c *Client) AddComment(ctx context.Context, text string) (Result, error) {
	return c.write(ctx, []op{commentOp(text)})
}

// AnswerQuestion posts text as a comment of kind answer, then removes
// removeLabel. Agents read answers with `bd comments <id> --kind answer --last`,
// so on bd the comment is kinded (the author stays the default: these are the
// user's own words). Any other tracker gets a plain comment: br has no --kind.
func (c *Client) AnswerQuestion(ctx context.Context, text, removeLabel string) (Result, error) {
	post := commentOp(text)
	if c.origin.Tracker == "bd" {
		post = op{args: []string{"comments", "add", "--kind", agentdesk.KindAnswer}, trailing: []string{text}}
	}
	return c.write(ctx, []op{
		post,
		{args: []string{"update", "--json", "--remove-label=" + removeLabel}},
	})
}

// RequestChanges posts text as a comment of kind user and leaves every label
// alone: the question stays open, as a design review that asks for another
// round. On bd the comment is kinded (agents read it with
// `bd comments <id> --kind user --last`); any other tracker gets a plain comment.
func (c *Client) RequestChanges(ctx context.Context, text string) (Result, error) {
	return c.AddUserComment(ctx, text)
}

// AddUserComment posts text as a comment of kind user: the user's own words,
// which agents read with `bd comments <id> --kind user --last`. The author stays
// bd's default (the user's name), so there is no --author. Any tracker other than
// bd gets a plain comment: br has no --kind. The text is one argv element after
// `--`, never interpolated.
func (c *Client) AddUserComment(ctx context.Context, text string) (Result, error) {
	post := commentOp(text)
	if c.origin.Tracker == "bd" {
		post = op{args: []string{"comments", "add", "--kind", agentdesk.KindUser}, trailing: []string{text}}
	}
	return c.write(ctx, []op{post})
}

func commentOp(text string) op {
	return op{args: []string{"comments", "add"}, trailing: []string{text}}
}

// Signoff approves or disputes a closed bead awaiting sign-off.
//
// On bd it runs `bd signoff --json --approve` or `--dispute=<note>`, which does
// the whole job in one command. A tracker without `signoff` (br, or an older
// bd) gets the equivalent sequence: approve removes needs-signoff and sets
// metadata signoff=approved; dispute files a follow-up bead (discovered-from the
// closed one) with the note as its description, then comments on the closed
// bead and marks it disputed. The closed bead is never reopened.
func (c *Client) Signoff(ctx context.Context, approve bool, note string) (Result, error) {
	return c.write(ctx, c.signoffOps(approve, note))
}

func (c *Client) signoffOps(approve bool, note string) []op {
	state := agentdesk.SignoffApproved
	if !approve {
		state = agentdesk.SignoffDisputed
	}
	mark := []string{"update", "--json", "--remove-label=" + agentdesk.LabelNeedsSignoff, "--set-metadata=" + agentdesk.SignoffMetaKey + "=" + state}
	var ops []op
	if !approve {
		ops = append(ops,
			op{noTarget: true, captureID: true, args: []string{"create", "--json",
				"--title=" + agentdesk.DisputeTitle(c.issue.Title), "--description=" + note,
				"--deps=discovered-from:" + c.origin.LocalID, "--priority=" + strconv.Itoa(c.issue.Priority)}},
			op{args: []string{"comments", "add"}, trailing: []string{"Disputed: " + note + " (follow-up {new})"}},
		)
		mark = append(mark, "--set-metadata=signoff_note="+note, "--set-metadata=signoff_followup={new}")
	}
	ops = append(ops, op{args: mark})
	if c.origin.Tracker == "bd" {
		native := op{args: []string{"signoff", "--json", "--approve"}, fallback: ops}
		if !approve {
			native = op{args: []string{"signoff", "--json", "--dispute=" + note}, captureID: true, fallback: ops}
		}
		ops = []op{native}
	}
	return ops
}

// Approval approves or rejects an open bead waiting for the user's approval
// (the needs-approval gate, beads-c3r).
//
// On bd it runs `bd approval --json --approve [--note=<note>]` or
// `--reject [--note=<note>]`, which does the whole job in one command (a
// rejection closes the bead). A tracker without `approval` (br, or an older bd)
// gets the equivalent sequence: approve removes needs-approval and sets metadata
// approval=approved with approval_at/approval_by; reject closes the bead with
// reason "Rejected: <note>" (or "Rejected by the user"), then removes the label
// and sets approval=rejected, approval_at/approval_by and approval_note.
func (c *Client) Approval(ctx context.Context, approve bool, note string) (Result, error) {
	return c.write(ctx, c.approvalOps(approve, note))
}

// approvalBy is the approval_by value the fallback records: bv has no user name
// of its own, and bd's native command records its own actor.
const approvalBy = "bv"

func (c *Client) approvalOps(approve bool, note string) []op {
	state := agentdesk.ApprovalApproved
	if !approve {
		state = agentdesk.ApprovalRejected
	}
	mark := []string{"update", "--json", "--remove-label=" + agentdesk.LabelNeedsApproval,
		"--set-metadata=" + agentdesk.ApprovalMetaKey + "=" + state,
		"--set-metadata=approval_at=" + time.Now().UTC().Format(time.RFC3339),
		"--set-metadata=approval_by=" + approvalBy}
	if note != "" {
		mark = append(mark, "--set-metadata=approval_note="+note)
	}
	var ops []op
	if !approve {
		reason := "Rejected by the user"
		if note != "" {
			reason = "Rejected: " + note
		}
		ops = append(ops, op{args: []string{"close", "--json", "--reason=" + reason}})
	}
	ops = append(ops, op{args: mark})
	if c.origin.Tracker == "bd" {
		native := []string{"approval", "--json", "--approve"}
		if !approve {
			native = []string{"approval", "--json", "--reject"}
		}
		if note != "" {
			native = append(native, "--note="+note)
		}
		ops = []op{{args: native, fallback: ops}}
	}
	return ops
}

// ReviseApproval sends an open bead back to the agent with a note of what to
// change (beads-cij): the bead keeps needs-approval and gets metadata
// approval=changes_requested.
//
// On bd it runs `bd approval --json --revise --note=<note>`, which also posts the
// note as a comment of kind user. A tracker without `approval` (br, or a bd
// older than --revise's command) gets the equivalent sequence: a plain comment
// (br has no --kind), then the label and the metadata approval,
// approval_at/approval_by and approval_note. An older bd that has `approval` but
// not --revise answers "unknown flag", which does not trigger that fallback.
//
// waitOn, when not empty, is the link kind (mock, capture, build) the user waits
// on before the bead returns to their queue (beads-zun.9). On bd it appends
// `--wait-on=<kind>`: bd records the wait and puts the bead back to pending when
// bd link add lands that kind. The fallback only records the wait metadata (wait,
// wait_at, wait_by) without bd's approval_wait marker, so the bead shows as
// waiting and the agent runs `bd approval --request` by hand, as before. A bd
// without `approval --wait-on` answers "unknown flag" and does not fall back.
func (c *Client) ReviseApproval(ctx context.Context, note, waitOn string) (Result, error) {
	return c.write(ctx, c.reviseOps(note, waitOn))
}

func (c *Client) reviseOps(note, waitOn string) []op {
	now := time.Now().UTC().Format(time.RFC3339)
	mark := []string{"update", "--json", "--add-label=" + agentdesk.LabelNeedsApproval,
		"--set-metadata=" + agentdesk.ApprovalMetaKey + "=" + agentdesk.ApprovalChangesRequested,
		"--set-metadata=approval_at=" + now,
		"--set-metadata=approval_by=" + approvalBy,
		"--set-metadata=approval_note=" + note}
	if waitOn != "" {
		mark = append(mark,
			"--set-metadata="+agentdesk.MetaWait+"="+waitOn,
			"--set-metadata="+agentdesk.MetaWaitAt+"="+now,
			"--set-metadata="+agentdesk.MetaWaitBy+"="+approvalBy)
	}
	ops := []op{commentOp(note), {args: mark}}
	if c.origin.Tracker == "bd" {
		native := []string{"approval", "--json", "--revise", "--note=" + note}
		if waitOn != "" {
			native = append(native, "--wait-on="+waitOn)
		}
		ops = []op{{args: native, fallback: ops}}
	}
	return ops
}

// Update saves diff to the client's issue after an optimistic conflict check:
// it re-reads the issue through the tracker and returns ErrConflict when it no
// longer matches the issue the client was built from. This is not an atomic
// compare-and-swap.
func (c *Client) Update(ctx context.Context, diff FieldDiff) (Result, error) {
	var result Result
	if err := OriginError(&c.origin); err != nil {
		return result, err
	}
	if diff.Len() == 0 {
		return result, fmt.Errorf("no fields to update")
	}
	if err := c.b.revalidate(originSource(c.origin, c.sourcePath), c.origin); err != nil {
		return result, err
	}
	data, diagnostic, err := c.b.run(ctx, c.origin, false, []string{"show", "--json", "--", c.origin.LocalID})
	if err != nil {
		result.Output = diagnostic
		return result, fmt.Errorf("verify current tracker issue: %w", err)
	}
	current, err := readLiveIssue(data, c.origin.LocalID)
	if err != nil {
		return result, err
	}
	if !Unchanged(c.issue, current) {
		return result, ErrConflict
	}
	args := append([]string{"update", "--json"}, diff.flags()...)
	args = append(args, "--", c.origin.LocalID)
	c.lastOpStart = time.Now()
	_, result.Output, err = c.b.run(ctx, c.origin, true, args)
	if err != nil {
		return result, err
	}
	c.refreshAfterWrite(ctx, &result)
	return result, nil
}

// EditableFields lists the fields the $EDITOR flow and Update can change, as
// the strings Update sends.
func EditableFields(issue model.Issue) map[string]string {
	return map[string]string{
		"title": issue.Title, "status": string(issue.Status), "priority": strconv.Itoa(issue.Priority),
		"assignee": issue.Assignee, "type": string(issue.IssueType), "description": issue.Description,
	}
}

// Unchanged reports whether current still has the editable fields and the
// update time of original.
func Unchanged(original, current model.Issue) bool {
	return maps.Equal(EditableFields(original), EditableFields(current)) && original.UpdatedAt.Equal(current.UpdatedAt)
}

// readLiveIssue decodes `show --json` output (one issue, or a one-element
// array) and checks it is the issue localID.
func readLiveIssue(data []byte, localID string) (model.Issue, error) {
	data = bytes.TrimSpace(data)
	var issue model.Issue
	if len(data) == 0 {
		return issue, fmt.Errorf("tracker returned no issue")
	}
	if data[0] == '[' {
		var issues []model.Issue
		if err := json.Unmarshal(data, &issues); err != nil {
			return issue, fmt.Errorf("decode tracker issue: %w", err)
		}
		if len(issues) != 1 {
			return issue, fmt.Errorf("tracker returned %d issues, expected one", len(issues))
		}
		issue = issues[0]
	} else if err := json.Unmarshal(data, &issue); err != nil {
		return issue, fmt.Errorf("decode tracker issue: %w", err)
	}
	if issue.ID != localID {
		return issue, fmt.Errorf("tracker returned a different issue")
	}
	return issue, nil
}
