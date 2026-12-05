package analysis

import (
	"sort"
	"time"
)

// InsightItem represents a single item in an insight list with its metric value
type InsightItem struct {
	ID    string
	Value float64
}

// Insights is a high-level summary of graph analysis
type Insights struct {
	Bottlenecks    []InsightItem // Top betweenness nodes
	Keystones      []InsightItem // Top impact nodes
	Influencers    []InsightItem // Top eigenvector centrality
	Hubs           []InsightItem // Strong dependency aggregators
	Authorities    []InsightItem // Strong prerequisite providers
	Cores          []InsightItem // Highest k-core numbers (structural cohesion)
	Articulation   []string      // Cut vertices whose removal disconnects graph
	Slack          []InsightItem // Highest slack (parallelizable / flexible nodes)
	Orphans        []string      // No dependencies (and not blocked?) - Leaf nodes
	Cycles         [][]string
	ClusterDensity float64
	Velocity       *VelocitySnapshot

	// Full stats for calculation explanations
	Stats *GraphStats
}

// VelocitySnapshot is a lightweight view of project throughput for insights.
type VelocitySnapshot struct {
	Closed7    int         `json:"closed_last_7_days"`
	Closed30   int         `json:"closed_last_30_days"`
	AvgDays    float64     `json:"avg_days_to_close"`
	Weekly     []int       `json:"weekly,omitempty"` // counts, newest first
	Estimated  bool        `json:"estimated,omitempty"`
	WeekStarts []time.Time `json:"week_starts,omitempty"`
}

// GenerateInsights translates raw stats into actionable data. When the stats
// come from an analyzer whose graph holds closed or tombstoned issues, the
// insights are ranked over the open issues only (see Analyzer.OpenGraphStats),
// and Insights.Stats is that open-issue graph's stats.
func (s *GraphStats) GenerateInsights(limit int) Insights {
	if owner := s.producer(); owner != nil {
		if open := owner.OpenGraphStats(s); open != nil && open != s {
			return open.generateInsights(limit)
		}
	}
	return s.generateInsights(limit)
}

func (s *GraphStats) generateInsights(limit int) Insights {
	// Get thread-safe copies of all Phase 2 data
	pageRank := s.PageRank()
	betweenness := s.Betweenness()
	criticalPath := s.CriticalPathScore()
	eigenvector := s.Eigenvector()
	hubs := s.Hubs()
	authorities := s.Authorities()
	coreNum := s.CoreNumber()
	artPts := s.ArticulationPoints()
	slack := s.Slack()
	cycles := s.Cycles()
	if cycles == nil {
		cycles = make([][]string, 0)
	}
	orphans := findOrphans(s.OutDegree)

	// Velocity snapshot (populated later when triage provides it)
	var velocity *VelocitySnapshot

	if limit <= 0 {
		maxLen := 0
		metricLens := []int{
			len(pageRank),
			len(betweenness),
			len(criticalPath),
			len(eigenvector),
			len(hubs),
			len(authorities),
			len(coreNum),
			len(slack),
		}
		for _, l := range metricLens {
			if l > maxLen {
				maxLen = l
			}
		}
		if maxLen > 0 {
			limit = maxLen
		} else {
			limit = s.NodeCount
		}
	}

	return Insights{
		Bottlenecks:    getTopItems(betweenness, limit),
		Keystones:      getTopItems(criticalPath, limit),
		Influencers:    getTopItems(eigenvector, limit),
		Hubs:           getTopItems(hubs, limit),
		Authorities:    getTopItems(authorities, limit),
		Cores:          getTopItemsInt(coreNum, limit),
		Articulation:   limitStrings(artPts, limit),
		Slack:          getTopItems(slack, limit),
		Orphans:        limitStrings(orphans, limit),
		Cycles:         cycles,
		ClusterDensity: s.Density,
		Velocity:       velocity,
		Stats:          s,
	}
}

