package agentdesk

import (
	"slices"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// QuestionCounts splits the open beads awaiting the user by tab: the questions
// the user can act on now, per category, Deferred for the ones the user set
// aside (DeferredAt), and Waiting for the rest (the agent owes something first,
// or the user's answer is not acted on yet). A deferred question is counted as
// deferred only, whatever its readiness.
// Decision + Spec + Design + Playtest + Waiting + Deferred equals BadgeCounts'
// awaiting, and Waiting and Deferred equal BuildInbox's.
type QuestionCounts struct {
	Decision int `json:"decision"`
	Spec     int `json:"spec"`
	Design   int `json:"design"`
	Playtest int `json:"playtest"`
	Waiting  int `json:"waiting"`
	// Deferred is left out of the JSON when 0.
	Deferred int `json:"deferred,omitempty"`
}

// QuestionCountsOf is QuestionCountsAt at the current time.
func QuestionCountsOf(issues []model.Issue) QuestionCounts {
	return QuestionCountsAt(issues, time.Now())
}

// QuestionCountsAt counts the open awaiting beads with the rules of BuildInboxAt
// (default labels): the category is that of the first awaiting label, deferred
// is DeferredAt now, and waiting comes from ReadinessOf.
func QuestionCountsAt(issues []model.Issue, now time.Time) QuestionCounts {
	var qc QuestionCounts
	for i := range issues {
		issue := &issues[i]
		if !isOpen(issue) {
			continue
		}
		label := ""
		for _, l := range AwaitingLabels {
			if slices.Contains(issue.Labels, l) {
				label = l
				break
			}
		}
		if label == "" {
			continue
		}
		if DeferredAt(*issue, now) {
			qc.Deferred++
			continue
		}
		category := CategoryOf(label)
		if ReadinessOf(*issue, category, Links(*issue)).Waiting {
			qc.Waiting++
			continue
		}
		switch category {
		case CategoryDecision:
			qc.Decision++
		case CategorySpec:
			qc.Spec++
		case CategoryDesign:
			qc.Design++
		case CategoryPlaytest:
			qc.Playtest++
		}
	}
	return qc
}

// BadgeCounts returns the number of open beads awaiting the user (carrying any
// AwaitingLabels label, the inbox's total) and of closed beads pending sign-off
// (the sign-off list's total). The TUI footer and GET /api/v1/meta share it, so
// the two badges always agree with BuildInbox and BuildSignoffs.
func BadgeCounts(issues []model.Issue) (awaiting, signoffs int) {
	for i := range issues {
		issue := issues[i]
		if !isOpen(&issue) {
			if SignoffState(issue) == SignoffPending {
				signoffs++
			}
			continue
		}
		for _, l := range AwaitingLabels {
			if slices.Contains(issue.Labels, l) {
				awaiting++
				break
			}
		}
	}
	return awaiting, signoffs
}
