package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/analysis"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
	"github.com/Dicklesworthstone/beads_viewer/pkg/snapshot"
	"github.com/Dicklesworthstone/beads_viewer/pkg/tracker"
)

const issuesPathPrefix = "/api/v1/issues/"

// issueIDFromPath extracts the issue id from /api/v1/issues/{id}. The id is
// taken from the escaped path and unescaped once, so a client that percent-
// encodes it (encodeURIComponent) round-trips. An empty id, or one containing
// "/", is not an issue.
func issueIDFromPath(r *http.Request) (string, bool) {
	rest, ok := strings.CutPrefix(r.URL.EscapedPath(), issuesPathPrefix)
	if !ok || rest == "" {
		return "", false
	}
	id, err := url.PathUnescape(rest)
	if err != nil || id == "" || strings.Contains(id, "/") {
		return "", false
	}
	return id, true
}

// handleIssueDetail serves GET /api/v1/issues/{id}.
func (s *server) handleIssueDetail(w http.ResponseWriter, r *http.Request) {
	v := s.snapshotView(w, r)
	if v == nil {
		return
	}
	id, ok := issueIDFromPath(r)
	var issue *model.Issue
	if ok {
		issue = v.Snap.Issue(id)
	}
	if issue == nil {
		// Errors carry no ETag, so this is decided before the conditional check.
		writeError(w, http.StatusNotFound, "not_found", "no such issue")
		return
	}
	sum := sha256.Sum256([]byte(id))
	etag := variantETag(v.ETag, "i"+hex.EncodeToString(sum[:6]))
	ctx, cancel := context.WithTimeout(r.Context(), landingTimeout)
	defer cancel()
	// Whether main contains the closed bead's commit is not in the snapshot: a
	// lane merge changes no tracker file. The tips of main go into the ETag, or
	// "not on main" would stay cached after the merge.
	var links []agentdesk.Link
	if closedLike(issue.Status) {
		links = agentdesk.Links(*issue)
		if tips := s.landing.Tips(ctx, links); tips != "" {
			etag = variantETag(etag, "g"+tips)
		}
	}
	writeViewTagged(w, r, etag, func() any {
		d := buildIssueDetail(v, issue)
		d.Landing = s.landing.Check(ctx, links)
		if d.Signoff != nil {
			d.Signoff.Landing = d.Landing
		}
		return d
	})
}

// landingTimeout bounds the git commands one request runs to compare commits
// with main.
const landingTimeout = 15 * time.Second

func refOf(snap *snapshot.Snapshot, id string) IssueRef {
	other := snap.Issue(id)
	if other == nil {
		return IssueRef{ID: id, Missing: true}
	}
	prio := other.Priority
	return IssueRef{
		ID: other.ID, Title: other.Title, Status: string(other.Status),
		Priority: &prio, IssueType: string(other.IssueType),
	}
}

func isParentChild(dep *model.Dependency) bool {
	return dep != nil && dep.Type == model.DepParentChild
}

