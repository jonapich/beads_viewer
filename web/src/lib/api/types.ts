// Hand-maintained mirrors of the Go API response types (ADR 0001 section 6).
// Each type is checked against a golden fixture in ./__fixtures__ by
// fixtures.typecheck.ts, so `npm run check` fails when they drift.
//
// Enum-like fields are typed `string`, not a literal union: resolveJsonModule
// widens JSON string values to `string`, so a literal type would make the
// fixture check fail.

/** Error envelope for every non-2xx /api response (pkg/api/errors.go). */
export interface ApiErrorBody {
  error: { code: string; message: string };
}

/** GET /api/v1/health (pkg/api/api.go). */
export interface HealthResponse {
  status: string;
  version: string;
}

/** Where the served data came from (pkg/api/dto.go MetaSource). */
export interface MetaSource {
  path: string;
  /** "jsonl" | "sqlite" */
  kind: string;
  /** "bd" | "br" | "" when unknown */
  tracker: string;
  project_dir: string;
}

/** pkg/agentdesk QuestionCounts: open awaiting beads that are not waiting, per category, and the waiting ones. */
export interface QuestionCounts {
  decision: number;
  spec: number;
  design: number;
  playtest: number;
  waiting: number;
  /** The questions the user set aside (bd defer); absent when there are none. */
  deferred?: number;
}

/** What a question bead waits on the agent for (pkg/agentdesk Wait; metadata wait, wait_note, wait_at, wait_by). */
export interface Wait {
  /** The link kind awaited: mock, capture, build, ... */
  on: string;
  note?: string;
  /** RFC 3339 */
  at?: string;
  by?: string;
}

/** The user's answer on a question that still has its awaiting label (pkg/agentdesk Answer). */
export interface QuestionAnswer {
  text: string;
  by?: string;
  /** RFC 3339 */
  at: string;
}

/** The snapshot's status counts (pkg/api/dto.go MetaCounts). */
export interface MetaCounts {
  open: number;
  ready: number;
  blocked: number;
  closed: number;
  /** Open beads awaiting the user (any awaiting label, waiting ones included): GET /api/v1/inbox total. */
  awaiting: number;
  /** `awaiting` split by tab: what the user can act on now, per category, then the waiting and the deferred rest. Their sum is `awaiting`. */
  questions: QuestionCounts;
  /** Closed beads pending sign-off: GET /api/v1/signoff total. Drives the nav badge. */
  signoff_pending: number;
  /** Open beads waiting for the user's approval (needs-approval): GET /api/v1/approval total. Drives the nav badge. */
  approval_pending: number;
}

/** What the server can do (pkg/api/dto.go MetaCaps). */
export interface MetaCaps {
  /** True when the write endpoints can reach the tracker (the first issue's origin is a complete route). */
  writes: boolean;
  /** True while the server watches the tracker and serves GET /api/v1/events. */
  events: boolean;
  /**
   * True when GET /api/v1/file serves local files (at least one allowed root); with false, file paths in
   * bead text stay plain text. The server always sends it; optional here so partial capability objects
   * (tests, older fixtures) stay valid, and absent reads as false.
   */
  files?: boolean;
  /**
   * True when POST /api/v1/file/reveal can show a file in the file manager (Windows, files served,
   * tracker writable). Optional for the same reason as files.
   */
  reveal?: boolean;
}

/**
 * What GET /api/v1/file/stat says about one path. ok; missing; outside (not under a directory the
 * server may serve; whether it exists is not said); ambiguous (a relative path found in more than
 * one repository); unsupported (a file type that is not served); too_large; invalid. "unavailable"
 * is never sent: the client records it when the stat call itself failed (lib/files.svelte.ts).
 */
export type FileStatus = "ok" | "missing" | "outside" | "ambiguous" | "unsupported" | "too_large" | "invalid" | "unavailable";

/** The kind of a served file (status ok). */
export type FileKind = "image" | "video" | "pdf" | "text";

/** One path of bead text, resolved (pkg/api/dto.go FileStat). */
export interface FileStat {
  /** The text as requested. */
  path: string;
  status: FileStatus;
  /** Resolved absolute path, for a Copy path action; absent for invalid and ambiguous. */
  abs?: string;
  kind?: FileKind;
  size?: number;
  /** GET /api/v1/file?path=<abs>, status ok only. */
  url?: string;
}
/** GET /api/v1/file/stat?path=a&path=b (at most 64): one FileStat per path, in order. */
export interface FileStatResponse {
  files: FileStat[];
}

/** One project term and its Markdown definition (pkg/api/dto.go GlossaryTerm). */
export interface GlossaryTerm {
  term: string;
  definition: string;
}
/**
 * GET /api/v1/glossary (beads-xwk): the terms from `bd glossary list --json`. `available` is false
 * when the tracker has no glossary (not a bd workspace, or an older bd) or the first load failed;
 * `terms` is then []. `refresh_error` is the last failed refresh, and `terms` keep the last good list.
 */
export interface GlossaryResponse {
  available: boolean;
  terms: GlossaryTerm[];
  refresh_error?: string;
}

