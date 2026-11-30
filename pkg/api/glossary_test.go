package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Dicklesworthstone/beads_viewer/pkg/loader"
	"github.com/Dicklesworthstone/beads_viewer/pkg/snapshot"
	"github.com/Dicklesworthstone/beads_viewer/pkg/testutil"
)

// stubGlossary is a glossaryLoadFunc that counts its calls and answers from
// fields the test sets between calls.
type stubGlossary struct {
	mu      sync.Mutex
	calls   atomic.Int32
	entries []loader.GlossaryEntry
	err     error
	block   chan struct{} // when set, a call waits for it to close (or ctx)
	paths   []string
}

func (g *stubGlossary) load(ctx context.Context, path string) ([]loader.GlossaryEntry, error) {
	g.calls.Add(1)
	g.mu.Lock()
	g.paths = append(g.paths, path)
	entries, err, block := g.entries, g.err, g.block
	g.mu.Unlock()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return entries, err
}

func (g *stubGlossary) set(entries []loader.GlossaryEntry, err error) {
	g.mu.Lock()
	g.entries, g.err = entries, err
	g.mu.Unlock()
}

// glossaryStore is a store over the fixture tracker whose glossary comes from
// stub (nil keeps the real loader). It is built with newStore, so nothing primes
// the glossary behind the test's back.
func glossaryStore(t *testing.T, stub *stubGlossary) *Store {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	store, err := newStore(ctx, writeGoldenTracker(t), snapshot.LoadOptions{Now: goldenNow}, snapshot.Load,
		func(ctx context.Context, s *snapshot.Snapshot) (*snapshot.Snapshot, error) {
			return s.CompletePhase2(ctx)
		})
	if err != nil {
		cancel()
		t.Fatalf("newStore: %v", err)
	}
	if stub != nil {
		store.glossaryLoad = stub.load
	}
	t.Cleanup(func() { store.Close(); cancel() })
	return store
}

func getGlossary(t *testing.T, h http.Handler, opts ...reqOpt) (*httptest.ResponseRecorder, GlossaryResponse) {
	t.Helper()
	rec := do(h, http.MethodGet, "/api/v1/glossary", append([]reqOpt{withSession()}, opts...)...)
	var body GlossaryResponse
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("not a GlossaryResponse: %v: %q", err, rec.Body.String())
		}
	}
	return rec, body
}

// expire makes the cached glossary older than the TTL, so the next request refetches.
func expire(store *Store) {
	st := *store.gl.Load()
	st.FetchedAt = time.Now().Add(-time.Hour)
	store.gl.Store(&st)
}

var testGlossary = []loader.GlossaryEntry{
	{Term: "Lifeline", Definition: "A **lifeline** is a rope."},
	{Term: "ADR", Definition: "Architecture decision record"},
}

func TestGlossaryEndpoint(t *testing.T) {
	stub := &stubGlossary{entries: testGlossary}
	store := glossaryStore(t, stub)
	h := newTestHandler(t, func(c *Config) { c.Store = store })

	rec, body := getGlossary(t, h)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	if !body.Available || len(body.Terms) != 2 || body.Terms[0] != (GlossaryTerm{Term: "Lifeline", Definition: "A **lifeline** is a rope."}) || body.RefreshError != "" {
		t.Fatalf("body = %+v", body)
	}
	etag := rec.Header().Get("ETag")
	if !strings.HasPrefix(etag, `"gl-`) || len(etag) != len(`"gl-`)+16+1 {
		t.Fatalf("ETag = %q, want \"gl-<16 hex>\"", etag)
	}

	t.Run("If-None-Match gives 304", func(t *testing.T) {
		rec := do(h, http.MethodGet, "/api/v1/glossary", withSession(), func(r *http.Request) { r.Header.Set("If-None-Match", etag) })
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 || rec.Header().Get("ETag") != etag {
			t.Fatalf("status = %d, body %q, etag %q", rec.Code, rec.Body.String(), rec.Header().Get("ETag"))
		}
	})

	t.Run("HEAD", func(t *testing.T) {
		rec := do(h, http.MethodHead, "/api/v1/glossary", withSession())
		if rec.Code != http.StatusOK || rec.Header().Get("ETag") != etag {
			t.Fatalf("status = %d, etag %q", rec.Code, rec.Header().Get("ETag"))
		}
	})

	t.Run("other methods are 405", func(t *testing.T) {
		for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodPatch} {
			rec := do(h, method, "/api/v1/glossary", withSession(), withOrigin(localOrigin))
			if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET, HEAD" {
				t.Fatalf("%s: status = %d, Allow %q", method, rec.Code, rec.Header().Get("Allow"))
			}
			if e := decodeError(t, rec); e.Code != "method_not_allowed" {
				t.Fatalf("%s: code = %q", method, e.Code)
			}
		}
	})

	t.Run("needs a session", func(t *testing.T) {
		if rec := do(h, http.MethodGet, "/api/v1/glossary"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d", rec.Code)
		}
	})

	t.Run("a changed glossary changes the ETag", func(t *testing.T) {
		stub.set(append([]loader.GlossaryEntry{}, testGlossary[0]), nil)
		expire(store)
		rec, body := getGlossary(t, h, func(r *http.Request) { r.Header.Set("If-None-Match", etag) })
		if rec.Code != http.StatusOK || len(body.Terms) != 1 || rec.Header().Get("ETag") == etag {
			t.Fatalf("status = %d, terms = %d, etag %q", rec.Code, len(body.Terms), rec.Header().Get("ETag"))
		}
	})
}