func buildIssueDetail(v *View, issue *model.Issue) IssueDetail {
	snap := v.Snap
	var readiness *model.ReadinessIndex
	if snap.Analyzer != nil {
		readiness = snap.Analyzer.Readiness()
	}
	d := IssueDetail{
		ID: issue.ID, Title: issue.Title, Description: issue.Description,
		Design: issue.Design, AcceptanceCriteria: issue.AcceptanceCriteria, Notes: issue.Notes,
		Status: string(issue.Status), Priority: issue.Priority, IssueType: string(issue.IssueType),
		Assignee: issue.Assignee, EstimatedMinutes: issue.EstimatedMinutes,
		CreatedAt: issue.CreatedAt, CreatedBy: issue.CreatedBy, UpdatedAt: issue.UpdatedAt,
		DueDate: issue.DueDate, DeferUntil: issue.DeferUntil, ClosedAt: issue.ClosedAt, CloseReason: issue.CloseReason,
		StartedAt: issue.StartedAt, LeaseExpiresAt: issue.LeaseExpiresAt, HeartbeatAt: issue.HeartbeatAt,
		Labels:     append([]string{}, issue.Labels...),
		SourceRepo: issue.SourceRepo,
		Metadata:   issue.MetadataMap(),
		Children:   []IssueRef{}, BlockedBy: []DepRef{}, Blocks: []DepRef{}, Related: []RelatedRef{},
		Phase2Ready:    v.Phase2Ready,
		Ready:          snap.IsReady(issue.ID),
		Links:          agentdesk.Links(*issue),
		Comments:       []CommentDTO{},
		ReadOnlyReason: tracker.CapabilitiesOf(issue.Origin).ReadOnlyReason,
	}
	if d.Links == nil {
		d.Links = []agentdesk.Link{}
	}
	if issue.ExternalRef != nil {
		d.ExternalRef = *issue.ExternalRef
	}

	// Parent: the first parent-child dependency whose target is loaded; failing
	// that, the first one at all, shown as a missing reference.
	var firstParent string
	for _, dep := range issue.Dependencies {
		if !isParentChild(dep) || dep.DependsOnID == "" || dep.DependsOnID == issue.ID {
			continue
		}
		if firstParent == "" {
			firstParent = dep.DependsOnID
		}
		if snap.Issue(dep.DependsOnID) != nil {
			firstParent = dep.DependsOnID
			break
		}
	}
	if firstParent != "" {
		ref := refOf(snap, firstParent)
		d.Parent = &ref
	}

	// Blocking dependencies of this issue, deduplicated; open blockers first.
	for _, b := range snapshot.Blockers(snap.IssueMap, readiness, *issue) {
		d.BlockedBy = append(d.BlockedBy, DepRef{IssueRef: refOf(snap, b.ID), Active: b.Active})
	}
	slices.SortStableFunc(d.BlockedBy, func(a, b DepRef) int {
		switch {
		case a.Active == b.Active:
			return 0
		case a.Active:
			return -1
		default:
			return 1
		}
	})
	active, resolved := snapshot.BlockerCounts(snap.IssueMap, readiness, *issue)
	d.BlockerCounts = BlockerCountsDTO{Active: active, Resolved: resolved}
	d.ActiveDependents = snapshot.ActiveDependentsCount(snap.Issues, issue.ID)
	d.Blocked = !closedLike(issue.Status) && (issue.Status == model.StatusBlocked || active > 0)

	// One pass over the other issues for the reverse relations, in snapshot order.
	for i := range snap.Issues {
		other := &snap.Issues[i]
		if other.ID == issue.ID {
			continue
		}
		var blocks, child bool
		var relatedTypes []string
		for _, dep := range other.Dependencies {
			if dep == nil || dep.DependsOnID != issue.ID {
				continue
			}
			switch {
			case isParentChild(dep):
				child = true
			case dep.Type.IsBlocking():
				blocks = true
			default:
				relatedTypes = append(relatedTypes, string(dep.Type))
			}
		}
		if child {
			d.Children = append(d.Children, refOf(snap, other.ID))
		}
		if blocks && !closedLike(other.Status) {
			d.Blocks = append(d.Blocks, DepRef{
				IssueRef: refOf(snap, other.ID),
				Active:   snapshot.IsBlockerUnsatisfied(snap.IssueMap, readiness, other.ID, issue.ID),
			})
		}
		for _, typ := range uniqueStrings(relatedTypes) {
			d.Related = append(d.Related, RelatedRef{IssueRef: refOf(snap, other.ID), Type: typ, Direction: "in"})
		}
	}
	// Outgoing related links come first.
	var out []RelatedRef
	seenRelated := map[string]bool{}
	for _, dep := range issue.Dependencies {
		if dep == nil || dep.DependsOnID == "" || isParentChild(dep) || dep.Type.IsBlocking() {
			continue
		}
		key := string(dep.Type) + "\x00" + dep.DependsOnID
		if seenRelated[key] {
			continue
		}
		seenRelated[key] = true
		out = append(out, RelatedRef{IssueRef: refOf(snap, dep.DependsOnID), Type: string(dep.Type), Direction: "out"})
	}
	d.Related = append(out, d.Related...)
	if d.Related == nil {
		d.Related = []RelatedRef{}
	}
	d.Bundle = bundleOf(snap, issue)
	d.TokenCost = tokenCostOf(snap, issue)

	if score, ok := snap.TriageScores[issue.ID]; ok {
		t := &DetailTriage{
			Score: score, QuickWin: snap.QuickWinSet[issue.ID], IsBlocker: snap.BlockerSet[issue.ID],
			UnblocksIDs: append([]string{}, snap.UnblocksMap[issue.ID]...),
		}
		if reasons, ok := snap.TriageReasons[issue.ID]; ok {
			reasons.All = append([]string{}, reasons.All...)
			t.Reasons = &reasons
		}
		d.Triage = t
	}
	if v.Phase2Ready && snap.Tier != snapshot.TierHuge && snap.Analysis != nil {
		d.Graph = graphOf(snap.Analysis, issue.ID)
	}

	if agentdesk.SignoffState(*issue) != "" {
		item := signoffOf(*issue)
		d.Signoff = &item
	}
	d.Approval = agentdesk.ApprovalOf(*issue)
	d.Decision = decisionOf(issue)
	d.Review = agentdesk.ReviewRegister(*issue)

	for _, c := range issue.Comments {
		if c == nil {
			continue
		}
		p := agentdesk.ParseComment(c.Text)
		dto := CommentDTO{
			ID: c.ID, Author: c.Author, CreatedAt: c.CreatedAt, Kind: p.Kind,
			Text: p.Body, Data: p.Data, Collapsible: p.Collapsible(),
		}
		if dto.Collapsible {
			dto.Summary = p.Summary()
		}
		d.Comments = append(d.Comments, dto)
	}
	return d
}