/** Data of a GET /api/v1/events "snapshot" message (pkg/api/dto.go SnapshotEvent). A signal: refetch what you show. */
export interface SnapshotEvent {
  generation: number;
  hash: string;
  /** "phase1" | "phase2" | "phase2_error" */
  phase: string;
  /** Set while the last reload failed; the served data is the last good load. */
  reload_error?: string;
}

/** GET /api/v1/meta (pkg/api/dto.go MetaResponse). */
export interface MetaResponse {
  version: string;
  data_hash: string;
  /**
   * True once the store swapped in the Phase 2 result. The ETag changes at that
   * moment while data_hash does not, so poll with If-None-Match until true.
   */
  phase2_ready: boolean;
  /** True on the huge tier, where graph metrics are not computed. */
  phase2_skipped: boolean;
  phase2_error?: string;
  /** "small" | "medium" | "large" | "huge" | "unknown" */
  tier: string;
  issue_count: number;
  view_count: number;
  source_issue_count: number;
  loaded_open_only: boolean;
  truncated_count: number;
  large_dataset_warning?: string;
  load_warning_count: number;
  authority_complete: boolean;
  /** RFC 3339 instant readiness and scoring were computed at. */
  reference_time: string;
  source: MetaSource;
  recipe?: string;
  counts: MetaCounts;
  capabilities: MetaCaps;
  /** Store generation: 1 at startup, plus one per published reload. */
  generation: number;
  /** RFC 3339 instant the served snapshot was built. */
  loaded_at: string;
  /** Set while the last reload failed; the data is then the last good load. */
  reload_error?: string;
  /** RFC 3339 */
  reload_error_at?: string;
}

/** One row of the issue list (pkg/api/dto.go ListItem). */
export interface ListItem {
  id: string;
  title: string;
  status: string;
  priority: number;
  issue_type: string;
  assignee?: string;
  labels: string[];
  /** RFC 3339 */
  created_at: string;
  updated_at: string;
  closed_at?: string;
  /** When a deferred issue becomes actionable; while in the future it is open, unblocked and not ready. */
  defer_until?: string;
  /** First parent-child dependency whose target is in the list. */
  parent_id?: string;
  /**
   * Number of list items whose parent_id is this id (parent-child only, for
   * progress or labels). Not the tree child count: the expander uses
   * tree.children, where an open blocked child sits under its blockers.
   */
  child_count: number;
  /** Active blocker ids, deduplicated, in dependency order; may name issues outside the list. */
  blocked_by: string[];
  /** Open issues with a blocking dependency on this one. */
  dependent_count: number;
  ready: boolean;
  /** Open issue with status blocked or an active blocker. */
  blocked: boolean;
  /** Absent until triage is computed (large tier before phase 2). */
  triage_score?: number;
  quick_win?: boolean;
  is_blocker?: boolean;
  /** "pending" | "approved" | "disputed" | "handed_off" | "waived"; absent outside the sign-off flow. */
  signoff?: string;
  /** With signoff "handed_off": the follow-up bead the dispute waits on (an approval of it approves this one). */
  signoff_resolved_by?: string;
  /** The link kind (mock, capture, build, ...) a question bead waits on the agent for; absent when it waits on nothing. */
  wait_on?: string;
}

/**
 * One child of a tree node. "child" is a parent-child dependency; "block" means
 * the node blocks the child; "resolves" means the node is the follow-up bead that
 * resolves the child's disputed sign-off (the child carries signoff "handed_off"
 * and signoff_resolved_by = the node).
 */
export interface TreeEdge {
  id: string;
  /** "child" | "block" | "resolves" */
  kind: string;
}

/**
 * The list tree as adjacency. An OPEN blocked issue appears under each of its
 * in-list active blockers (kind "block") instead of under its parent (a closed
 * issue is not blocked and stays under its parent). A handed-off source sits once
 * under its in-list follow-up (kind "resolves"), in any epic. So the same id can
 * have several parents: render lazily (only expanded nodes) and stop at an id
 * already on the current path. Nodes without children are absent from `children`.
 */
export interface ListTree {
  roots: string[];
  children: Record<string, TreeEdge[]>;
}

/** GET /api/v1/issues?view=tree|flat (pkg/api/dto.go IssuesResponse). */
export interface IssuesResponse {
  phase2_ready: boolean;
  total: number;
  items: ListItem[];
  /** Present for view=tree only. */
  tree?: ListTree;
}

export interface SearchHit {
  id: string;
  /** Fuzzy score; higher is better. */
  score: number;
}

/** GET /api/v1/search?q= (pkg/api/dto.go SearchResponse). Hits are in rank order. */
export interface SearchResponse {
  query: string;
  total: number;
  hits: SearchHit[];
}

/** A URL attached to a bead (pkg/agentdesk Link). */
export interface Link {
  /** "mock" | "artifact" | "capture" | "commit" | "doc" | "url" | other typed kinds */
  kind: string;
  url: string;
  note?: string;
  /** RFC 3339 */
  at?: string;
  by?: string;
  /** "typed" (metadata link.<kind>) | "comment" (a URL found in a comment) */
  source: string;
  /** A typed commit link from `bd close --commit`: the branch the commit was made on. */
  branch?: string;
  /** With a commit link: the git repo, relative to the tracker's project directory ("" or absent: the tracker's own). */
  repo?: string;
}

