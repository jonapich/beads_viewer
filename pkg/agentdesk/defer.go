package agentdesk

import (
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// MetaDeferReason is the metadata key bv records the reason of a deferral
// under. bd defer --reason only appends the reason to the bead's notes, where it
// cannot be told from the rest, so bv keeps a copy it can show next to the date.
const MetaDeferReason = "defer_reason"

// DeferredAt reports whether the bead is set aside by a deferral at now: its
// status is deferred (bd defer, with or without a date), or a defer_until lies in
// the future (a snooze set through bd update --defer). A snooze whose date has
// passed but whose status is still deferred counts until bd reopens it, which it
// does on its next ready-front read.
func DeferredAt(issue model.Issue, now time.Time) bool {
	return issue.Status.Normalize() == model.StatusDeferred || issue.IsDeferredAt(now)
}

// DeferReasonOf returns the reason recorded with the bead's deferral (metadata
// defer_reason), or "" when there is none.
func DeferReasonOf(issue model.Issue) string {
	return metaString(issue.MetadataMap(), MetaDeferReason)
}
