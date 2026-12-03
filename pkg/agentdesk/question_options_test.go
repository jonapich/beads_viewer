package agentdesk

import (
	"encoding/json"
	"reflect"
	"testing"

	"github.com/Dicklesworthstone/beads_viewer/pkg/model"
)

func TestQuestionOptions(t *testing.T) {
	const parsable = "Options:\n(a) from text\n(b, recommended) also from text"
	fromText := []Option{{Key: "a", Text: "from text"}, {Key: "b", Text: "also from text", Recommended: true}}

	tests := []struct {
		name     string
		desc     string
		meta     string
		want     []Option
		wantFrom string
		wantFree bool
	}{
		{
			name:     "metadata wins over a description that also parses",
			desc:     parsable,
			meta:     `{"choices":[{"key":"a","text":"Keep the mask","recommended":true},{"key":"b","text":"Drop it"}]}`,
			want:     []Option{{Key: "a", Text: "Keep the mask", Recommended: true}, {Key: "b", Text: "Drop it"}},
			wantFrom: OptionsFromMetadata,
		},
		{
			name:     "key defaults to the letter of its index, text is trimmed",
			meta:     `{"choices":[{"text":"  one "},{"key":"","text":"two","recommended":true},{"text":"three"}]}`,
			want:     []Option{{Key: "a", Text: "one"}, {Key: "b", Text: "two", Recommended: true}, {Key: "c", Text: "three"}},
			wantFrom: OptionsFromMetadata,
		},
		{
			name:     "no metadata falls back to the description parser",
			desc:     parsable,
			want:     fromText,
			wantFrom: OptionsFromDescription,
		},
		{
			name:     "metadata without choices falls back to the parser",
			desc:     parsable,
			meta:     `{"stage":"design"}`,
			want:     fromText,
			wantFrom: OptionsFromDescription,
		},
		{name: "one choice is malformed", desc: parsable, meta: `{"choices":[{"text":"alone"}]}`, want: fromText, wantFrom: OptionsFromDescription},
		{name: "an entry without text is malformed", desc: parsable, meta: `{"choices":[{"text":"x"},{"key":"b"}]}`, want: fromText, wantFrom: OptionsFromDescription},
		{name: "choices that are not an array", desc: parsable, meta: `{"choices":"a,b"}`, want: fromText, wantFrom: OptionsFromDescription},
		{name: "entries that are not objects", desc: parsable, meta: `{"choices":["x","y"]}`, want: fromText, wantFrom: OptionsFromDescription},
		{
			name: "more than eight choices is malformed",
			desc: parsable,
			meta: `{"choices":[{"text":"1"},{"text":"2"},{"text":"3"},{"text":"4"},{"text":"5"},{"text":"6"},{"text":"7"},{"text":"8"},{"text":"9"}]}`,
			want: fromText, wantFrom: OptionsFromDescription,
		},
		{name: "free_text suppresses the parse", desc: parsable, meta: `{"free_text":true}`, wantFree: true},
		{name: "free_text false does not", desc: parsable, meta: `{"free_text":false}`, want: fromText, wantFrom: OptionsFromDescription},
		{
			name:     "valid choices win over free_text",
			meta:     `{"free_text":true,"choices":[{"text":"x"},{"text":"y"}]}`,
			want:     []Option{{Key: "a", Text: "x"}, {Key: "b", Text: "y"}},
			wantFrom: OptionsFromMetadata,
		},
		{name: "free_text with malformed choices is free text", desc: parsable, meta: `{"free_text":true,"choices":[{"text":"x"}]}`, wantFree: true},
		{name: "nothing to offer", desc: "Just a question, no options."},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			issue := model.Issue{Description: tt.desc}
			if tt.meta != "" {
				issue.Metadata = json.RawMessage(tt.meta)
			}
			got, from, free := QuestionOptions(issue)
			if !reflect.DeepEqual(got, tt.want) || from != tt.wantFrom || free != tt.wantFree {
				t.Errorf("QuestionOptions = %+v, %q, %v; want %+v, %q, %v", got, from, free, tt.want, tt.wantFrom, tt.wantFree)
			}
		})
	}
}

func TestInboxItemCarriesChoices(t *testing.T) {
	choices := model.Issue{
		ID: "q-meta", Title: "q", Status: model.StatusOpen, Labels: []string{LabelNeedsDecision},
		Description: "Options:\n(a) text a\n(b) text b",
		Metadata:    json.RawMessage(`{"choices":[{"key":"a","text":"meta a"},{"key":"b","text":"meta b","recommended":true}]}`),
	}
	free := model.Issue{
		ID: "q-free", Title: "q", Status: model.StatusOpen, Labels: []string{LabelNeedsDecision},
		Description: "Options:\n(a) text a\n(b) text b", Metadata: json.RawMessage(`{"free_text":true}`),
	}
	items := map[string]InboxItem{}
	for _, it := range BuildInbox([]model.Issue{choices, free}, nil).Items() {
		items[it.ID] = it
	}
	if m := items["q-meta"]; m.OptionsFrom != OptionsFromMetadata || m.FreeText || len(m.Options) != 2 || m.Options[0].Text != "meta a" || !m.Options[1].Recommended {
		t.Errorf("q-meta = %+v", m)
	}
	if f := items["q-free"]; !f.FreeText || f.OptionsFrom != "" || f.Options != nil {
		t.Errorf("q-free = %+v", f)
	}
}