/** "on_main" | "not_on_main" | "unknown" (could not be checked: `reason` says why; never flagged). */
export type LandingState = "on_main" | "not_on_main" | "unknown";

/**
 * Where a closed bead's recorded commit stands against the repository's main branch
 * (pkg/landing Commit). Computed by the server on each request from local git refs, never stored.
 */
export interface LandingCommit {
  /** The full lower-case sha. */
  sha: string;
  branch?: string;
  repo?: string;
  /** "main", "master", "origin/main", ...: what the sha was compared with. */
  main_ref?: string;
  state: LandingState;
  /** Why the state is "unknown". */
  reason?: string;
}

/** One answer an awaiting bead offers (pkg/agentdesk Option). */
export interface DecisionOption {
  /** Lower-case letter: a, b, c... */
  key: string;
  text: string;
  recommended?: boolean;
}

/** One "call made on your behalf": the call, what it was chosen over, and why. */
export interface SignoffCall {
  call: string;
  alternative?: string;
  why?: string;
}

/**
 * A closed bead awaiting sign-off (pkg/api SignoffDTO: pkg/agentdesk
 * SignoffItem plus `calls`). The parts are lists of lines; `calls` is the
 * structured form of calls_made, which flattens objects into sorted
 * "key: value" lines.
 */
export interface SignoffItem {
  id: string;
  title: string;
  epic?: string;
  priority: number;
  closed_at?: string;
  /** "pending" | "approved" | "disputed" | "handed_off" | "waived" */
  state: string;
  /** With state "handed_off": the follow-up bead the dispute waits on. */
  resolved_by?: string;
  has_signoff_comment: boolean;
  /** Structured calls for the sign-off card rows; [] when none. */
  calls: SignoffCall[];
  calls_made?: string[];
  what_changed?: string[];
  removed_or_renamed?: string[];
  where_to_see?: string[];
  commits?: string[];
  captures?: string[];
  links?: Link[];
  /** The typed commit links of the bead against main; absent when it has none. */
  landing?: LandingCommit[];
  /** The comment body when it fits none of the parts. */
  raw?: string;
}

export interface SignoffGroup {
  /** Epic id; "" for beads with no epic. */
  epic: string;
  epic_title?: string;
  items: SignoffItem[];
}

/** GET /api/v1/signoff: closed beads pending sign-off, grouped by epic. */
export interface SignoffResponse {
  total: number;
  groups: SignoffGroup[];
}

/** One open bead waiting for the user to approve it (pkg/agentdesk ApprovalItem). */
export interface ApprovalItem {
  id: string;
  title: string;
  epic?: string;
  issue_type: string;
  priority: number;
  /** An RFC 3339 instant. */
  created_at: string;
  created_by?: string;
  /** "pending" | "changes_requested" (the user sent it back to the agent) */
  state: string;
  links?: Link[];
  /** The user set the bead aside (bd defer, or a defer_until in the future); absent when it is not deferred. */
  deferred?: boolean;
  /** For a deferred bead set aside until a date: when it comes back (RFC 3339). */
  defer_until?: string;
  /** For a deferred bead: the reason the user gave. */
  defer_reason?: string;
  /** With state "changes_requested": what the user asked to change (the approval note). */
  changes_note?: string;
  /** With state "changes_requested": when the user asked (RFC 3339). */
  changes_at?: string;
  /**
   * With state "changes_requested": the artifact the bead was sent back to wait for (bd approval --revise
   * --wait-on, or a wait the agent set itself). Linking one of that kind puts a revise wait back in the
   * user's queue; absent when the bead waits on nothing.
   */
  wait?: Wait;
}

export interface ApprovalGroup {
  /** Epic id; "" for beads with no epic. */
  epic: string;
  epic_title?: string;
  items: ApprovalItem[];
}

/** GET /api/v1/approval: open beads pending approval, and those sent back for changes, grouped by epic. */
export interface ApprovalResponse {
  /** The pending items, the deferred ones included (not the ones sent back for changes). */
  total: number;
  /** How many of them are deferred; absent when there are none. */
  deferred?: number;
  /** How many items are in state "changes_requested" (listed after the pending ones, counted in neither total nor deferred); absent when there are none. */
  changes_requested?: number;
  groups: ApprovalGroup[];
}

/** The approval state of one bead (pkg/agentdesk ApprovalRecord); IssueDetail.approval. */
export interface ApprovalRecord {
  /** "pending" | "changes_requested" | "approved" | "rejected" */
  state: string;
  at?: string;
  by?: string;
  note?: string;
  /** With state "changes_requested": the artifact it waits on (see ApprovalItem.wait). */
  wait?: Wait;
}

