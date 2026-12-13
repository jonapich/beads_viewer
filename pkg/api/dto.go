package api

import (
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/analysis"
	"github.com/Dicklesworthstone/beads_viewer/pkg/landing"
)

// GUI-specific response types (ADR 0001 section 3). Rules, mirrored by
// web/src/lib/api/types.ts:
//   - arrays are never null: initialise them to empty;
//   - omitempty fields are optional in TypeScript;
//   - names reuse the model and analysis JSON names where a field already exists.

// MetaResponse is GET /api/v1/meta: what was loaded and how far analysis is.
type MetaResponse struct {
	Version string `json:"version"`
	// DataHash identifies the source data. It does NOT change when Phase 2
	// completes; the ETag does (see Store).
	DataHash string `json:"data_hash"`
	// Phase2Ready is true once the store has swapped in the CompletePhase2
	// result. On the huge tier Snapshot.Phase2Ready is already true at phase 1,
	// so this is deliberately a store flag.
	Phase2Ready bool `json:"phase2_ready"`
	// Phase2Skipped is true on the huge tier, where graph metrics are not
	// computed (only triage is added at Phase 2).
	Phase2Skipped bool   `json:"phase2_skipped"`
	Phase2Error   string `json:"phase2_error,omitempty"`

	Tier                string `json:"tier"`
	IssueCount          int    `json:"issue_count"`
	ViewCount           int    `json:"view_count"`
	SourceIssueCount    int    `json:"source_issue_count"`
	LoadedOpenOnly      bool   `json:"loaded_open_only"`
	TruncatedCount      int    `json:"truncated_count"`
	LargeDatasetWarning string `json:"large_dataset_warning,omitempty"`
	LoadWarningCount    int    `json:"load_warning_count"`
	AuthorityComplete   bool   `json:"authority_complete"`

	ReferenceTime time.Time  `json:"reference_time"`
	Source        MetaSource `json:"source"`
	Recipe        string     `json:"recipe,omitempty"`
	Counts        MetaCounts `json:"counts"`
	Capabilities  MetaCaps   `json:"capabilities"`

	// Generation is the store generation: 1 at startup, plus one per published
	// reload. A phase 2 swap does not change it.
	Generation uint64 `json:"generation"`
	// LoadedAt is when the served snapshot was built.
	LoadedAt time.Time `json:"loaded_at"`
	// ReloadError is set while the last reload failed; the data above is then
	// the last good load.
	ReloadError   string     `json:"reload_error,omitempty"`
	ReloadErrorAt *time.Time `json:"reload_error_at,omitempty"`
}

// SnapshotEvent is the data of a GET /api/v1/events "snapshot" message. It is a
// signal: the client refetches what it shows.
type SnapshotEvent struct {
	Generation uint64 `json:"generation"`
	Hash       string `json:"hash"`
	// Phase is "phase1", "phase2" or "phase2_error".
	Phase string `json:"phase"`
	// ReloadError is set while the last reload failed.
	ReloadError string `json:"reload_error,omitempty"`
}

// MetaSource says where the data came from.
type MetaSource struct {
	Path string `json:"path"`
	// Kind is "jsonl" or "sqlite".
	Kind string `json:"kind"`
	// Tracker is "bd", "br", or "" when unknown.
	Tracker    string `json:"tracker"`
	ProjectDir string `json:"project_dir"`
}

// MetaCounts are the snapshot's status counts (the TUI header numbers).
type MetaCounts struct {
	Open    int `json:"open"`
	Ready   int `json:"ready"`
	Blocked int `json:"blocked"`
	Closed  int `json:"closed"`
	// Awaiting is the open beads awaiting the user (any agentdesk.AwaitingLabels
	// label, waiting ones included): GET /api/v1/inbox's total. SignoffPending is the closed
	// beads pending sign-off: GET /api/v1/signoff's total. Both come from
	// agentdesk.BadgeCounts, like the TUI footer, and drive the nav badge.
	Awaiting       int `json:"awaiting"`
	SignoffPending int `json:"signoff_pending"`
	// ApprovalPending is the open beads waiting for the user's approval (the
	// needs-approval gate) that are not deferred: GET /api/v1/approval's total
	// less its deferred, from agentdesk.ApprovalCountAt.
	ApprovalPending int `json:"approval_pending"`
	// Questions splits Awaiting by tab: the questions the user can act on now
	// (decision, spec, design, playtest), the waiting ones and the deferred ones
	// (left out when 0). Their sum equals Awaiting; agentdesk.QuestionCountsAt.
	Questions agentdesk.QuestionCounts `json:"questions"`
}