// bundleOf is the bundle issue is a member of (metadata bundle=<primary id>), or
// nil when it names none or the bundle is just this issue. Members are the
// primary first, then by id. A primary that is not loaded is listed as a missing
// reference, so a member still points at where the shared hand-offs are.
func bundleOf(snap *snapshot.Snapshot, issue *model.Issue) *BundleDTO {
	primary := agentdesk.BundleOf(issue)
	if primary == "" {
		return nil
	}
	ids := agentdesk.BundleMembers(snap.Issues, primary)
	if len(ids) == 0 || ids[0] != primary {
		ids = append([]string{primary}, ids...)
	}
	if len(ids) < 2 {
		return nil
	}
	b := &BundleDTO{PrimaryID: primary, Members: make([]BundleMember, 0, len(ids))}
	for _, id := range ids {
		m := BundleMember{IssueRef: refOf(snap, id), Primary: id == primary}
		if other := snap.Issue(id); other != nil {
			m.Stage = agentdesk.StageOf(other)
		}
		b.Members = append(b.Members, m)
	}
	return b
}

// tokenCostOf is the agent token cost of issue and its descendants, or nil when
// no agent recorded any (so the detail has no token_cost key).
func tokenCostOf(snap *snapshot.Snapshot, issue *model.Issue) *agentdesk.TokenReport {
	issues := append([]*model.Issue{issue}, agentdesk.TokenDescendants(snap.Issues, issue.ID)...)
	r := agentdesk.RollupTokens(issues)
	if r.Total.Agents == 0 {
		return nil
	}
	return &r
}