/** One open bead awaiting the user (pkg/agentdesk InboxItem). */
export interface InboxItem {
  id: string;
  title: string;
  /** "needs-decision" | "needs-spec" | "needs-design" | "needs-playtest": the first awaiting label that applies. */
  label: string;
  /** "decision" | "spec" | "design" | "playtest": the category of `label`. */
  category: string;
  awaiting_labels: string[];
  priority: number;
  status: string;
  /** Epic id; absent for beads with no epic. */
  epic?: string;
  /** The user can act on it now: a design bead with something to judge, or a spec or playtest bead. */
  ready_to_judge: boolean;
  /** The agent owes the user something first, or the user answered and the agent has not acted yet. */
  waiting: boolean;
  /** For a waiting bead: what it waits for (the wait note, else "a <kind>"). */
  waiting_on?: string;
  /** The recorded wait (metadata), when one is set. */
  wait?: Wait;
  /** The user's answer, when that is why the bead is waiting (options are then omitted). */
  answer?: QuestionAnswer;
  links?: Link[];
  options?: DecisionOption[];
  /** Where the options came from, "metadata" (bd --choice) or "description" (parsed); absent when there are none. */
  options_from?: string;
  /** bd recorded the question as answered in prose (--free-text): no options, an answer needs free text. */
  free_text?: boolean;
  /** RFC 3339 */
  updated_at: string;
  /**
   * The user set the question aside (bd defer, or a defer_until in the future). It is not work for the
   * user whatever its readiness says (`waiting` and `ready_to_judge` keep their own values); absent
   * when it is not deferred.
   */
  deferred?: boolean;
  /** For a deferred bead set aside until a date: when it comes back (RFC 3339). */
  defer_until?: string;
  /** For a deferred bead: the reason the user gave. */
  defer_reason?: string;
}

export interface InboxGroup {
  /** Epic id; "" for beads with no epic (listed last). */
  epic: string;
  epic_title?: string;
  ready_to_judge: number;
  items: InboxItem[];
}

/** GET /api/v1/inbox: beads awaiting the user, grouped by epic, in the server's order. */
export interface InboxResponse {
  /** Equals meta.counts.awaiting. */
  total: number;
  ready_to_judge: number;
  /** Items that are waiting and not deferred (`total` includes them). */
  waiting: number;
  /** Items that are deferred (`total` includes them; absent when there are none). */
  deferred?: number;
  groups: InboxGroup[];
}

/** One in-progress bead (pkg/agentdesk PipelineRow). */
export interface PipelineRow {
  id: string;
  title: string;
  epic?: string;
  /** Pipeline stage; absent when the bead carries none (the pipeline counts it as "unstaged"). */
  stage?: string;
  /** RFC 3339: when the bead entered its stage (else when it was claimed). */
  stage_since?: string;
  /** Compact age in the stage: "45s", "12m", "3h05m", "2d4h". */
  stage_age?: string;
  stage_age_seconds: number;
  /** The assignee. */
  holder?: string;
  /** metadata claim.session */
  session?: string;
  claimed_at?: string;
  lease_expires_at?: string;
  heartbeat_at?: string;
  /** RFC 3339: newest of the update, heartbeat, stage change, claim and comments. */
  last_activity: string;
  /** Compact time since `last_activity`: "10m", "3h05m". */
  idle?: string;
  idle_seconds: number;
  /** Lease expired, or no activity for `stale_after`. */
  stale: boolean;
  stale_reason?: string;
}

/**
 * GET /api/v1/pipeline: the claimed work, stale rows first, then by stage order,
 * then the longest in stage first. Staleness depends on the clock: generated_at
 * is the start of the current minute and the ETag carries that minute, so poll
 * about once a minute while the tab shows.
 */
export interface PipelineResponse {
  /** RFC 3339 */
  generated_at: string;
  /** Compact threshold (bd's lease.ttl, else "1h"), e.g. "2h". */
  stale_after: string;
  total: number;
  stale: number;
  /** Count per stage; beads without one count under "unstaged". */
  by_stage: Record<string, number>;
  rows: PipelineRow[];
}

/** Sums of the logged slices of one epic, or of all of them (pkg/agentdesk SliceMetrics). */
export interface SliceMetrics {
  /** Epic id; "" for slices outside any epic; "all" in `total`. */
  epic: string;
  epic_title?: string;
  slices: number;
  committed: number;
  stopped: number;
  review_rounds: number;
  /** Slices approved on the first review round. */
  first_pass_approvals: number;
  review_blocking: number;
  test_runs: number;
  test_red_runs: number;
  test_timeouts: number;
  test_wall_minutes: number;
  slice_wall_minutes: number;
  followup_beads: number;
  coder_tokens: number;
  reviewer_tokens: number;
  other_agent_tokens: number;
  /** Slices that logged no token figure for some role. */
  slices_with_unknown_tokens: number;
  escaped_bugs: number;
}

/** A bead whose metadata caused_by names a cause. */
export interface EscapedBug {
  bug: string;
  cause: string;
}

/** GET /api/v1/slice-metrics: per-epic slice summary, ordered by slice count then epic id. */
export interface SliceMetricsResponse {
  total: SliceMetrics;
  epics: SliceMetrics[];
  /** Escapes naming a cause that is not a logged slice. */
  unmatched_escapes?: EscapedBug[];
}

/**
 * Another issue, with just enough to render a row. When `missing` is true the
 * id is not loaded and everything else is absent. `priority` can be 0.
 */
export interface IssueRef {
  id: string;
  title?: string;
  status?: string;
  priority?: number;
  issue_type?: string;
  missing?: boolean;
}

