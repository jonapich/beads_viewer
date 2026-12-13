package agentdesk

import (
	"slices"
	"sort"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// Approval conventions (bd's approval gate, beads-c3r.2): an open bead the user
// has not yet cleared carries LabelNeedsApproval, which bd ready excludes;
// metadata approval holds the state once decided (approval_at, approval_by and
// approval_note record who and why).
const (
	LabelNeedsApproval = model.LabelNeedsApproval
	ApprovalMetaKey    = "approval"

	ApprovalPending  = "pending"
	ApprovalApproved = "approved"
	ApprovalRejected = "rejected"
	// ApprovalChangesRequested: the user sent the bead back to the agent with a
	// note (bd approval --revise, beads-cij). It keeps LabelNeedsApproval, and the
	// agent puts it back to pending once it has revised it.
	ApprovalChangesRequested = "changes_requested"
)

// ApprovalHeld reports whether the state keeps the bead behind the approval
// gate: pending, or sent back for changes.
func ApprovalHeld(state string) bool {
	return state == ApprovalPending || state == ApprovalChangesRequested
}

// ApprovalItem is one open bead waiting for the user to approve it, or one the
// user sent back to the agent (State changes_requested; ChangesNote and
// ChangesAt carry the note and when).
type ApprovalItem struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Epic      string    `json:"epic,omitempty"`
	IssueType string    `json:"issue_type"`
	Priority  int       `json:"priority"`
	CreatedAt time.Time `json:"created_at"`
	CreatedBy string    `json:"created_by,omitempty"`
	State     string    `json:"state"`
	Links     []Link    `json:"links,omitempty"`
	// Deferred: the user set the bead aside (see DeferredAt). It sorts after the
	// other items of its group and is not counted as awaiting approval.
	// DeferUntil is the date when it has one, DeferReason the reason given.
	Deferred    bool       `json:"deferred,omitempty"`
	DeferUntil  *time.Time `json:"defer_until,omitempty"`
	DeferReason string     `json:"defer_reason,omitempty"`
	// ChangesNote and ChangesAt: what the user asked to change, and when (State
	// changes_requested only; metadata approval_note and approval_at).
	ChangesNote string     `json:"changes_note,omitempty"`
	ChangesAt   *time.Time `json:"changes_at,omitempty"`
	// Wait: what a bead sent back for changes waits on before it returns to the
	// user's queue (State changes_requested only; bd approval --revise --wait-on,
	// beads-zun.9). When bd link add lands that kind it puts the bead back to
	// pending. A wait the agent set itself with bd update --wait-on shows here too.
	Wait *Wait `json:"wait,omitempty"`
}

// ApprovalGroup is the pending approvals of one epic.
type ApprovalGroup struct {
	Epic      string         `json:"epic"`
	EpicTitle string         `json:"epic_title,omitempty"`
	Items     []ApprovalItem `json:"items"`
}

// Approvals is every open bead pending approval, grouped by epic, plus the open
// beads the user sent back for changes.
type Approvals struct {
	// Total counts the pending items, the deferred ones included; Deferred is how
	// many of them are deferred (left out of the JSON when 0). ChangesRequested
	// counts the items sent back for changes, which are listed but counted in
	// neither Total nor Deferred (left out of the JSON when 0).
	Total            int             `json:"total"`
	Deferred         int             `json:"deferred,omitempty"`
	ChangesRequested int             `json:"changes_requested,omitempty"`
	Groups           []ApprovalGroup `json:"groups"`
}

// Items returns the approval items in display order.
func (a Approvals) Items() []ApprovalItem {
	out := make([]ApprovalItem, 0, a.Total+a.ChangesRequested)
	for _, g := range a.Groups {
		out = append(out, g.Items...)
	}
	return out
}

// ApprovalState returns the bead's approval state: metadata approval when set,
// else pending for a bead labelled needs-approval, else "".
func ApprovalState(issue model.Issue) string {
	if s := metaString(issue.MetadataMap(), ApprovalMetaKey); s != "" {
		return s
	}
	if slices.Contains(issue.Labels, LabelNeedsApproval) {
		return ApprovalPending
	}
	return ""
}

// ApprovalRecord is a bead's approval state and, once decided, who decided it,
// when and why (metadata approval_by, approval_at and approval_note).
type ApprovalRecord struct {
	State string     `json:"state"`
	At    *time.Time `json:"at,omitempty"`
	By    string     `json:"by,omitempty"`
	Note  string     `json:"note,omitempty"`
	// Wait is set for a bead sent back for changes that waits on an artifact (see
	// ApprovalItem.Wait).
	Wait *Wait `json:"wait,omitempty"`
}