// GenerateScopedInsights translates graph statistics into actionable insights
// scoped to the analyzer's candidate set. Insights always rank the open issues
// only: closed and tombstoned issues are dropped from the graph (with every edge
// touching them) before the metrics are computed (see OpenGraphStats), so
// bottlenecks, keystones, influencers, hubs, authorities, cores, articulation
// points, slack, orphans and cycles point at work still to do.
//
// includeInactive is kept for call-site compatibility and no longer brings
// closed issues back: historical analysis is not offered.
func (a *Analyzer) GenerateScopedInsights(s *GraphStats, limit int, includeInactive bool) Insights {
	_ = includeInactive
	if s == nil {
		analyzed := a.Analyze()
		s = &analyzed
	}
	if a == nil {
		return s.GenerateInsights(limit)
	}

	// open holds the metrics of the open-issue graph; it is s itself when the
	// graph has no closed issue or the stats are not complete yet.
	open := a.OpenGraphStats(s)

	eligible := func(id string) bool {
		if !a.IsCandidate(id) {
			return false
		}
		issue, exists := a.issueMap[id]
		return exists && !isClosedLikeStatus(issue.Status)
	}
	filterFloatMap := func(in map[string]float64, keep func(string) bool) map[string]float64 {
		out := make(map[string]float64, len(in))
		for id, val := range in {
			if keep(id) {
				out[id] = val
			}
		}
		return out
	}
	filterIntMap := func(in map[string]int, keep func(string) bool) map[string]int {
		out := make(map[string]int, len(in))
		for id, val := range in {
			if keep(id) {
				out[id] = val
			}
		}
		return out
	}
	filterStrings := func(in []string, keep func(string) bool) []string {
		out := make([]string, 0, len(in))
		for _, id := range in {
			if keep(id) {
				out = append(out, id)
			}
		}
		return out
	}

	var betweenness map[string]float64
	var coreNum map[string]int
	var artPts []string
	if open != s {
		betweenness = open.Betweenness()
		coreNum = open.CoreNumber()
		artPts = open.ArticulationPoints()
	} else {
		// Nothing to leave out, or the open graph is not available: fall back
		// to the active-subgraph metrics (identical to the full ones when no
		// issue is closed).
		betweenness, coreNum, artPts = a.activeSubgraphMetrics(s)
	}
	betweenness = filterFloatMap(betweenness, eligible)
	coreNum = filterIntMap(coreNum, eligible)
	artPts = filterStrings(artPts, eligible)

	criticalPath := filterFloatMap(open.CriticalPathScore(), eligible)
	slack := filterFloatMap(open.Slack(), eligible)
	orphans := filterStrings(findOrphans(open.OutDegree), eligible)

	eigenvector := filterFloatMap(open.Eigenvector(), eligible)
	hubs := filterFloatMap(open.Hubs(), eligible)
	authorities := filterFloatMap(open.Authorities(), eligible)

	cycles := filterCyclesForCandidateScope(open.Cycles(), a)
	if cycles == nil {
		cycles = make([][]string, 0)
	}

	if limit <= 0 {
		limit = open.NodeCount
	}

	clusterDensity := open.Density
	if a.HasScope() {
		_, _, clusterDensity = a.ScopedGraphTotals(open)
	}

	return Insights{
		Bottlenecks:    getTopItems(betweenness, limit),
		Keystones:      getTopItems(criticalPath, limit),
		Influencers:    getTopItems(eigenvector, limit),
		Hubs:           getTopItems(hubs, limit),
		Authorities:    getTopItems(authorities, limit),
		Cores:          getTopItemsInt(coreNum, limit),
		Articulation:   limitStrings(artPts, limit),
		Slack:          getTopItems(slack, limit),
		Orphans:        limitStrings(orphans, limit),
		Cycles:         cycles,
		ClusterDensity: clusterDensity,
		Stats:          open,
	}
}
func findOrphans(outDegree map[string]int) []string {
	ids := make([]string, 0)
	for id, deg := range outDegree {
		if deg == 0 {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return ids
}

func getTopItems(m map[string]float64, limit int) []InsightItem {
	type kv struct {
		Key   string
		Value float64
	}
	var ss []kv
	for k, v := range m {
		ss = append(ss, kv{k, v})
	}

	sort.Slice(ss, func(i, j int) bool {
		if ss[i].Value == ss[j].Value {
			return ss[i].Key < ss[j].Key // deterministic tie-break
		}
		return ss[i].Value > ss[j].Value
	})

	result := make([]InsightItem, 0)
	for i := 0; i < len(ss) && i < limit; i++ {
		result = append(result, InsightItem{ID: ss[i].Key, Value: ss[i].Value})
	}
	return result
}

func getTopItemsInt(m map[string]int, limit int) []InsightItem {
	type kv struct {
		Key   string
		Value int
	}
	var ss []kv
	for k, v := range m {
		ss = append(ss, kv{k, v})
	}
	sort.Slice(ss, func(i, j int) bool {
		if ss[i].Value == ss[j].Value {
			return ss[i].Key < ss[j].Key // deterministic tie-break
		}
		return ss[i].Value > ss[j].Value
	})
	result := make([]InsightItem, 0)
	for i := 0; i < len(ss) && i < limit; i++ {
		result = append(result, InsightItem{ID: ss[i].Key, Value: float64(ss[i].Value)})
	}
	return result
}

func limitStrings(s []string, limit int) []string {
	if s == nil {
		return []string{}
	}
	if limit <= 0 || len(s) <= limit {
		return s
	}
	return s[:limit]
}

// filterCyclesForCandidateScope retains only cycles containing at least one
// candidate issue when candidate scoping is active on a. When a is nil or
// unscoped, cycles is returned unchanged.
func filterCyclesForCandidateScope(cycles [][]string, a *Analyzer) [][]string {
	if a == nil || !a.HasCandidateScope() || len(cycles) == 0 {
		return cycles
	}
	filtered := make([][]string, 0, len(cycles))
	for _, cyc := range cycles {
		for _, id := range cyc {
			if a.IsCandidate(id) {
				filtered = append(filtered, cyc)
				break
			}
		}
	}
	return filtered
}