/**
 * An IssueRef in a blocking relation. For blocked_by, `active` is true while
 * the blocker still blocks; for blocks, while the dependent is still blocked.
 */
export interface DepRef extends IssueRef {
  active: boolean;
}

/** A non-blocking, non-parent link. direction "out": this issue declared it. */
export interface RelatedRef extends IssueRef {
  /** "related" | "discovered-from" | ... */
  type: string;
  /** "out" | "in" */
  direction: string;
}

/** One bead of a bundle: its row, its own stage and whether it is the bundle's primary. */
export interface BundleMember extends IssueRef {
  /** The bead's own workflow stage (metadata.stage). */
  stage?: string;
  primary?: boolean;
}

/**
 * Beads worked as one unit (metadata.bundle = the primary's id); their shared hand-offs live on
 * the primary. Absent when the issue has no bundle or is alone in it.
 */
export interface Bundle {
  primary_id: string;
  /** The primary first, then by id; includes this issue. A primary that is not loaded is `missing`. */
  members: BundleMember[];
}

/** The figures of the agents of one role (agent_type). `agents` includes those without a token figure. */
export interface TokenRoleTotals {
  tokens: number;
  agents: number;
  unknown_agents: number;
  tool_uses: number;
  minutes: number;
}

export interface TokenTotals extends TokenRoleTotals {
  by_role: Record<string, TokenRoleTotals>;
}

export interface TokenDescendantTotals extends TokenTotals {
  /** The descendant issues that were read, with or without records. */
  issues: number;
}

/** Agent token cost (kind tokens comments, newest record per agent_id); `bd comments --tokens --json` without issue_id. */
export interface TokenCost {
  self: TokenTotals;
  descendants: TokenDescendantTotals;
  total: TokenTotals;
}

/** One line of a finding's history; `event` is raised, fix, drop, fixed, confirmed or still_open. */
export interface FindingEvent {
  at: string;
  author: string;
  /** The comment kind: review, code-review or triage. */
  kind: string;
  event: string;
  note?: string;
}

/** One row of the review register (pkg/agentdesk/review.go). */
export interface Finding {
  id: string;
  round: number;
  /** "blocking", "should-fix" or "nit"; "" on an orphan (a decision for an id no review raised). */
  severity: string;
  file?: string;
  line?: number;
  summary: string;
  fix?: string;
  kind: string;
  author: string;
  raised_at: string;
  /** "open", "fixed" or "dropped". */
  status: string;
  /** The lead's triage decision: fix, drop or fixed. */
  decision?: string;
  reason?: string;
  decided_by?: string;
  decided_at?: string;
  history: FindingEvent[];
}

export interface FindingCounts {
  open: number;
  fixed: number;
  dropped: number;
}

export interface FindingRound extends FindingCounts {
  round: number;
}

/**
 * The review register: findings with stable ids, severities and the lead's decisions, folded from
 * the kind review, code-review and triage comments; `bd comments --findings --json` without issue_id.
 */
export interface ReviewRegister {
  counts: FindingCounts;
  /** Open findings that are blocking or should-fix: the commit gate. */
  open_blocking: number;
  /** Review comments that are not a register record. */
  unstructured_reviews: number;
  orphans: number;
  /** Ascending by round. */
  rounds: FindingRound[];
  findings: Finding[];
}

export interface BlockerCounts {
  active: number;
  resolved: number;
}

export interface TriageReasons {
  primary: string;
  all: string[];
  action_hint: string;
}

/** Absent from IssueDetail when triage was not computed. */
export interface DetailTriage {
  score: number;
  reasons?: TriageReasons;
  quick_win: boolean;
  is_blocker: boolean;
  unblocks_ids: string[];
}

/** Present only once Phase 2 is done, and never on the huge tier. */
export interface DetailGraph {
  pagerank: number;
  betweenness: number;
  eigenvector: number;
  hub: number;
  authority: number;
  /** Analysis critical-path score; higher means more work is chained behind this issue. */
  critical_path_score: number;
}

/** The "Needs your decision" card data (open bead with an awaiting label). Same readiness as the inbox item. */
export interface DecisionInfo {
  /** The awaiting label an answer removes. */
  label: string;
  /** "decision" | "spec" | "design" | "playtest" */
  category: string;
  /** The user can act on it now. */
  ready_to_judge: boolean;
  /** The agent owes the user something first, or the user answered and the agent has not acted yet. */
  waiting: boolean;
  /** For a waiting bead: what it waits for. */
  waiting_on?: string;
  /** The recorded wait (metadata), when one is set. */
  wait?: Wait;
  /** The user's answer, when that is why the bead is waiting (options are then empty). */
  answer?: QuestionAnswer;
  /** The description's "Question: ...?" sentence; absent when it has none (fall back to the title). */
  question?: string;
  /** From the bead's metadata choices (bd --choice), else parsed from the description; empty when it offers none: an answer then needs free text. */
  options: DecisionOption[];
  /** Where the options came from, "metadata" (bd --choice) or "description" (parsed); absent when there are none. */
  options_from?: string;
  /** bd recorded the question as answered in prose (--free-text): only the answer box is shown. */
  free_text?: boolean;
}