// MetaCaps tells the client what the server can do.
type MetaCaps struct {
	// Writes is true when the write endpoints (POST/PUT/DELETE under
	// /api/v1/issues/{id}/) can reach the tracker: the first issue's origin is a
	// complete, writable tracker route. IssueDetail.read_only_reason says why one
	// issue is not.
	Writes bool `json:"writes"`
	// Events is true while the server watches the tracker and serves
	// GET /api/v1/events.
	Events bool `json:"events"`
	// Files is true when GET /api/v1/file serves local files (at least one allowed
	// root). With false the UI shows file paths in bead text as plain text.
	Files bool `json:"files"`
	// Reveal is true when POST /api/v1/file/reveal can show a file in the file manager: files
	// are served, the platform supports it (Windows) and the tracker takes writes.
	Reveal bool `json:"reveal"`
}

// IssuesResponse is GET /api/v1/issues?view=tree|flat: every issue of the
// current view as a flat list, plus (view=tree) the tree adjacency. Filtering
// is client-side over this one payload.
type IssuesResponse struct {
	Phase2Ready bool       `json:"phase2_ready"`
	Total       int        `json:"total"`
	Items       []ListItem `json:"items"`
	Tree        *ListTree  `json:"tree,omitempty"`
}

// ListItem is one row of the issue list. Items are in snapshot order.
type ListItem struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Status    string     `json:"status"`
	Priority  int        `json:"priority"`
	IssueType string     `json:"issue_type"`
	Assignee  string     `json:"assignee,omitempty"`
	Labels    []string   `json:"labels"`
	CreatedAt time.Time  `json:"created_at"`
	UpdatedAt time.Time  `json:"updated_at"`
	ClosedAt  *time.Time `json:"closed_at,omitempty"`
	// DeferUntil is when a deferred issue becomes actionable. While it is in the
	// future the issue is open, unblocked and not ready; show it as deferred.
	DeferUntil *time.Time `json:"defer_until,omitempty"`

	// ParentID is the first parent-child dependency whose target is in the list.
	ParentID string `json:"parent_id,omitempty"`
	// ChildCount is the number of list items whose ParentID is this id
	// (parent-child only, for progress or labels). It is NOT the tree's child
	// count: an open blocked child sits under its blockers instead. The
	// expander caret uses ListTree.Children.
	ChildCount int `json:"child_count"`
	// BlockedBy are the active (unsatisfied) blocker ids: deduplicated, in
	// dependency order. Blockers outside the list are included.
	BlockedBy []string `json:"blocked_by"`
	// DependentCount is the number of open issues with a blocking dependency on
	// this one.
	DependentCount int  `json:"dependent_count"`
	Ready          bool `json:"ready"`
	// Blocked is true for an open issue with status blocked or an active blocker.
	Blocked bool `json:"blocked"`
	// TriageScore is absent until triage is computed (large tier before phase 2).
	TriageScore *float64 `json:"triage_score,omitempty"`
	QuickWin    bool     `json:"quick_win,omitempty"`
	IsBlocker   bool     `json:"is_blocker,omitempty"`
	// Signoff is "pending", "approved", "disputed", "handed_off" or "waived" for
	// beads in the sign-off flow. The client's "Active" state is: not closed
	// (beads-4qw); pending sign-offs are worked from the Desk. handed_off waits on
	// the follow-up named by SignoffResolvedBy.
	Signoff string `json:"signoff,omitempty"`
	// SignoffResolvedBy is the follow-up bead a handed_off sign-off waits on.
	SignoffResolvedBy string `json:"signoff_resolved_by,omitempty"`
	// WaitOn is the link kind (mock, capture, build, ...) an open question bead
	// waits on the agent for (metadata wait); empty when it waits on nothing.
	WaitOn string `json:"wait_on,omitempty"`
}

