package agentdesk

import (
	"reflect"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

func TestBundleOf(t *testing.T) {
	for name, tc := range map[string]struct {
		meta string
		want string
	}{
		"absent":     {`{"stage":"code"}`, ""},
		"no meta":    {``, ""},
		"set":        {`{"bundle":"pong-a"}`, "pong-a"},
		"trimmed":    {`{"bundle":"  pong-a "}`, "pong-a"},
		"blank":      {`{"bundle":"   "}`, ""},
		"object":     {`{"bundle":{"id":"pong-a"}}`, ""},
		"null":       {`{"bundle":null}`, ""},
		"number":     {`{"bundle":7}`, ""},
		"not an obj": {`[1]`, ""},
	} {
		is := &model.Issue{ID: "x", Metadata: []byte(tc.meta)}
		if got := BundleOf(is); got != tc.want {
			t.Errorf("%s: BundleOf = %q, want %q", name, got, tc.want)
		}
	}
	if BundleOf(nil) != "" || StageOf(nil) != "" {
		t.Error("a nil issue has no bundle or stage")
	}
}

func TestStageOf(t *testing.T) {
	if got := StageOf(&model.Issue{Metadata: []byte(`{"stage":" code "}`)}); got != "code" {
		t.Errorf("StageOf = %q", got)
	}
	if got := StageOf(&model.Issue{}); got != "" {
		t.Errorf("StageOf without metadata = %q", got)
	}
}

func TestBundleMembers(t *testing.T) {
	member := func(id string) model.Issue { return model.Issue{ID: id, Metadata: []byte(`{"bundle":"pong-b"}`)} }
	issues := []model.Issue{
		member("pong-z"),
		{ID: "pong-b"}, // the primary lacks the key
		member("pong-a"),
		{ID: "other", Metadata: []byte(`{"bundle":"elsewhere"}`)},
		{ID: "loner"},
		member("pong-c"),
	}
	want := []string{"pong-b", "pong-a", "pong-c", "pong-z"}
	if got := BundleMembers(issues, "pong-b"); !reflect.DeepEqual(got, want) {
		t.Errorf("members = %v, want %v", got, want)
	}

	// A primary that is not loaded is not listed: the caller shows it as missing.
	if got, want := BundleMembers(issues, "gone"), []string(nil); !reflect.DeepEqual(got, want) {
		t.Errorf("members of a missing primary = %v, want %v", got, want)
	}
	if got := BundleMembers(issues, ""); got != nil {
		t.Errorf("an empty primary has no members, got %v", got)
	}

	// Chains are not followed: a member naming another member is in that bundle, not this one.
	chain := []model.Issue{
		{ID: "a", Metadata: []byte(`{"bundle":"a"}`)},
		{ID: "b", Metadata: []byte(`{"bundle":"a"}`)},
		{ID: "c", Metadata: []byte(`{"bundle":"b"}`)},
	}
	if got, want := BundleMembers(chain, "a"), []string{"a", "b"}; !reflect.DeepEqual(got, want) {
		t.Errorf("chain members = %v, want %v", got, want)
	}
}
