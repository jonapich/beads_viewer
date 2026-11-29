package agentdesk

import (
	"strings"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// Answer is the user's latest answer on a question bead that still carries its
// awaiting label: the agent has not acted on it yet.
type Answer struct {
	Text string    `json:"text"`
	By   string    `json:"by,omitempty"`
	At   time.Time `json:"at"`
}

// Readiness says whether the user can act on a question bead now. BuildInbox
// and the issue page's decision card both take it from ReadinessOf, so the
// desk and the page always agree.
type Readiness struct {
	// Ready: there is something to answer against (a link to judge, a build to
	// play) or nothing is needed first.
	Ready bool
	// Waiting: the agent still owes the user something, or the user already
	// answered. A waiting question is not counted as work for the user.
	Waiting bool
	// WaitingOn says what is owed; set exactly when Waiting.
	WaitingOn string
	// Wait is the recorded wait (metadata wait), when one is set.
	Wait *Wait
	// Answer is set when the question counts as answered and waits on the agent.
	Answer *Answer
}

// answeredWaitingOn is the WaitingOn text of an answered question.
const answeredWaitingOn = "the agent to act on your answer"

// ReadinessOf decides the readiness of an open question bead of the given
// category (CategoryOf of its awaiting label) with the links Links(issue)
// returned. The rules, in order:
//
//  1. Answered (spec, design and playtest only): the newest kind=answer
//     comment is newer than the bead's wait (wait_at) and than every link, so
//     the user has spoken and the agent has not yet attached anything new or
//     asked for anything new. Waiting, with the answer in Answer.
//  2. A wait is set: Waiting on wait_note, else "a <kind>". It wins even when a
//     link of that kind is already attached (the agent asked for a new one).
//  3. Design: Ready when any link is Judgeable, else Waiting with the
//     WaitingOn(description) guess (beads from before waits existed).
//  4. Playtest and spec: Ready.
//  5. Decision (and any other label): Ready when any link is Judgeable, as
//     information only. Never Waiting.
func ReadinessOf(issue model.Issue, category string, links []Link) Readiness {
	wait := WaitOf(issue)
	r := Readiness{Wait: wait}

	// A decision is never waiting: the desk's answer removes its label in the
	// same action, so a needs-decision bead that still has an answer comment
	// has most likely been asked again.
	if category == CategorySpec || category == CategoryDesign || category == CategoryPlaytest {
		if ans := latestAnswer(issue); ans != nil && answerStands(ans, wait, links) {
			r.Waiting = true
			r.WaitingOn = answeredWaitingOn
			r.Answer = ans
			return r
		}
	}
	if wait != nil {
		r.Waiting = true
		r.WaitingOn = wait.Note
		if r.WaitingOn == "" {
			r.WaitingOn = "a " + wait.On
		}
		return r
	}
	judgeable := false
	for _, l := range links {
		if l.Judgeable() {
			judgeable = true
			break
		}
	}
	switch category {
	case CategoryDesign:
		if judgeable {
			r.Ready = true
		} else {
			r.Waiting = true
			r.WaitingOn = WaitingOn(issue.Description)
		}
	case CategoryPlaytest, CategorySpec:
		r.Ready = true
	default:
		r.Ready = judgeable
	}
	return r
}

// answerStands reports whether the answer is newer than the wait and every link.
// A wait without a time never lets an answer stand, so it falls through to the
// wait rule.
func answerStands(ans *Answer, wait *Wait, links []Link) bool {
	if wait != nil && (wait.At == nil || !wait.At.Before(ans.At)) {
		return false
	}
	for _, l := range links {
		if l.At != nil && l.At.After(ans.At) {
			return false
		}
	}
	return true
}

// latestAnswer returns the newest kind=answer comment of the bead, or nil. The
// kind is the comment's "bd-kind: answer" header; an agent that wrote the answer
// with the kind in the text (so bd stored no kind) is recognised by the same
// literal first line, tolerating leading blank space and CRLF.
func latestAnswer(issue model.Issue) *Answer {
	var best *Answer
	for _, c := range issue.Comments {
		if c == nil {
			continue
		}
		p := ParseComment(c.Text)
		if p.Kind == "" {
			p = ParseComment(strings.TrimLeft(c.Text, " \t\r\n"))
		}
		if !strings.EqualFold(p.Kind, KindAnswer) {
			continue
		}
		if best != nil && c.CreatedAt.Before(best.At) {
			continue
		}
		best = &Answer{Text: strings.TrimSpace(p.Body), By: c.Author, At: c.CreatedAt}
	}
	return best
}