// ListTree is the list's tree as adjacency, so the payload stays O(items+edges).
// An OPEN blocked issue is listed as a child of EACH of its in-list active
// blockers (kind "block"), not under its parent (a closed issue is not blocked
// and stays under its parent); a handed-off source is listed once, under the
// follow-up named by its SignoffResolvedBy (kind "resolves") when that
// follow-up is in the list. The client renders the same id under
// several parents, lazily, and stops at an id already on the current path.
type ListTree struct {
	Roots    []string              `json:"roots"`
	Children map[string][]TreeEdge `json:"children"`
}

// TreeEdge is one child of a tree node. Kind is "child" (parent-child),
// "block" (the node blocks the child) or "resolves" (the node is the follow-up
// that resolves the child's disputed sign-off).
type TreeEdge struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
}

// SearchResponse is GET /api/v1/search?q=. Hits are every match in rank order.
type SearchResponse struct {
	Query string      `json:"query"`
	Total int         `json:"total"`
	Hits  []SearchHit `json:"hits"`
}

// SearchHit is one match: the issue id and its fuzzy score (higher is better).
type SearchHit struct {
	ID    string `json:"id"`
	Score int    `json:"score"`
}

// IssueRef points at another issue with just enough to render a row: id, title,
// status glyph and priority. Missing is true (and the rest absent) when the id
// is not loaded: a dangling dependency, or an issue outside the loaded set.
type IssueRef struct {
	ID        string `json:"id"`
	Title     string `json:"title,omitempty"`
	Status    string `json:"status,omitempty"`
	Priority  *int   `json:"priority,omitempty"` // a pointer: P0 must not be dropped
	IssueType string `json:"issue_type,omitempty"`
	Missing   bool   `json:"missing,omitempty"`
}

// DepRef is an IssueRef in a blocking relation. For blocked_by, Active is true
// while the blocker still blocks (it is not closed); for blocks, true while the
// dependent is still blocked by this issue.
type DepRef struct {
	IssueRef
	Active bool `json:"active"`
}

// RelatedRef is a non-blocking, non-parent link (related, discovered-from, ...).
// Direction "out" means this issue declared it, "in" that the other issue did.
type RelatedRef struct {
	IssueRef
	Type      string `json:"type"`
	Direction string `json:"direction"`
}

// BundleMember is one bead of a bundle: its row, its own stage (metadata stage)
// and whether it is the bundle's primary. A primary that is not loaded is a
// missing reference.
type BundleMember struct {
	IssueRef
	Stage   string `json:"stage,omitempty"`
	Primary bool   `json:"primary,omitempty"`
}

// BundleDTO: beads worked as one unit (metadata bundle=<primary id>); their
// shared hand-offs live on the primary. Absent when the issue has no bundle or
// is alone in it.
type BundleDTO struct {
	PrimaryID string         `json:"primary_id"`
	Members   []BundleMember `json:"members"` // primary first, then by id; includes this issue
}

// BlockerCountsDTO counts the distinct blocking dependencies of an issue.
type BlockerCountsDTO struct {
	Active   int `json:"active"`
	Resolved int `json:"resolved"`
}

// DetailTriage is the issue's triage data; absent when triage was not computed.
type DetailTriage struct {
	Score       float64                 `json:"score"`
	Reasons     *analysis.TriageReasons `json:"reasons,omitempty"`
	QuickWin    bool                    `json:"quick_win"`
	IsBlocker   bool                    `json:"is_blocker"`
	UnblocksIDs []string                `json:"unblocks_ids"`
}

// DetailGraph is the issue's graph metrics; present only once Phase 2 is done
// (and never on the huge tier, which skips them).
type DetailGraph struct {
	PageRank    float64 `json:"pagerank"`
	Betweenness float64 `json:"betweenness"`
	Eigenvector float64 `json:"eigenvector"`
	Hub         float64 `json:"hub"`
	Authority   float64 `json:"authority"`
	// CriticalPathScore is the analysis critical-path score: higher means more
	// work is chained behind this issue.
	CriticalPathScore float64 `json:"critical_path_score"`
}

