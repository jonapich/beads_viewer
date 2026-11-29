package agentdesk

import (
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// Metadata keys of a wait: the link kind a question bead waits on before the
// user can answer it. bd writes them together (bd update --wait-on) and drops
// them together (--clear-wait, or bd link add of the same kind). The keys are
// defined in beads/cmd/bd/agent_surface.go (metaWait, metaWaitNote,
// metaWaitAt, metaWaitBy); keep the two in step.
const (
	MetaWait     = "wait"
	MetaWaitNote = "wait_note"
	MetaWaitAt   = "wait_at"
	MetaWaitBy   = "wait_by"
)

// Wait is what a question bead is waiting for the agent to produce.
type Wait struct {
	// On is the link kind awaited: mock, capture, build, ...
	On   string     `json:"on"`
	Note string     `json:"note,omitempty"`
	At   *time.Time `json:"at,omitempty"`
	By   string     `json:"by,omitempty"`
}

// WaitOf returns the wait recorded in the bead's metadata, or nil when it has
// none (metadata wait is empty).
func WaitOf(issue model.Issue) *Wait {
	meta := issue.MetadataMap()
	on := metaString(meta, MetaWait)
	if on == "" {
		return nil
	}
	return &Wait{
		On:   on,
		Note: metaString(meta, MetaWaitNote),
		At:   metaTime(meta, MetaWaitAt),
		By:   metaString(meta, MetaWaitBy),
	}
}