func TestGlossaryWithoutStoreIsNotReady(t *testing.T) {
	h := newTestHandler(t, nil)
	rec := do(h, http.MethodGet, "/api/v1/glossary", withSession())
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d", rec.Code)
	}
	if e := decodeError(t, rec); e.Code != "not_ready" {
		t.Fatalf("code = %q", e.Code)
	}
}

func TestGlossaryUnavailableSources(t *testing.T) {
	t.Run("a non-bd source with the real loader", func(t *testing.T) {
		store := glossaryStore(t, nil) // the fixture is .beads/beads.jsonl, not a bd export
		h := newTestHandler(t, func(c *Config) { c.Store = store })
		rec, body := getGlossary(t, h)
		if rec.Code != http.StatusOK || body.Available || body.RefreshError != "" {
			t.Fatalf("status = %d, body = %+v", rec.Code, body)
		}
		if !strings.Contains(rec.Body.String(), `"terms":[]`) {
			t.Fatalf("terms must be an empty array, got %s", rec.Body.String())
		}
	})

	t.Run("an old bd", func(t *testing.T) {
		stub := &stubGlossary{err: loader.ErrGlossaryUnsupported}
		h := newTestHandler(t, func(c *Config) { c.Store = glossaryStore(t, stub) })
		rec, body := getGlossary(t, h)
		if rec.Code != http.StatusOK || body.Available || body.RefreshError != "" || !strings.Contains(rec.Body.String(), `"terms":[]`) {
			t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
		}
	})
}

func TestGlossaryCacheAndSingleFlight(t *testing.T) {
	stub := &stubGlossary{entries: testGlossary, block: make(chan struct{})}
	store := glossaryStore(t, stub)
	h := newTestHandler(t, func(c *Config) { c.Store = store })

	// Many requests at once run one bd.
	var wg sync.WaitGroup
	codes := make(chan int, 8)
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec, body := getGlossary(t, h)
			if !body.Available || len(body.Terms) != 2 {
				t.Errorf("body = %+v", body)
			}
			codes <- rec.Code
		}()
	}
	deadline := time.Now().Add(5 * time.Second)
	for stub.calls.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond) // let the others queue behind the first
	close(stub.block)
	wg.Wait()
	close(codes)
	for code := range codes {
		if code != http.StatusOK {
			t.Fatalf("status = %d", code)
		}
	}
	if n := stub.calls.Load(); n != 1 {
		t.Fatalf("bd ran %d times for concurrent requests, want 1", n)
	}

	// Within the TTL nothing runs again.
	getGlossary(t, h)
	if n := stub.calls.Load(); n != 1 {
		t.Fatalf("bd ran %d times within the TTL, want 1", n)
	}

	// Past the TTL the next request refetches.
	expire(store)
	getGlossary(t, h)
	if n := stub.calls.Load(); n != 2 {
		t.Fatalf("bd ran %d times after the TTL, want 2", n)
	}

	stub.mu.Lock()
	defer stub.mu.Unlock()
	for _, p := range stub.paths {
		if p != store.path {
			t.Fatalf("glossary loaded for %q, want the store's source %q", p, store.path)
		}
	}
}

