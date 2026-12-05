package analysis

import (
	"context"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// OpenIssues returns the issues that are not closed or tombstoned, in input
// order. It is the node set of the graph that insights rank.
func OpenIssues(issues []model.Issue) []model.Issue {
	out := make([]model.Issue, 0, len(issues))
	for i := range issues {
		if isClosedLikeStatus(issues[i].Status) {
			continue
		}
		out = append(out, issues[i])
	}
	return out
}

// IsClosedLike reports whether status is closed or tombstone, the statuses the
// insights graph leaves out.
func IsClosedLike(status model.Status) bool { return isClosedLikeStatus(status) }

// ClosedCount returns how many of the analyzer's issues are closed or
// tombstoned, i.e. how many nodes the insights graph leaves out.
func (a *Analyzer) ClosedCount() int {
	if a == nil {
		return 0
	}
	n := 0
	for _, issue := range a.issueMap {
		if isClosedLikeStatus(issue.Status) {
			n++
		}
	}
	return n
}

// OpenGraphStats returns the graph statistics of the open (non-closed,
// non-tombstoned) issues only. Closed issues are dropped from the graph together
// with every edge touching them, and every metric (PageRank, betweenness, HITS,
// eigenvector, critical path, k-core, articulation points, slack, cycles) is
// recomputed on what is left, so an open issue is never ranked on the strength of
// work that is already done. The full-graph stats stay as they are: triage and
// readiness still need the closed nodes.
//
// It returns s itself when there is nothing to leave out (no closed issue), when
// s is not complete yet, or when every metric is disabled. The result is
// memoized per analyzer and analysis config.
func (a *Analyzer) OpenGraphStats(s *GraphStats) *GraphStats {
	if a == nil || s == nil || a.g == nil {
		return s
	}
	if _, hasClosed, _ := a.ensureActiveSet(); !hasClosed {
		return s
	}
	if !s.IsPhase2Ready() || s.Config.AllPhase2Disabled() {
		return s
	}

	key := ComputeConfigHash(&s.Config)
	a.openStatsMu.Lock()
	defer a.openStatsMu.Unlock()
	if cached, ok := a.openStats[key]; ok {
		return cached
	}

	sub := NewAnalyzer(OpenIssues(a.issues))
	sub.SetNow(a.now)
	cfg := openSubgraphConfig(s.Config, len(a.issueMap), len(sub.issueMap), sub.g.Edges().Len())
	stats := sub.AnalyzeAsyncWithConfig(context.Background(), cfg)
	stats.WaitForPhase2()

	if a.openStats == nil {
		a.openStats = make(map[string]*GraphStats)
	}
	a.openStats[key] = stats
	return stats
}

// openSubgraphConfig derives the analysis config for the open-issue graph from
// the config the full graph ran with. Size tiers are re-evaluated on the smaller
// graph (so a 2000-issue tracker with 300 open issues gets exact betweenness and
// cycle detection back); a forced full analysis stays full.
func openSubgraphConfig(full AnalysisConfig, fullNodes, openNodes, openEdges int) AnalysisConfig {
	var cfg AnalysisConfig
	if full.BetweennessMode == BetweennessExact && fullNodes >= 500 && full.ComputeBetweenness {
		// ConfigForSize never picks exact betweenness for a graph this large:
		// the full config was forced (--force-full-analysis).
		cfg = FullAnalysisConfig()
	} else {
		cfg = ConfigForSize(openNodes, openEdges)
	}
	cfg.DisableCache = full.DisableCache
	cfg.RunToCompletion = full.RunToCompletion
	return cfg
}
