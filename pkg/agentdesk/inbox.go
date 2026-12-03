package agentdesk

import (
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// InboxItem is one bead awaiting the user.
type InboxItem struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	Label        string   `json:"label"`    // the first awaiting label that applies
	Category     string   `json:"category"` // decision, spec, design or playtest: CategoryOf(Label)
	Labels       []string `json:"awaiting_labels"`
	Priority     int      `json:"priority"`
	Status       string   `json:"status"`
	Epic         string   `json:"epic,omitempty"`
	ReadyToJudge bool     `json:"ready_to_judge"`
	// Waiting: the agent owes the user something, or the user has answered and
	// the agent has not acted yet. WaitingOn says what; Wait is the recorded
	// wait, Answer the user's answer when that is the reason.
	Waiting   bool     `json:"waiting"`
	WaitingOn string   `json:"waiting_on,omitempty"`
	Wait      *Wait    `json:"wait,omitempty"`
	Answer    *Answer  `json:"answer,omitempty"`
	Links     []Link   `json:"links,omitempty"`
	Options   []Option `json:"options,omitempty"`
	// OptionsFrom says where Options came from: "metadata" (bd's --choice) or
	// "description" (parsed from the text); absent when there are none.
	OptionsFrom string `json:"options_from,omitempty"`
	// FreeText: bd recorded the question as answered in prose (--free-text), so
	// it offers no options and the description is not parsed.
	FreeText  bool      `json:"free_text,omitempty"`
	UpdatedAt time.Time `json:"updated_at"`
	// Deferred: the user set the question aside (bd defer, or a defer_until in the
	// future). It is not work for the user, whatever its readiness says, and it
	// sorts after every other item. DeferUntil is the date when it has one,
	// DeferReason the reason the user gave.
	Deferred    bool       `json:"deferred,omitempty"`
	DeferUntil  *time.Time `json:"defer_until,omitempty"`
	DeferReason string     `json:"defer_reason,omitempty"`
}

// LinkCount is the number of links on the bead.
func (it InboxItem) LinkCount() int { return len(it.Links) }

// IsDecision reports whether the item carries needs-decision.
func (it InboxItem) IsDecision() bool { return slices.Contains(it.Labels, LabelNeedsDecision) }

// AnswerLabel is the label an answer removes: needs-decision when present,
// else the item's awaiting label.
func (it InboxItem) AnswerLabel() string {
	if it.IsDecision() {
		return LabelNeedsDecision
	}
	return it.Label
}

// InboxGroup is the awaiting beads of one epic.
type InboxGroup struct {
	Epic      string      `json:"epic"`
	EpicTitle string      `json:"epic_title,omitempty"`
	Ready     int         `json:"ready_to_judge"`
	Items     []InboxItem `json:"items"`
}

// Inbox is every bead awaiting the user, grouped by epic.
type Inbox struct {
	Total int `json:"total"`
	Ready int `json:"ready_to_judge"`
	// Waiting is the number of waiting items that are not deferred (Total
	// includes them); Deferred the number of deferred items, whatever their
	// readiness (Total includes them too). The two are disjoint.
	Waiting  int          `json:"waiting"`
	Deferred int          `json:"deferred,omitempty"`
	Groups   []InboxGroup `json:"groups"`
}

// Items returns the inbox items in display order.
func (in Inbox) Items() []InboxItem {
	out := make([]InboxItem, 0, in.Total)
	for _, g := range in.Groups {
		out = append(out, g.Items...)
	}
	return out
}

// BuildInbox is BuildInboxAt at the current time.
func BuildInbox(issues []model.Issue, labels []string) Inbox {
	return BuildInboxAt(issues, labels, time.Now())
}