/**
 * A comment with its bd kind header split off. `text` is the body after the
 * header. Collapsible comments render as a one-line `summary`; the client keeps
 * signoff, user, answer and plain comments expanded. `data` is the JSON object
 * body, when there is one.
 */
export interface IssueComment {
  id: string;
  author: string;
  created_at: string;
  kind?: string;
  text: string;
  summary?: string;
  data?: Record<string, unknown>;
  collapsible: boolean;
}

/** GET /api/v1/issues/{id} (pkg/api/dto.go IssueDetail). */
export interface IssueDetail {
  phase2_ready: boolean;

  id: string;
  title: string;
  description: string;
  design?: string;
  acceptance_criteria?: string;
  notes?: string;
  status: string;
  priority: number;
  issue_type: string;
  assignee?: string;
  estimated_minutes?: number;
  created_at: string;
  created_by?: string;
  updated_at: string;
  due_date?: string;
  defer_until?: string;
  closed_at?: string;
  close_reason?: string;
  external_ref?: string;
  started_at?: string;
  lease_expires_at?: string;
  heartbeat_at?: string;
  labels: string[];
  source_repo?: string;

  /**
   * The decoded metadata object: stage, stage_at.<stage> and signoff_at
   * timestamps, link.<kind> and claim data. The History timeline is built from
   * it plus the dates above.
   */
  metadata?: Record<string, unknown>;

  parent?: IssueRef;
  /** Issues that declare this one as their parent, in snapshot order. */
  children: IssueRef[];
  /** Every distinct blocking dependency, active ones first. */
  blocked_by: DepRef[];
  /** Open issues with a blocking dependency on this one. */
  blocks: DepRef[];
  related: RelatedRef[];
  /** The bundle this issue is worked in, when it shares one with another bead. */
  bundle?: Bundle;
  /** Agent token cost of this issue and its descendants; absent when no record was found. */
  token_cost?: TokenCost;

  blocker_counts: BlockerCounts;
  active_dependents: number;
  ready: boolean;
  blocked: boolean;

  triage?: DetailTriage;
  graph?: DetailGraph;

  /** Present when the issue is in the sign-off flow, in any state. */
  signoff?: SignoffItem;
  /** Present when the issue is in the approval flow, in any state. */
  approval?: ApprovalRecord;
  decision?: DecisionInfo;
  /** The review register; absent when no comment is a register record. */
  review?: ReviewRegister;
  links: Link[];
  /** Typed commit links of a closed issue against main; absent when it has none. */
  landing?: LandingCommit[];
  /** Oldest first, as bd lists them. */
  comments: IssueComment[];

  /** Why bv cannot write to this issue's tracker; absent when it can. */
  read_only_reason?: string;
}

export interface TopPick {
  id: string;
  title: string;
  score: number;
  reasons: string[];
  /** How many items this unblocks. */
  unblocks: number;
}

/** Counts at a glance (pkg/analysis QuickRef). open_count and blocked_count are strict status counts. */
export interface QuickRef {
  open_count: number;
  actionable_count: number;
  blocked_count: number;
  in_progress_count: number;
  not_closed_count: number;
  not_actionable_count: number;
  readiness_blocked_count: number;
  deferred_or_parked_count: number;
  /** Top 3 recommended items. */
  top_picks: TopPick[];
}

/** The weighted score factors behind a recommendation (the risk signals are not sent). */
export interface ScoreBreakdown {
  pagerank: number;
  betweenness: number;
  blocker_ratio: number;
  staleness: number;
  priority_boost: number;
  time_to_impact: number;
  urgency: number;
  risk: number;
  pagerank_norm: number;
  betweenness_norm: number;
  blocker_ratio_norm: number;
  staleness_norm: number;
  priority_boost_norm: number;
  time_to_impact_norm: number;
  urgency_norm: number;
  risk_norm: number;
  time_to_impact_explanation?: string;
  urgency_explanation?: string;
  risk_explanation?: string;
}

/** pkg/analysis Recommendation without its actions (bd argv, working directories). */
export interface TriageRecommendation {
  id: string;
  title: string;
  type: string;
  status: string;
  assignee?: string;
  priority: number;
  labels: string[];
  defer_until?: string;
  score: number;
  breakdown: ScoreBreakdown;
  /** Suggested next action, human-readable. */
  action: string;
  reasons: string[];
  unblocks_ids: string[];
  blocked_by?: string[];
  /** The robot top-pick gate: open, unblocked, unassigned, not deferred, not a container. */
  claimable: boolean;
}

export interface QuickWin {
  id: string;
  title: string;
  status: string;
  score: number;
  reason: string;
  unblocks_ids?: string[];
}

export interface BlockerItem {
  id: string;
  title: string;
  unblocks_count: number;
  unblocks_ids: string[];
  /** Can this blocker be worked on now? */
  actionable: boolean;
  blocked_by?: string[];
}

export interface HealthCounts {
  total: number;
  open: number;
  closed: number;
  blocked: number;
  actionable: number;
  not_closed: number;
  dependency_blocked: number;
  by_status: Record<string, number>;
  by_type: Record<string, number>;
  /** Keys are the priorities as strings ("0".."4"). */
  by_priority: Record<string, number>;
}