func uniqueStrings(in []string) []string {
	var out []string
	for _, s := range in {
		if !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	return out
}

func graphOf(stats *analysis.GraphStats, id string) *DetailGraph {
	return &DetailGraph{
		PageRank:          stats.GetPageRankScore(id),
		Betweenness:       stats.GetBetweennessScore(id),
		Eigenvector:       stats.GetEigenvectorScore(id),
		Hub:               stats.GetHubScore(id),
		Authority:         stats.GetAuthorityScore(id),
		CriticalPathScore: stats.GetCriticalPathScore(id),
	}
}

// decisionOf is the "Needs your decision" data, from the same rules as the
// agent-desk inbox (agentdesk.BuildInbox, via agentdesk.ReadinessOf): an open
// bead carrying one of agentdesk.AwaitingLabels.
func decisionOf(issue *model.Issue) *DecisionInfo {
	if closedLike(issue.Status) {
		return nil
	}
	label := ""
	for _, l := range agentdesk.AwaitingLabels {
		if slices.Contains(issue.Labels, l) {
			label = l
			break
		}
	}
	if label == "" {
		return nil
	}
	category := agentdesk.CategoryOf(label)
	rd := agentdesk.ReadinessOf(*issue, category, agentdesk.Links(*issue))
	info := &DecisionInfo{
		Label:        label,
		Category:     category,
		ReadyToJudge: rd.Ready,
		Waiting:      rd.Waiting,
		WaitingOn:    rd.WaitingOn,
		Wait:         rd.Wait,
		Answer:       rd.Answer,
		Question:     agentdesk.Question(issue.Description),
		Options:      []agentdesk.Option{},
	}
	// An answered question shows the answer, not the options again.
	if rd.Answer == nil {
		opts, from, freeText := agentdesk.QuestionOptions(*issue)
		if opts != nil {
			info.Options = opts
		}
		info.OptionsFrom, info.FreeText = from, freeText
	}
	return info
}

// signoffOf is the sign-off card data: agentdesk.ParseSignoff plus the calls
// as structured rows. The rows come from the newest "bd-kind: signoff" comment
// (the one ParseSignoff reads): objects in calls_made become call / alternative
// (or instead_of) / why, strings become a bare call, and a text body gives one
// bare call per parsed line.
func signoffOf(issue model.Issue) SignoffDTO {
	item := agentdesk.ParseSignoff(issue)
	dto := SignoffDTO{SignoffItem: item, Calls: []SignoffCall{}}
	if !item.HasComment {
		return dto
	}
	for i := len(issue.Comments) - 1; i >= 0; i-- {
		c := issue.Comments[i]
		if c == nil {
			continue
		}
		p := agentdesk.ParseComment(c.Text)
		if p.Kind != agentdesk.KindSignoff {
			continue
		}
		if raw, ok := p.Data["calls_made"].([]any); ok {
			for _, e := range raw {
				switch t := e.(type) {
				case map[string]any:
					call := SignoffCall{
						Call:        callField(t, "call"),
						Alternative: firstNonEmpty(callField(t, "alternative"), callField(t, "instead_of")),
						Why:         callField(t, "why"),
					}
					if call.Call != "" {
						dto.Calls = append(dto.Calls, call)
					}
				case string:
					if s := strings.TrimSpace(t); s != "" {
						dto.Calls = append(dto.Calls, SignoffCall{Call: s})
					}
				}
			}
			return dto
		}
		break
	}
	for _, line := range item.CallsMade {
		dto.Calls = append(dto.Calls, SignoffCall{Call: line})
	}
	return dto
}

func callField(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return strings.TrimSpace(s)
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// handleApproval serves GET /api/v1/approval: the open beads waiting for the
// user's approval, grouped by epic, as agentdesk.BuildApprovals returns them.
func (s *server) handleApproval(w http.ResponseWriter, r *http.Request) {
	v := s.snapshotView(w, r)
	if v == nil {
		return
	}
	writeView(w, r, v, func() any {
		built := agentdesk.BuildApprovalsAt(v.Snap.Issues, s.deskNow(v))
		out := ApprovalResponse{Total: built.Total, Deferred: built.Deferred, ChangesRequested: built.ChangesRequested, Groups: built.Groups}
		if out.Groups == nil {
			out.Groups = []agentdesk.ApprovalGroup{}
		}
		return out
	})
}

// handleSignoff serves GET /api/v1/signoff: the closed beads awaiting sign-off,
// grouped by epic, as agentdesk.BuildSignoffs returns them, each with its calls
// as structured rows. On the huge tier closed issues are not loaded, so this is
// empty (meta.loaded_open_only says why).
func (s *server) handleSignoff(w http.ResponseWriter, r *http.Request) {
	v := s.snapshotView(w, r)
	if v == nil {
		return
	}
	built := agentdesk.BuildSignoffs(v.Snap.Issues)
	ctx, cancel := context.WithTimeout(r.Context(), landingTimeout)
	defer cancel()
	// Each pending bead's commit links, for the "not on main" marker; the tips of
	// main go into the ETag for the reason handleIssueDetail gives.
	itemLinks := map[string][]agentdesk.Link{}
	var allLinks []agentdesk.Link
	for _, g := range built.Groups {
		for _, item := range g.Items {
			if issue := v.Snap.Issue(item.ID); issue != nil {
				links := agentdesk.Links(*issue)
				itemLinks[item.ID] = links
				allLinks = append(allLinks, links...)
			}
		}
	}
	etag := v.ETag
	if tips := s.landing.Tips(ctx, allLinks); tips != "" {
		etag = variantETag(etag, "g"+tips)
	}
	writeViewTagged(w, r, etag, func() any {
		out := SignoffResponse{Total: built.Total, Groups: []SignoffGroupDTO{}}
		for _, g := range built.Groups {
			group := SignoffGroupDTO{Epic: g.Epic, EpicTitle: g.EpicTitle, Items: []SignoffDTO{}}
			for _, item := range g.Items {
				dto := SignoffDTO{SignoffItem: item, Calls: []SignoffCall{}}
				if issue := v.Snap.Issue(item.ID); issue != nil {
					full := signoffOf(*issue)
					full.Epic = item.Epic // the epic index fills it; ParseSignoff alone does not
					dto = full
				}
				dto.Landing = s.landing.Check(ctx, itemLinks[item.ID])
				group.Items = append(group.Items, dto)
			}
			out.Groups = append(out.Groups, group)
		}
		return out
	})
}