// BuildInboxAt collects the open beads labelled with any of labels (nil means
// AwaitingLabels), grouped by epic. Within a group, deferred beads (see
// DeferredAt, judged at now) come last, before them the waiting ones, then the
// beads ready to judge, then by priority, then by ID. Groups are ordered by epic
// id; the no-epic group comes last.
func BuildInboxAt(issues []model.Issue, labels []string, now time.Time) Inbox {
	if len(labels) == 0 {
		labels = AwaitingLabels
	}
	epics := NewEpicIndex(issues)
	groups := map[string]*InboxGroup{}
	var inbox Inbox
	for i := range issues {
		issue := &issues[i]
		if !isOpen(issue) {
			continue
		}
		var awaiting []string
		for _, l := range labels {
			if slices.Contains(issue.Labels, l) {
				awaiting = append(awaiting, l)
			}
		}
		if len(awaiting) == 0 {
			continue
		}
		item := InboxItem{
			ID: issue.ID, Title: issue.Title, Label: awaiting[0], Labels: awaiting,
			Priority: issue.Priority, Status: string(issue.Status),
			Epic: epics.EpicOf(issue.ID), Links: Links(*issue), UpdatedAt: issue.UpdatedAt,
			Category: CategoryOf(awaiting[0]),
		}
		rd := ReadinessOf(*issue, item.Category, item.Links)
		item.ReadyToJudge, item.Waiting, item.WaitingOn = rd.Ready, rd.Waiting, rd.WaitingOn
		item.Wait, item.Answer = rd.Wait, rd.Answer
		// Design beads offer options too once there is something to judge. An
		// answered question shows the answer instead of the options.
		if rd.Answer == nil {
			item.Options, item.OptionsFrom, item.FreeText = QuestionOptions(*issue)
		}
		item.Deferred = DeferredAt(*issue, now)
		if item.Deferred {
			item.DeferUntil, item.DeferReason = issue.DeferUntil, DeferReasonOf(*issue)
		}
		g := groups[item.Epic]
		if g == nil {
			g = &InboxGroup{Epic: item.Epic, EpicTitle: epics.Title(item.Epic)}
			groups[item.Epic] = g
		}
		g.Items = append(g.Items, item)
		switch {
		case item.Deferred:
			// Set aside by the user: neither ready to judge nor waiting on the agent.
			inbox.Deferred++
		case item.Waiting:
			inbox.Waiting++
		case item.ReadyToJudge:
			g.Ready++
			inbox.Ready++
		}
		inbox.Total++
	}
	for _, g := range groups {
		sort.SliceStable(g.Items, func(i, j int) bool {
			a, b := g.Items[i], g.Items[j]
			if a.Deferred != b.Deferred {
				return !a.Deferred
			}
			if a.Waiting != b.Waiting {
				return !a.Waiting
			}
			if a.ReadyToJudge != b.ReadyToJudge {
				return a.ReadyToJudge
			}
			if a.Priority != b.Priority {
				return a.Priority < b.Priority
			}
			return a.ID < b.ID
		})
		inbox.Groups = append(inbox.Groups, *g)
	}
	// Groups by epic id, the no-epic group last: a key that does not move when a
	// group's size or readiness does (the desk keeps the order it showed).
	sort.SliceStable(inbox.Groups, func(i, j int) bool {
		a, b := inbox.Groups[i], inbox.Groups[j]
		if (a.Epic == NoEpic) != (b.Epic == NoEpic) {
			return b.Epic == NoEpic
		}
		return a.Epic < b.Epic
	})
	return inbox
}

var (
	// "Next artifact: poet direction, then an fx-coder HTML slider mock …"
	waitingLine = regexp.MustCompile(`(?im)^\s*(?:next artifact|waiting on|needs|artifact)\s*:\s*(.+)$`)
	// An artifact named in prose: "an HTML slider mock", "a capture".
	artifactWord = regexp.MustCompile(`(?i)\b(mock(?:-?up)?|capture|artifact|prototype|sketch|preview)s?\b`)
)

// WaitingOn names the artifact a needs-design bead is waiting for: its
// "Next artifact:" (or "Waiting on:") line, else the first sentence naming a
// mock, capture or artifact, else "an artifact".
func WaitingOn(description string) string {
	return capWords(waitingOn(description), maxWaitingOn)
}

// maxWaitingOn caps the waiting-on text so it fits a row.
const maxWaitingOn = 120

func waitingOn(description string) string {
	if m := waitingLine.FindStringSubmatch(description); m != nil {
		return firstSentence(m[1])
	}
	for _, line := range strings.Split(description, "\n") {
		if artifactWord.MatchString(line) {
			for _, s := range splitSentences(line) {
				if artifactWord.MatchString(s) {
					return strings.TrimSpace(s)
				}
			}
		}
	}
	return "an artifact"
}

// capWords shortens s to at most n bytes at a word boundary, adding "…".
func capWords(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := strings.LastIndexByte(s[:n], ' ')
	if cut <= 0 {
		cut = n
	}
	return strings.TrimRight(s[:cut], " ,;:") + "…"
}

func firstSentence(s string) string {
	parts := splitSentences(s)
	if len(parts) == 0 {
		return strings.TrimSpace(s)
	}
	return strings.TrimSpace(parts[0])
}

// splitSentences splits on ". " and ";" keeping file names like "a.gd" whole.
func splitSentences(s string) []string {
	var out []string
	start := 0
	for i := 0; i < len(s); i++ {
		if (s[i] == '.' && (i+1 == len(s) || s[i+1] == ' ')) || s[i] == ';' {
			if part := strings.TrimSpace(s[start:i]); part != "" {
				out = append(out, part)
			}
			start = i + 1
		}
	}
	if part := strings.TrimSpace(s[start:]); part != "" {
		out = append(out, part)
	}
	return out
}