export interface GraphHealth {
  node_count: number;
  edge_count: number;
  density: number;
  has_cycles: boolean;
  cycle_count?: number;
  phase2_ready: boolean;
}

export interface VelocityWeek {
  /** RFC 3339, UTC Monday */
  week_start: string;
  closed: number;
}

export interface Velocity {
  closed_last_7_days: number;
  closed_last_30_days: number;
  avg_days_to_close: number;
  /** Newest first. */
  weekly?: VelocityWeek[];
  /** True when computed from the current snapshot only. */
  estimated?: boolean;
}

export interface Staleness {
  stale_count: number;
  stalest_issue_id: string;
  stalest_issue_days: number;
  threshold_days: number;
}

export interface ProjectHealth {
  counts: HealthCounts;
  graph: GraphHealth;
  velocity?: Velocity;
  staleness?: Staleness;
}

export interface Alert {
  /** "stale" | "velocity_drop" | "cycle" | "duplicate" | ... */
  type: string;
  /** "info" | "warning" | "error" | "critical" */
  severity: string;
  message: string;
  issue_id?: string;
  issue_ids?: string[];
}

/**
 * GET /api/v1/triage (pkg/api/dto.go TriageResponse). 503 "analysis_pending"
 * (Retry-After: 2) until triage exists on the large and huge tiers; on the
 * small and medium tiers it is served at phase 1 with phase2_ready false and
 * the ETag changes when Phase 2 lands. 500 "analysis_failed" when Phase 2
 * failed and there is no triage. A tracker with nothing to triage answers 200
 * with empty lists once Phase 2 is done.
 */
export interface TriageResponse {
  phase2_ready: boolean;
  /** Phase 2 failed but triage is still served from phase 1; phase2_ready then stays false. */
  phase2_error?: string;
  issue_count: number;
  quick_ref: QuickRef;
  recommendations: TriageRecommendation[];
  quick_wins: QuickWin[];
  blockers_to_clear: BlockerItem[];
  project_health: ProjectHealth;
  alerts?: Alert[];
}

/** One row of an insight list. */
export interface InsightEntry {
  id: string;
  title?: string;
  value: number;
}

/**
 * GET /api/v1/insights?limit=N (pkg/api/dto.go InsightsResponse). Every list
 * holds at most N entries (default 25, 1..500). The lists may be empty or
 * partial until phase2_ready (the small and medium tiers fill some at load), and
 * stay empty when phase2_skipped (huge tier).
 */
export interface InsightsResponse {
  phase2_ready: boolean;
  phase2_skipped: boolean;
  phase2_error?: string;
  cluster_density: number;
  bottlenecks: InsightEntry[];
  keystones: InsightEntry[];
  influencers: InsightEntry[];
  hubs: InsightEntry[];
  authorities: InsightEntry[];
  cores: InsightEntry[];
  slack: InsightEntry[];
  articulation: string[];
  orphans: string[];
  /** Total orphans before the cap. */
  orphan_count: number;
  cycles: string[][];
  /** Total cycles before the cap. */
  cycle_count: number;
  /**
   * List name -> reason its metric was skipped or timed out (e.g. keystones and
   * slack when the graph has a cycle, bottlenecks on a big graph), so an empty
   * list can be told from "none found". Filled once phase2_ready. Project
   * velocity is in the triage response (project_health.velocity).
   */
  skipped: Record<string, string>;
  /**
   * Id -> title for every id in articulation, orphans and cycles (after the
   * cap). Ids not in the snapshot are left out. Always an object.
   */
  titles: Record<string, string>;
}

/** The plan's headline: the actionable issue that unblocks the most. */
export interface PlanSummary {
  /** Issue id; set even when unblocks_count is 0 (then it is an arbitrary pick). */
  highest_impact: string;
  impact_reason: string;
  unblocks_count: number;
}

/** One actionable issue in a plan track (pkg/api/dto.go PlanItem). */
export interface PlanItem {
  id: string;
  title: string;
  issue_type: string;
  status: string;
  priority: number;
  assignee?: string;
  /** Issues that become actionable when this one is done. */
  unblocks_ids: string[];
  /** Absent until triage exists (large tier before phase 2). */
  triage_score?: number;
}

/** A group of related actionable items; tracks come in the server's order. */
export interface PlanTrack {
  track_id: string;
  reason: string;
  items: PlanItem[];
}

/**
 * GET /api/v1/plan (pkg/api/dto.go PlanResponse): the TUI's execution plan.
 * Served at phase 1 and never 503. total_in_progress overlaps total_actionable
 * and total_blocked, so the four totals must not be added up.
 */
export interface PlanResponse {
  tracks: PlanTrack[];
  total_actionable: number;
  total_blocked: number;
  total_deferred_or_parked: number;
  total_in_progress: number;
  summary: PlanSummary;
}

/** Body of POST /api/v1/issues/{id}/signoff (pkg/api/dto.go SignoffRequest). */
export interface SignoffRequest {
  /** Required. */
  approve: boolean;
  /** Required for a dispute (what is wrong or missing); not allowed on an approve. At most 10000 bytes. */
  note?: string;
}