// ApprovalOf returns the bead's approval record, or nil when it is not in the
// approval flow.
func ApprovalOf(issue model.Issue) *ApprovalRecord {
	state := ApprovalState(issue)
	if state == "" {
		return nil
	}
	meta := issue.MetadataMap()
	rec := &ApprovalRecord{
		State: state,
		At:    metaTime(meta, "approval_at"),
		By:    metaString(meta, "approval_by"),
		Note:  metaString(meta, "approval_note"),
	}
	if state == ApprovalChangesRequested {
		rec.Wait = WaitOf(issue)
	}
	return rec
}

// ApprovalCount is ApprovalCountAt at the current time.
func ApprovalCount(issues []model.Issue) int {
	return ApprovalCountAt(issues, time.Now())
}

// ApprovalCountAt is the number of open beads pending approval that are not
// deferred at now: the approval tab's count and the nav badge, which equal the
// approval list's total less its deferred. It is separate from BadgeCounts,
// whose signature the TUI footer depends on.
func ApprovalCountAt(issues []model.Issue, now time.Time) int {
	n := 0
	for i := range issues {
		if isOpen(&issues[i]) && ApprovalState(issues[i]) == ApprovalPending && !DeferredAt(issues[i], now) {
			n++
		}
	}
	return n
}

// BuildApprovals is BuildApprovalsAt at the current time.
func BuildApprovals(issues []model.Issue) Approvals {
	return BuildApprovalsAt(issues, time.Now())
}

// BuildApprovalsAt lists the open beads pending approval, and those sent back
// for changes, grouped by epic. Within a group: deferred beads (DeferredAt now)
// last, then pending before changes_requested, otherwise priority ascending (P0
// first), then oldest created first, then ID. Groups: the lowest
// best priority first, then the group with the oldest item; the no-epic group
// comes last. A bead with no created_at sorts after the dated ones.
func BuildApprovalsAt(issues []model.Issue, now time.Time) Approvals {
	epics := NewEpicIndex(issues)
	groups := map[string]*ApprovalGroup{}
	var out Approvals
	for i := range issues {
		issue := &issues[i]
		state := ApprovalState(*issue)
		if !isOpen(issue) || !ApprovalHeld(state) {
			continue
		}
		item := ApprovalItem{
			ID: issue.ID, Title: issue.Title, Epic: epics.EpicOf(issue.ID),
			IssueType: string(issue.IssueType), Priority: issue.Priority,
			CreatedAt: issue.CreatedAt, CreatedBy: issue.CreatedBy,
			State: state, Links: Links(*issue),
		}
		back := state == ApprovalChangesRequested
		if back {
			meta := issue.MetadataMap()
			item.ChangesNote, item.ChangesAt = metaString(meta, "approval_note"), metaTime(meta, "approval_at")
			item.Wait = WaitOf(*issue)
		}
		if item.Deferred = DeferredAt(*issue, now); item.Deferred {
			item.DeferUntil, item.DeferReason = issue.DeferUntil, DeferReasonOf(*issue)
			if !back {
				out.Deferred++
			}
		}
		g := groups[item.Epic]
		if g == nil {
			g = &ApprovalGroup{Epic: item.Epic, EpicTitle: epics.Title(item.Epic)}
			groups[item.Epic] = g
		}
		g.Items = append(g.Items, item)
		if back {
			out.ChangesRequested++
		} else {
			out.Total++
		}
	}
	// older reports whether a is created before b, undated beads last.
	older := func(a, b time.Time) bool {
		if a.IsZero() || b.IsZero() {
			return !a.IsZero()
		}
		return a.Before(b)
	}
	oldest := make(map[string]time.Time, len(groups))
	for _, g := range groups {
		sort.SliceStable(g.Items, func(i, j int) bool {
			a, b := g.Items[i], g.Items[j]
			if a.Deferred != b.Deferred {
				return !a.Deferred
			}
			if back := a.State == ApprovalChangesRequested; back != (b.State == ApprovalChangesRequested) {
				return !back
			}
			if a.Priority != b.Priority {
				return a.Priority < b.Priority
			}
			if !a.CreatedAt.Equal(b.CreatedAt) {
				return older(a.CreatedAt, b.CreatedAt)
			}
			return a.ID < b.ID
		})
		var first time.Time
		for _, it := range g.Items {
			if older(it.CreatedAt, first) || first.IsZero() {
				first = it.CreatedAt
			}
		}
		oldest[g.Epic] = first
		out.Groups = append(out.Groups, *g)
	}
	sort.SliceStable(out.Groups, func(i, j int) bool {
		a, b := out.Groups[i], out.Groups[j]
		if (a.Epic == NoEpic) != (b.Epic == NoEpic) {
			return b.Epic == NoEpic
		}
		if a.Items[0].Priority != b.Items[0].Priority {
			return a.Items[0].Priority < b.Items[0].Priority
		}
		if oa, ob := oldest[a.Epic], oldest[b.Epic]; !oa.Equal(ob) {
			return older(oa, ob)
		}
		return a.Epic < b.Epic
	})
	return out
}
