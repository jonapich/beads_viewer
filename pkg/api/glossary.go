package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/loader"
)

// glossaryTTL is how long a fetched glossary is served before the next request
// runs `bd glossary list` again. The glossary lives in bd's database, not in
// issues.jsonl, so the store's file watcher never sees an edit (beads-xwk).
const glossaryTTL = 2 * time.Second

// glossaryState is one immutable fetch result.
type glossaryState struct {
	Entries   []loader.GlossaryEntry
	Available bool
	ETag      string
	FetchedAt time.Time
	// Err is the last failed refresh; Entries and Available are the last good ones.
	Err string
}

type glossaryLoadFunc func(ctx context.Context, sourcePath string) ([]loader.GlossaryEntry, error)

// primeGlossary fetches the glossary in the background, so the first request
// does not wait for bd and startup is not slowed. It stops with the store.
func (s *Store) primeGlossary() {
	s.glwg.Add(1)
	go func() {
		defer s.glwg.Done()
		s.glossary(s.ctx)
	}()
}

// glossary returns the glossary state, refreshing it when it is older than the
// TTL. One bd runs at a time: callers that arrive meanwhile wait for it and then
// reuse its result. A failed refresh keeps the last good entries and records the
// error; it still counts as a fetch, so a broken bd is retried once per TTL, not
// once per request. ctx only bounds the wait: the refresh itself runs under the
// store's context, so a client that leaves cannot turn into a failed refresh.
func (s *Store) glossary(ctx context.Context) *glossaryState {
	if st := s.gl.Load(); st != nil && s.glossaryFresh(st) {
		return st
	}
	select {
	case s.glSem <- struct{}{}:
		defer func() { <-s.glSem }()
	case <-ctx.Done():
		return s.gl.Load()
	}
	if st := s.gl.Load(); st != nil && s.glossaryFresh(st) {
		return st // another request refreshed it while this one waited
	}
	if s.ctx.Err() != nil {
		return s.gl.Load()
	}

	next := &glossaryState{}
	if prev := s.gl.Load(); prev != nil {
		*next = *prev
	}
	entries, err := s.glossaryLoad(s.ctx, s.path)
	switch {
	case err == nil:
		next.Entries, next.Available, next.Err = entries, true, ""
	case errors.Is(err, loader.ErrGlossaryUnsupported):
		next.Entries, next.Available, next.Err = nil, false, ""
	case s.ctx.Err() != nil:
		return s.gl.Load() // shutting down; the failure is the cancellation
	default:
		next.Err = err.Error()
	}
	next.FetchedAt = time.Now()
	next.ETag = glossaryETag(glossaryBody(next))
	s.gl.Store(next)
	return next
}

func (s *Store) glossaryFresh(st *glossaryState) bool {
	return time.Since(st.FetchedAt) < s.glTTL
}

// glossaryBody is the response for st. A nil state (the store is closing before
// anything was fetched) is an unavailable glossary.
func glossaryBody(st *glossaryState) GlossaryResponse {
	body := GlossaryResponse{Terms: []GlossaryTerm{}}
	if st == nil {
		return body
	}
	body.Available = st.Available
	body.RefreshError = st.Err
	for _, e := range st.Entries {
		body.Terms = append(body.Terms, GlossaryTerm{Term: e.Term, Definition: e.Definition})
	}
	return body
}

// glossaryETag is "gl-<first 16 hex of sha256(body)>". The body includes the
// refresh error, so a client never keeps a stale error behind a 304.
func glossaryETag(body GlossaryResponse) string {
	data, _ := json.Marshal(body)
	sum := sha256.Sum256(data)
	return `"gl-` + hex.EncodeToString(sum[:8]) + `"`
}

// handleGlossary is GET /api/v1/glossary: the project's glossary terms, pulled
// from bd on demand (see Store.glossary). It does not need a loaded snapshot.
func (s *server) handleGlossary(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "use GET")
		return
	}
	if s.cfg.Store == nil {
		writeError(w, http.StatusServiceUnavailable, "not_ready", "no tracker data is loaded")
		return
	}
	st := s.cfg.Store.glossary(r.Context())
	body := glossaryBody(st)
	etag := `"gl-none"`
	if st != nil {
		etag = st.ETag
	}
	writeViewTagged(w, r, etag, func() any { return body })
}