// DecisionInfo is the data behind the "Needs your decision" card of an open bead
// carrying an awaiting label (the agent-desk inbox rules: agentdesk.ReadinessOf
// gives both the same readiness).
type DecisionInfo struct {
	// Label is the awaiting label an answer removes: the first of
	// agentdesk.AwaitingLabels the bead carries.
	Label string `json:"label"`
	// Category is decision, spec, design or playtest: agentdesk.CategoryOf(Label).
	Category string `json:"category"`
	// ReadyToJudge is true when the user can act on the question now.
	ReadyToJudge bool `json:"ready_to_judge"`
	// Waiting is true when the agent owes the user something first, or the
	// user's answer is not acted on yet; WaitingOn says what.
	Waiting   bool   `json:"waiting"`
	WaitingOn string `json:"waiting_on,omitempty"`
	// Wait is the recorded wait (metadata wait), when one is set.
	Wait *agentdesk.Wait `json:"wait,omitempty"`
	// Answer is the user's answer when that is why the question is waiting.
	Answer *agentdesk.Answer `json:"answer,omitempty"`
	// Question is the description's "Question: ...?" sentence; absent when it
	// has none (the client falls back to the title).
	Question string `json:"question,omitempty"`
	// Options come from the bead's metadata choices (bd --choice), else are
	// parsed from the description; empty when it offers none, in which case an
	// answer needs free text.
	Options []agentdesk.Option `json:"options"`
	// OptionsFrom is "metadata" or "description" when Options is not empty.
	OptionsFrom string `json:"options_from,omitempty"`
	// FreeText: bd recorded the question as answered in prose (--free-text);
	// the card shows only the answer box and the description is not parsed.
	FreeText bool `json:"free_text,omitempty"`
}

// CommentDTO is one comment, with its bd kind header split off. Text is the
// body after the header. Collapsible comments (kinded, or with a JSON object
// body) render as a one-line Summary that expands; the client keeps signoff,
// user, answer and plain comments expanded. Data is the JSON object body, if any.
type CommentDTO struct {
	ID          string         `json:"id"`
	Author      string         `json:"author"`
	CreatedAt   time.Time      `json:"created_at"`
	Kind        string         `json:"kind,omitempty"`
	Text        string         `json:"text"`
	Summary     string         `json:"summary,omitempty"`
	Data        map[string]any `json:"data,omitempty"`
	Collapsible bool           `json:"collapsible"`
}

