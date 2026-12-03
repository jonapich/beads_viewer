package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/agentdesk"
	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

// choiceIssues are two questions whose descriptions would parse into A/B
// options, one carrying bd's metadata choices, one marked free text.
func choiceIssues() []model.Issue {
	desc := "Question: Which one?\n\nOptions:\n(a) from the text\n(b) also from the text"
	meta := model.Issue{
		ID: "q-meta", Title: "Mask or not", Description: desc, Status: model.StatusOpen, Priority: 2, IssueType: model.TypeTask,
		Labels: []string{agentdesk.LabelNeedsDecision}, CreatedAt: ts(1, 10), UpdatedAt: ts(2, 10),
		Metadata: json.RawMessage(`{"choices":[{"key":"a","text":"Keep the mask"},{"key":"b","text":"Drop it","recommended":true}]}`),
	}
	free := meta
	free.ID, free.Title = "q-free", "Why"
	free.Metadata = json.RawMessage(`{"free_text":true}`)
	return append(writeBase(), meta, free)
}

func TestDetailDecisionFromMetadataChoices(t *testing.T) {
	env := newWriteEnvWith(t, choiceIssues(), nil)

	d := getDetail(t, env.h, "q-meta").Decision
	if d == nil || d.FreeText || d.OptionsFrom != agentdesk.OptionsFromMetadata || len(d.Options) != 2 ||
		d.Options[0].Text != "Keep the mask" || !d.Options[1].Recommended {
		t.Fatalf("q-meta decision = %+v", d)
	}
	f := getDetail(t, env.h, "q-free").Decision
	if f == nil || !f.FreeText || f.OptionsFrom != "" || len(f.Options) != 0 {
		t.Fatalf("q-free decision = %+v", f)
	}
	old := getDetail(t, env.h, "fx-decide").Decision
	if old == nil || old.OptionsFrom != agentdesk.OptionsFromDescription || old.FreeText || len(old.Options) != 2 {
		t.Fatalf("fx-decide decision = %+v", old)
	}
}

func TestWriteAnswerMetadataChoice(t *testing.T) {
	env := newWriteEnvWith(t, choiceIssues(), nil)

	got := decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-meta/answer", `{"option":"b"}`))
	if got.ID != "q-meta" {
		t.Fatalf("response = %+v", got)
	}
	// The text of the metadata choice, not the one the description parses to.
	want := fmt.Sprintf("answer text=%q remove=needs-decision", "Decision: (b) Drop it")
	if calls := env.fw.callList(); !slices.Equal(calls, []string{want}) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}
}

func TestWriteAnswerFreeTextRefusesAnOption(t *testing.T) {
	env := newWriteEnvWith(t, choiceIssues(), nil)

	expectError(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-free/answer", `{"option":"a"}`), http.StatusBadRequest, "bad_request")
	if calls := env.fw.callList(); len(calls) != 0 {
		t.Fatalf("a refused option reached the tracker: %q", calls)
	}

	decodeWrite(t, sendJSON(env.h, http.MethodPost, "/api/v1/issues/q-free/answer", `{"text":"because the demo is Friday"}`))
	want := fmt.Sprintf("answer text=%q remove=needs-decision", "Decision: because the demo is Friday")
	if calls := env.fw.callList(); !slices.Equal(calls, []string{want}) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}
}
