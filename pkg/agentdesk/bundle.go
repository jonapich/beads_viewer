package agentdesk

import (
	"sort"
	"strings"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// MetaBundle is the metadata key that groups beads worked as one unit: its
// value is the id of the bundle's primary, set on every member (the primary
// included). Their shared hand-offs live on the primary; each member keeps its
// own stage. The key stays after close, as history.
const MetaBundle = "bundle"

// BundleOf returns the primary id an issue's metadata bundle names, trimmed;
// "" when it has no bundle (absent, blank or not a string: a number or boolean
// is no issue id, and bd's own reader ignores it the same way).
func BundleOf(is *model.Issue) string {
	if is == nil {
		return ""
	}
	s, _ := is.MetadataMap()[MetaBundle].(string)
	return strings.TrimSpace(s)
}

// StageOf returns the issue's workflow stage (metadata stage), trimmed; "" when
// it has none.
func StageOf(is *model.Issue) string {
	if is == nil {
		return ""
	}
	return metaString(is.MetadataMap(), "stage")
}

// BundleMembers lists the ids of the bundle whose primary is primary: the primary
// first (when it is among issues, even without the key), then every issue whose
// metadata bundle names it, by id. Chains are not followed: the primary is the
// key's value. An empty primary has no members.
func BundleMembers(issues []model.Issue, primary string) []string {
	if primary == "" {
		return nil
	}
	var out []string
	hasPrimary := false
	for i := range issues {
		is := &issues[i]
		switch {
		case is.ID == primary:
			hasPrimary = true
		case BundleOf(is) == primary:
			out = append(out, is.ID)
		}
	}
	sort.Strings(out)
	if hasPrimary {
		out = append([]string{primary}, out...)
	}
	return out
}
