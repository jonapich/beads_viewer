package agentdesk

import (
	"slices"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// QuestionCounts splits the open beads awaiting the user by tab: the questions
// the user can act on now, per category, and Waiting for the rest (the agent
// owes something first, or the user's answer is not acted on yet).
// Decision + Spec + Design + Playtest + Waiting equals BadgeCounts' awaiting,
// and Waiting equals BuildInbox's Waiting.
type QuestionCounts struct {
	Decision int `json:"decision"`
	Spec     int `json:"spec"`
	Design   int `json:"design"`
	Playtest int `json:"playtest"`
	Waiting  int `json:"waiting"`
}

// QuestionCountsOf counts the open awaiting beads with the rules of BuildInbox
// (default labels): the category is that of the first awaiting label, and
// waiting comes from ReadinessOf. (A Go package cannot have a function and a
// type both called QuestionCounts.)
func QuestionCountsOf(issues []model.Issue) QuestionCounts {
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