/**
 * Body of POST /api/v1/issues/{id}/approval (pkg/api/dto.go ApprovalRequest): an approval or rejection,
 * or `changes: true`, which sends the bead back to the agent (without `approve`).
 */
export type ApprovalRequest =
  | {
      /** Required: true approves, false rejects and closes the bead. */
      approve: boolean;
      /** Optional. With a rejection it is the reason (the close reason); with an approval a remark. At most 10000 bytes. */
      note?: string;
    }
  | {
      changes: true;
      /** Required: what the agent should change. At most 10000 bytes. */
      note: string;
      /**
       * The artifact the user needs to see first: the bead waits on it and returns to the user's queue once
       * the agent links one of that kind (bd approval --revise --wait-on). Omit it to send the bead back
       * with no wait.
       */
      wait_on?: WaitOnKind;
    };

/** The artifact kinds the "Request changes" form offers to wait for (the CLI takes every link kind). */
export type WaitOnKind = "mock" | "capture" | "build";

/** Body of POST /api/v1/approval/approve (pkg/api/dto.go ApproveAllRequest): one to 100 ids. */
export interface ApproveAllRequest {
  ids: string[];
}

/** One id POST /api/v1/approval/approve could not approve. */
export interface ApproveFailure {
  id: string;
  message: string;
}

/** 200 body of POST /api/v1/approval/approve: the ids approved and the ones that failed, in request order. */
export interface ApprovalBulkResponse {
  approved: string[];
  failed: ApproveFailure[];
  generation: number;
  data_hash: string;
  warning?: string;
}

/** Body of POST /api/v1/issues/{id}/answer (pkg/api/dto.go AnswerRequest). At least one of the two. */
export interface AnswerRequest {
  /** The key of one of the decision's options (a, b, ...). */
  option?: string;
  /** Free text, at most 10000 bytes; sent with an option it is appended to it. */
  text?: string;
  /**
   * A design review's "request changes": `text` (required, no option) is posted as a comment of kind
   * user, the needs-design label stays and the issue stays in the inbox. Only a needs-design issue takes it.
   */
  changes?: boolean;
}

/** Body of POST /api/v1/issues/{id}/comments (pkg/api/dto.go CommentRequest). */
export interface CommentRequest {
  /** The comment, required, at most 10000 bytes; trimmed server-side. Posted as kind user. */
  text: string;
}

/**
 * Body of POST /api/v1/issues/{id}/defer (pkg/api/dto.go DeferRequest). POST .../undefer takes none.
 * The issue must be open; deferring a deferred one moves its date.
 */
export interface DeferRequest {
  /**
   * Absent: deferred until someone undefers it (the icebox). Else "+<n><unit>" with unit min, h, d, w,
   * m or y ("+7d"), or a date YYYY-MM-DD later than today; the tracker then reopens it by itself.
   */
  until?: string;
  /** Why, at most 500 bytes; kept in the issue's notes and shown next to the date. */
  reason?: string;
}

/** Body of PUT /api/v1/issues/{id}/priority (pkg/api/dto.go PriorityRequest). */
export interface PriorityRequest {
  /** 0 (P0) to 4 (P4). */
  priority: number;
}

/**
 * Body of PATCH /api/v1/issues/{id} (pkg/api/dto.go IssuePatchRequest): the
 * fields of the TUI's O editor. An absent field stays as it is; at least one is
 * required. The response is a WriteResponse.
 */
export interface IssuePatchRequest {
  /** Trimmed server-side; not blank, one line, at most 500 bytes (as are status and type). */
  title?: string;
  /** Free text the tracker validates (a bd status such as "open" or "in_progress"); not blank, one line. */
  status?: string;
  /** 0 (P0) to 4 (P4). */
  priority?: number;
  /** Free text the tracker validates (a bd type such as "bug" or "task"); not blank, one line. */
  type?: string;
  /**
   * Leading newlines and trailing whitespace are dropped server-side, as in the
   * O editor. At most 16000 bytes after that normalising.
   */
  description?: string;
  /**
   * Required: the issue's updated_at as the client last read it, echoed
   * verbatim (RFC 3339 with nanoseconds; never round-trip it through a JS Date,
   * which truncates to milliseconds). A mismatch is a 409 "conflict".
   */
  base_updated_at: string;
}

/**
 * 200 body of every write: the five quick actions, a no-op included
 * (pkg/api/dto.go WriteResponse). The data is already reloaded when it arrives,
 * so refetch what you show; there is no issue DTO.
 */
export interface WriteResponse {
  id: string;
  /** Store generation after the reload (meta.generation). */
  generation: number;
  /** Data hash after the reload (meta.data_hash). */
  data_hash: string;
  /** The follow-up bead a dispute filed. */
  created_id?: string;
  /** The write took effect, but refreshing the export or the reload failed: the list may lag. */
  warning?: string;
}

/** POST /api/v1/file/reveal: select one file in the file manager; never opens it. */
export interface RevealRequest {
  /** As bead text writes it, or FileStat.abs. */
  path: string;
}

export interface RevealResponse {
  /** The absolute path that was shown. */
  path: string;
}
