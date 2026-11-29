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
)

// ApprovalItem is one open bead waiting for the user to approve it.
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
}

// ApprovalGroup is the pending approvals of one epic.
type ApprovalGroup struct {
	Epic      string         `json:"epic"`
	EpicTitle string         `json:"epic_title,omitempty"`
	Items     []ApprovalItem `json:"items"`
}

// Approvals is every open bead pending approval, grouped by epic.
type Approvals struct {
	Total  int             `json:"total"`
	Groups []ApprovalGroup `json:"groups"`
}

// Items returns the approval items in display order.
func (a Approvals) Items() []ApprovalItem {
	out := make([]ApprovalItem, 0, a.Total)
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
}

// ApprovalOf returns the bead's approval record, or nil when it is not in the
// approval flow.
func ApprovalOf(issue model.Issue) *ApprovalRecord {
	state := ApprovalState(issue)
	if state == "" {
		return nil
	}
	meta := issue.MetadataMap()
	return &ApprovalRecord{
		State: state,
		At:    metaTime(meta, "approval_at"),
		By:    metaString(meta, "approval_by"),
		Note:  metaString(meta, "approval_note"),
	}
}

// ApprovalCount is the number of open beads pending approval: the approval
// list's total and the nav badge. It is separate from BadgeCounts, whose
// signature the TUI footer depends on.
func ApprovalCount(issues []model.Issue) int {
	n := 0
	for i := range issues {
		if isOpen(&issues[i]) && ApprovalState(issues[i]) == ApprovalPending {
			n++
		}
	}
	return n
}

// BuildApprovals lists the open beads pending approval, grouped by epic. Within
// a group: priority ascending (P0 first), then oldest created first, then ID.
// Groups: the lowest best priority first, then the group with the oldest item;
// the no-epic group comes last. A bead with no created_at sorts after the dated
// ones.
func BuildApprovals(issues []model.Issue) Approvals {
	epics := NewEpicIndex(issues)
	groups := map[string]*ApprovalGroup{}
	var out Approvals
	for i := range issues {
		issue := &issues[i]
		if !isOpen(issue) || ApprovalState(*issue) != ApprovalPending {
			continue
		}
		item := ApprovalItem{
			ID: issue.ID, Title: issue.Title, Epic: epics.EpicOf(issue.ID),
			IssueType: string(issue.IssueType), Priority: issue.Priority,
			CreatedAt: issue.CreatedAt, CreatedBy: issue.CreatedBy,
			State: ApprovalPending, Links: Links(*issue),
		}
		g := groups[item.Epic]
		if g == nil {
			g = &ApprovalGroup{Epic: item.Epic, EpicTitle: epics.Title(item.Epic)}
			groups[item.Epic] = g
		}
		g.Items = append(g.Items, item)
		out.Total++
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