func TestGlossaryFailureKeepsLastGood(t *testing.T) {
	stub := &stubGlossary{entries: testGlossary}
	store := glossaryStore(t, stub)
	h := newTestHandler(t, func(c *Config) { c.Store = store })

	rec, good := getGlossary(t, h)
	goodTag := rec.Header().Get("ETag")
	if !good.Available || len(good.Terms) != 2 {
		t.Fatalf("first body = %+v", good)
	}

	stub.set(nil, errors.New("bd exploded"))
	expire(store)
	rec, failed := getGlossary(t, h)
	if rec.Code != http.StatusOK || !failed.Available || len(failed.Terms) != 2 || failed.RefreshError != "bd exploded" {
		t.Fatalf("after a failure: status = %d, body = %+v", rec.Code, failed)
	}
	failTag := rec.Header().Get("ETag")
	if failTag == goodTag {
		t.Fatal("the ETag must change with refresh_error, or a 304 would hide it")
	}

	// A failure is a fetch: it is not retried until the TTL passes.
	calls := stub.calls.Load()
	getGlossary(t, h)
	if stub.calls.Load() != calls {
		t.Fatal("a failed refresh was retried within the TTL")
	}

	// Recovery clears the error.
	stub.set(testGlossary[:1], nil)
	expire(store)
	_, recovered := getGlossary(t, h)
	if !recovered.Available || len(recovered.Terms) != 1 || recovered.RefreshError != "" {
		t.Fatalf("after recovery: %+v", recovered)
	}
}

func TestGlossaryFirstFailureIsUnavailableWithError(t *testing.T) {
	stub := &stubGlossary{err: errors.New("bd binary not found in PATH")}
	h := newTestHandler(t, func(c *Config) { c.Store = glossaryStore(t, stub) })
	rec, body := getGlossary(t, h)
	if rec.Code != http.StatusOK || body.Available || body.RefreshError == "" || !strings.Contains(rec.Body.String(), `"terms":[]`) {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
}

// Startup must not wait for bd: priming runs in the background, and Close
// cancels a refresh that is still running.
func TestGlossaryPrimingDoesNotBlockStartup(t *testing.T) {
	stub := &stubGlossary{entries: testGlossary, block: make(chan struct{})} // never released
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	store, err := newStore(ctx, writeGoldenTracker(t), snapshot.LoadOptions{Now: goldenNow}, snapshot.Load,
		func(ctx context.Context, s *snapshot.Snapshot) (*snapshot.Snapshot, error) {
			return s.CompletePhase2(ctx)
		})
	if err != nil {
		t.Fatal(err)
	}
	store.glossaryLoad = stub.load

	started := time.Now()
	store.primeGlossary()
	if d := time.Since(started); d > time.Second {
		t.Fatalf("primeGlossary blocked for %v", d)
	}
	deadline := time.Now().Add(5 * time.Second)
	for stub.calls.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if stub.calls.Load() != 1 {
		t.Fatal("priming did not start a fetch")
	}

	closed := make(chan struct{})
	go func() { store.Close(); close(closed) }()
	select {
	case <-closed:
	case <-time.After(10 * time.Second):
		t.Fatal("Close waited on a hung glossary fetch")
	}
	if st := store.gl.Load(); st != nil {
		t.Fatalf("a cancelled fetch must record nothing, got %+v", st)
	}
}

func TestGoldenGlossary(t *testing.T) {
	stub := &stubGlossary{entries: []loader.GlossaryEntry{
		{Term: "ADR", Definition: "Architecture decision record. See [the ADR](docs/adr/0001-gui-architecture.md)."},
		{Term: "Lifeline", Definition: "A **lifeline** keeps a lease alive.\n\nSecond paragraph."},
	}}
	h := newTestHandler(t, func(c *Config) { c.Store = glossaryStore(t, stub) })
	rec := do(h, http.MethodGet, "/api/v1/glossary", withSession())
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var v any
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	testutil.NewGoldenFile(t, goldenDir, "glossary.json").AssertJSON(v)
}