// IssueDetail is GET /api/v1/issues/{id}: the whole issue under the model's JSON
// names, its relations, and what the detail view's cards need.
type IssueDetail struct {
	Phase2Ready bool `json:"phase2_ready"`

	ID                 string     `json:"id"`
	Title              string     `json:"title"`
	Description        string     `json:"description"`
	Design             string     `json:"design,omitempty"`
	AcceptanceCriteria string     `json:"acceptance_criteria,omitempty"`
	Notes              string     `json:"notes,omitempty"`
	Status             string     `json:"status"`
	Priority           int        `json:"priority"`
	IssueType          string     `json:"issue_type"`
	Assignee           string     `json:"assignee,omitempty"`
	EstimatedMinutes   *int       `json:"estimated_minutes,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	CreatedBy          string     `json:"created_by,omitempty"`
	UpdatedAt          time.Time  `json:"updated_at"`
	DueDate            *time.Time `json:"due_date,omitempty"`
	DeferUntil         *time.Time `json:"defer_until,omitempty"`
	ClosedAt           *time.Time `json:"closed_at,omitempty"`
	CloseReason        string     `json:"close_reason,omitempty"`
	ExternalRef        string     `json:"external_ref,omitempty"`
	StartedAt          *time.Time `json:"started_at,omitempty"`
	LeaseExpiresAt     *time.Time `json:"lease_expires_at,omitempty"`
	HeartbeatAt        *time.Time `json:"heartbeat_at,omitempty"`
	Labels             []string   `json:"labels"`
	SourceRepo         string     `json:"source_repo,omitempty"`

	// Metadata is the decoded metadata object (bd keeps the pipeline stage,
	// stage_at.<stage> and signoff_at timestamps, link.<kind> and claim data
	// there). The History timeline is built from it plus the dates above.
	Metadata map[string]any `json:"metadata,omitempty"`

	// Parent is the first loaded parent-child target. Children are the issues
	// that declare this one as their parent, in snapshot order.
	Parent   *IssueRef  `json:"parent,omitempty"`
	Children []IssueRef `json:"children"`
	// BlockedBy lists every distinct blocking dependency, active ones first.
	BlockedBy []DepRef `json:"blocked_by"`
	// Blocks lists the open issues with a blocking dependency on this one.
	Blocks  []DepRef     `json:"blocks"`
	Related []RelatedRef `json:"related"`
	// Bundle is the bundle this issue is worked in (metadata bundle), when it
	// shares it with another bead.
	Bundle *BundleDTO `json:"bundle,omitempty"`
	// TokenCost is the agent token cost recorded on this issue and its
	// descendants (kind tokens comments, newest record per agent_id), the same
	// shape as `bd comments <id> --tokens --json` without issue_id. Absent when
	// no record was found.
	TokenCost *agentdesk.TokenReport `json:"token_cost,omitempty"`

	BlockerCounts    BlockerCountsDTO `json:"blocker_counts"`
	ActiveDependents int              `json:"active_dependents"`
	Ready            bool             `json:"ready"`
	// Blocked is true for an open issue with status blocked or an active blocker.
	Blocked bool `json:"blocked"`

	Triage *DetailTriage `json:"triage,omitempty"`
	Graph  *DetailGraph  `json:"graph,omitempty"`

	// Signoff is present when the issue is in the sign-off flow (any state).
	Signoff *SignoffDTO `json:"signoff,omitempty"`
	// Approval is present when the issue is in the approval flow (any state).
	Approval *ApprovalDTO  `json:"approval,omitempty"`
	Decision *DecisionInfo `json:"decision,omitempty"`
	// Review is the review register: findings with stable ids, severities and
	// the lead's triage decisions, folded from the kind review, code-review and
	// triage comments (the shape of `bd comments <id> --findings --json` without
	// issue_id). Absent when no comment is a register record.
	Review   *agentdesk.Register `json:"review,omitempty"`
	Links    []agentdesk.Link    `json:"links"`
	Comments []CommentDTO        `json:"comments"`
	// Landing is where each typed commit link stands against the repository's
	// main branch (pkg/landing). Only on a closed issue that has commit links.
	Landing []landing.Commit `json:"landing,omitempty"`

	// ReadOnlyReason says why bv cannot write to this issue's tracker; absent
	// when it can.
	ReadOnlyReason string `json:"read_only_reason,omitempty"`
}

// SignoffCall is one "call made on your behalf": what was decided, what it was
// chosen over, and why. The sign-off card shows each as a row.
type SignoffCall struct {
	Call        string `json:"call"`
	Alternative string `json:"alternative,omitempty"`
	Why         string `json:"why,omitempty"`
}

// SignoffDTO is agentdesk.SignoffItem plus Calls. SignoffItem.CallsMade
// flattens structured calls into sorted "key: value" lines (the robot output
// depends on that shape, so pkg/agentdesk keeps it); Calls keeps the rows.
type SignoffDTO struct {
	agentdesk.SignoffItem
	Calls []SignoffCall `json:"calls"`
	// Landing is the same list as IssueDetail.Landing, so the sign-off card can
	// say "not on main" beside the sign-off pill. It lives here, not on
	// agentdesk.SignoffItem, which stays git-free.
	Landing []landing.Commit `json:"landing,omitempty"`
}

// SignoffGroupDTO is the pending sign-offs of one epic.
type SignoffGroupDTO struct {
	Epic      string       `json:"epic"`
	EpicTitle string       `json:"epic_title,omitempty"`
	Items     []SignoffDTO `json:"items"`
}

// SignoffResponse is GET /api/v1/signoff: the closed beads pending sign-off,
// grouped by epic, in agentdesk.BuildSignoffs order.
type SignoffResponse struct {
	Total  int               `json:"total"`
	Groups []SignoffGroupDTO `json:"groups"`
}

// ApprovalDTO is the approval state of one issue: "pending", "changes_requested",
// "approved" or "rejected", and once decided when, by whom and the note.
type ApprovalDTO = agentdesk.ApprovalRecord

// ApprovalResponse is GET /api/v1/approval: the open beads pending approval,
// grouped by epic, in agentdesk.BuildApprovalsAt order. Total includes the
// deferred ones (Deferred of them; left out of the JSON when 0), which come last
// in their group. Beads the user sent back for changes are listed too (state
// changes_requested), after the pending ones; ChangesRequested counts them (left
// out of the JSON when 0) and Total and Deferred do not.
type ApprovalResponse struct {
	Total            int                       `json:"total"`
	Deferred         int                       `json:"deferred,omitempty"`
	ChangesRequested int                       `json:"changes_requested,omitempty"`
	Groups           []agentdesk.ApprovalGroup `json:"groups"`
}

// TriageResponse is GET /api/v1/triage: close to robot-triage, but GUI-specific
// (no generated_at or compute time, which would change every response; no
// commands or per-recommendation actions, which carry local paths).
type TriageResponse struct {
	Phase2Ready bool `json:"phase2_ready"`
	// Phase2Error is set when Phase 2 failed but triage is still served from
	// phase 1 (small and medium tiers); phase2_ready then stays false.
	Phase2Error     string                 `json:"phase2_error,omitempty"`
	IssueCount      int                    `json:"issue_count"`
	QuickRef        analysis.QuickRef      `json:"quick_ref"`
	Recommendations []TriageRecommendation `json:"recommendations"`
	QuickWins       []analysis.QuickWin    `json:"quick_wins"`
	BlockersToClear []analysis.BlockerItem `json:"blockers_to_clear"`
	// ProjectHealth.counts.by_priority has integer keys, which JSON writes as
	// strings: Record<string, number> on the client.
	ProjectHealth analysis.ProjectHealth `json:"project_health"`
	Alerts        []analysis.Alert       `json:"alerts,omitempty"`
}

// TriageRecommendation is analysis.Recommendation without its Actions (bd argv
// and working directories) and without the breakdown's risk signals.
type TriageRecommendation struct {
	ID          string                  `json:"id"`
	Title       string                  `json:"title"`
	Type        string                  `json:"type"`
	Status      string                  `json:"status"`
	Assignee    string                  `json:"assignee,omitempty"`
	Priority    int                     `json:"priority"`
	Labels      []string                `json:"labels"`
	DeferUntil  *time.Time              `json:"defer_until,omitempty"`
	Score       float64                 `json:"score"`
	Breakdown   analysis.ScoreBreakdown `json:"breakdown"`
	Action      string                  `json:"action"`
	Reasons     []string                `json:"reasons"`
	UnblocksIDs []string                `json:"unblocks_ids"`
	BlockedBy   []string                `json:"blocked_by,omitempty"`
	Claimable   bool                    `json:"claimable"`
}

// InsightEntry is one row of an insight list: an issue and its metric value.
type InsightEntry struct {
	ID    string  `json:"id"`
	Title string  `json:"title,omitempty"`
	Value float64 `json:"value"`
}

// InsightsResponse is GET /api/v1/insights?limit=N. Every list is capped at N
// (default 25, at most 500). The metric lists may be empty or partial until
// phase2_ready (the small and medium tiers fill some at load) and stay empty
// on the huge tier (phase2_skipped). Skipped names the lists whose metric was
// skipped or timed out, with the reason; project velocity is in the triage
// response (project_health.velocity), not here.
type InsightsResponse struct {
	Phase2Ready    bool    `json:"phase2_ready"`
	Phase2Skipped  bool    `json:"phase2_skipped"`
	Phase2Error    string  `json:"phase2_error,omitempty"`
	ClusterDensity float64 `json:"cluster_density"`

	Bottlenecks  []InsightEntry `json:"bottlenecks"`
	Keystones    []InsightEntry `json:"keystones"`
	Influencers  []InsightEntry `json:"influencers"`
	Hubs         []InsightEntry `json:"hubs"`
	Authorities  []InsightEntry `json:"authorities"`
	Cores        []InsightEntry `json:"cores"`
	Slack        []InsightEntry `json:"slack"`
	Articulation []string       `json:"articulation"`
	Orphans      []string       `json:"orphans"`
	// OrphanCount and CycleCount are the totals before the cap.
	OrphanCount int        `json:"orphan_count"`
	Cycles      [][]string `json:"cycles"`
	CycleCount  int        `json:"cycle_count"`

	// Skipped maps a list name (bottlenecks, hubs, authorities, cycles,
	// keystones, slack, influencers, cores, articulation) to the reason its
	// metric was skipped or timed out. Always an object; filled once
	// phase2_ready.
	Skipped map[string]string `json:"skipped"`

	// Titles maps every id in articulation, orphans and cycles (after the cap) to
	// its title; ids not in the snapshot are left out. Always an object.
	Titles map[string]string `json:"titles"`
}

// PlanResponse is GET /api/v1/plan: the TUI's execution plan
// (analysis.GetExecutionPlan). Structure only: served at phase 1, never 503.
// total_in_progress overlaps total_actionable and total_blocked (an in-progress
// issue is also counted in one of those), so the four totals do not add up.
type PlanResponse struct {
	Tracks                []PlanTrack          `json:"tracks"`
	TotalActionable       int                  `json:"total_actionable"`
	TotalBlocked          int                  `json:"total_blocked"`
	TotalDeferredOrParked int                  `json:"total_deferred_or_parked"`
	TotalInProgress       int                  `json:"total_in_progress"`
	Summary               analysis.PlanSummary `json:"summary"`
}

// PlanTrack is one group of related actionable items, in the server's order.
type PlanTrack struct {
	TrackID string     `json:"track_id"`
	Reason  string     `json:"reason"`
	Items   []PlanItem `json:"items"`
}

// PlanItem is analysis.PlanItem plus the row's type, assignee and triage score.
type PlanItem struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	IssueType   string   `json:"issue_type"`
	Status      string   `json:"status"`
	Priority    int      `json:"priority"`
	Assignee    string   `json:"assignee,omitempty"`
	UnblocksIDs []string `json:"unblocks_ids"`
	// TriageScore is absent until triage is computed (large tier before phase 2).
	TriageScore *float64 `json:"triage_score,omitempty"`
}

// SignoffRequest is the body of POST /api/v1/issues/{id}/signoff. Approve is
// required. A dispute needs a Note (what is wrong or missing); an approval takes
// none.
type SignoffRequest struct {
	Approve *bool  `json:"approve"`
	Note    string `json:"note,omitempty"`
}

// ApprovalRequest is the body of POST /api/v1/issues/{id}/approval. Approve is
// required unless Changes is set. The note is optional: with a rejection it is the reason (recorded as
// the close reason), with an approval a remark kept as approval_note.
// Changes: true sends the bead back to the agent with Note (required); Approve
// must then be absent. WaitOn (changes only; mock, capture or build) names the
// artifact the user needs to see first: the bead waits on it, and bd puts it
// back in the user's queue once the agent links one of that kind (beads-zun.9).
type ApprovalRequest struct {
	Approve *bool  `json:"approve"`
	Changes bool   `json:"changes,omitempty"`
	Note    string `json:"note,omitempty"`
	WaitOn  string `json:"wait_on,omitempty"`
}

// ApproveAllRequest is the body of POST /api/v1/approval/approve: one to
// maxApproveIDs issue ids to approve, in order.
type ApproveAllRequest struct {
	IDs []string `json:"ids"`
}

// ApproveFailure is one id POST /api/v1/approval/approve could not approve.
type ApproveFailure struct {
	ID      string `json:"id"`
	Message string `json:"message"`
}

// ApproveAllResponse is the 200 body of POST /api/v1/approval/approve: the ids
// approved and the ones that failed, both in request order and never null. The
// store is reloaded once after the last id, so Generation and DataHash are the
// view after all of them (as in WriteResponse). Warning is as in WriteResponse.
type ApproveAllResponse struct {
	Approved   []string         `json:"approved"`
	Failed     []ApproveFailure `json:"failed"`
	Generation uint64           `json:"generation"`
	DataHash   string           `json:"data_hash"`
	Warning    string           `json:"warning,omitempty"`
}

// AnswerRequest is the body of POST /api/v1/issues/{id}/answer: the option key
// picked (a, b, ...), free text, or both; at least one. The server composes the
// comment the same way the TUI does (agentdesk.DecisionComment) and removes the
// needs-decision / needs-design label.
//
// With Changes set it is a design review's "request changes" instead: Text (no
// option) is posted verbatim as a comment of kind user, the needs-design label
// stays and the issue stays in the inbox. Only a needs-design issue takes it.
type AnswerRequest struct {
	Option  string `json:"option,omitempty"`
	Text    string `json:"text,omitempty"`
	Changes bool   `json:"changes,omitempty"`
}

// CommentRequest is the body of POST /api/v1/issues/{id}/comments: the user's
// own comment, required, at most 10000 bytes, trimmed. It is posted as a comment
// of kind user (author left to the tracker's default), on any issue, closed ones
// included; there is no kind to choose.
type CommentRequest struct {
	Text string `json:"text"`
}

// DeferRequest is the body of POST /api/v1/issues/{id}/defer; POST .../undefer
// takes none. Until is empty (no date: deferred until someone undefers it), a
// relative offset such as "+7d" (+<n> and min, h, d, w, m or y), or a date
// YYYY-MM-DD later than today; with a date the tracker reopens the issue by
// itself. Reason is optional, at most 500 bytes; it is kept in the issue's notes
// and in its defer_reason metadata. The issue must be open.
type DeferRequest struct {
	Until  string `json:"until,omitempty"`
	Reason string `json:"reason,omitempty"`
}

// PriorityRequest is the body of PUT /api/v1/issues/{id}/priority: 0 (P0) to 4
// (P4), required.
type PriorityRequest struct {
	Priority *int `json:"priority"`
}

// IssuePatchRequest is the body of PATCH /api/v1/issues/{id}: the fields of the
// TUI's O editor; an absent (or null) field stays as it is. Assignee "" clears
// the assignee. BaseUpdatedAt is the issue's updated_at as the client last read
// it, echoed verbatim (RFC 3339, nanoseconds included), and is required: a
// mismatch is a 409. The response is a WriteResponse.
type IssuePatchRequest struct {
	Title         *string `json:"title,omitempty"`
	Status        *string `json:"status,omitempty"`
	Priority      *int    `json:"priority,omitempty"`
	Assignee      *string `json:"assignee,omitempty"`
	Type          *string `json:"type,omitempty"`
	Description   *string `json:"description,omitempty"`
	BaseUpdatedAt string  `json:"base_updated_at"`
}

// WriteResponse is the 200 body of every write: PUT/DELETE
// /api/v1/issues/{id}/labels/close-candidate as well, and a no-op (the issue
// already is as asked) too. The data is already reloaded when it is sent, so the
// next GET is fresh; there is no issue DTO because the list carries derived
// state a client cannot patch in place.
type WriteResponse struct {
	ID string `json:"id"`
	// Generation is the store generation after the reload.
	Generation uint64 `json:"generation"`
	// DataHash is the data hash after the reload (as in MetaResponse).
	DataHash string `json:"data_hash"`
	// CreatedID is the follow-up bead a dispute filed.
	CreatedID string `json:"created_id,omitempty"`
	// Warning is set when the write succeeded but refreshing the export or
	// reloading failed: the list may lag until the next change. It is never an
	// error status, because the client would retry a write that took effect.
	Warning string `json:"warning,omitempty"`
}

// FileStat is what GET /api/v1/file/stat says about one path of bead text.
type FileStat struct {
	// Path is the text as requested.
	Path string `json:"path"`
	// Status is ok, missing, outside (not under a directory the server may
	// serve; whether it exists is not said), ambiguous (a relative path that
	// matches in more than one repository), unsupported (a file type that is not
	// served), too_large or invalid.
	Status string `json:"status"`
	// Abs is the resolved absolute path, for a Copy path action; absent for
	// invalid and ambiguous.
	Abs string `json:"abs,omitempty"`
	// Kind is image, video, pdf or text (status ok only).
	Kind string `json:"kind,omitempty"`
	Size int64  `json:"size,omitempty"`
	// URL is GET /api/v1/file?path=<abs>, status ok only.
	URL string `json:"url,omitempty"`
}

// FileStatResponse is GET /api/v1/file/stat: one FileStat per requested path, in order.
type FileStatResponse struct {
	Files []FileStat `json:"files"`
}

// RevealRequest is the body of POST /api/v1/file/reveal.
type RevealRequest struct {
	// Path is the file, as bead text writes it or as FileStat.abs gives it.
	Path string `json:"path"`
}

// RevealResponse is the answer of POST /api/v1/file/reveal.
type RevealResponse struct {
	// Path is the absolute path that was shown.
	Path string `json:"path"`
}

// GlossaryTerm is one project term and its Markdown definition.
type GlossaryTerm struct {
	Term       string `json:"term"`
	Definition string `json:"definition"`
}

// GlossaryResponse is GET /api/v1/glossary (beads-xwk). Available is false when
// the tracker has no glossary (not a bd workspace, or a bd without `bd glossary`)
// or the first load failed; Terms is then empty, never null. RefreshError is the
// last failed refresh: Terms keep the last good list.
type GlossaryResponse struct {
	Available    bool           `json:"available"`
	Terms        []GlossaryTerm `json:"terms"`
	RefreshError string         `json:"refresh_error,omitempty"`
}
