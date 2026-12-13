package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"

	flag "github.com/spf13/pflag"

	"github.com/Dicklesworthstone/beads_viewer/pkg/api"
	"github.com/Dicklesworthstone/beads_viewer/pkg/export"
	"github.com/Dicklesworthstone/beads_viewer/pkg/recipe"
	"github.com/Dicklesworthstone/beads_viewer/pkg/snapshot"
	"github.com/Dicklesworthstone/beads_viewer/pkg/version"
	"github.com/Dicklesworthstone/beads_viewer/web"
)

// viteDevURL is where `npm --prefix web run dev` serves the frontend; it is
// the origin --serve-dev lets talk to the API (see pkg/api).
const viteDevURL = "http://localhost:5173"

// serveOptions are the resolved `bv serve` settings.
type serveOptions struct {
	Port   int  // 0 = kernel-chosen
	NoOpen bool // never open a browser
	Dev    bool // API only; frontend comes from the Vite dev server
	// AllowDirs are the extra directories GET /api/v1/file may serve from, besides the
	// tracker's project directory (see serveAllowDirs).
	AllowDirs []string

	// BeadsPath is the single tracker file or database to serve. Empty serves
	// no data: the data endpoints answer 503 not_ready.
	BeadsPath  string
	ProjectDir string         // project root for .bv/ config; empty derives it from BeadsPath
	Recipe     *recipe.Recipe // optional recipe deriving the issue view

	// Stdout receives the startup banner; nil means os.Stdout.
	Stdout io.Writer
	// Open launches the browser; nil means export.OpenInBrowser, which honours
	// BV_NO_BROWSER and BV_TEST_MODE.
	Open func(url string) error
	// ReleaseSignals is called once shutdown reaches the tracker, before
	// waiting for a write in flight. runServe passes the signal context's stop,
	// which restores the default Ctrl+C handling so a second Ctrl+C quits at
	// once. Nil means nothing to release.
	ReleaseSignals func()
}

// serveModifierRules ties the --serve-* modifiers to --serve.
func serveModifierRules() []modifierFlagRule {
	return []modifierFlagRule{
		{modifier: "serve-port", requires: []string{"serve"}},
		{modifier: "serve-no-open", requires: []string{"serve"}},
		{modifier: "serve-dev", requires: []string{"serve"}},
		{modifier: "serve-allow", requires: []string{"serve"}},
	}
}

// serveExclusiveFlags are the other headless modes --serve cannot be combined
// with. The robot commands are covered by the primary command groups.
var serveExclusiveFlags = []string{
	"pages", "export-pages", "preview-pages", "export", "export-md", "export-graph",
	"hooks-info", "priority-brief", "agent-brief", "emit-script", "diff-since",
	"debug-render", "profile-startup", "init-drift", "save-baseline", "baseline-info",
	"check-drift", "feedback-accept", "feedback-ignore", "feedback-reset", "feedback-show",
	// The GUI serves one whole tracker; these select other sources or scope
	// the session, and are not supported yet.
	"workspace", "as-of", "label", "repo",
}

// serveAllowDirs merges the --serve-allow values with a BV_SERVE_ALLOW path list
// (OS list separator), dropping blanks and duplicates, keeping the order. A flag
// value is relative to the working directory as usual; a relative entry in the
// environment variable, which is set once and read from anywhere, would mean a
// different directory each time, so it is reported to warn and skipped.
func serveAllowDirs(flagValues []string, envList string, warn func(string)) []string {
	var out []string
	add := func(d string) {
		d = strings.TrimSpace(d)
		if d != "" && !slices.Contains(out, d) {
			out = append(out, d)
		}
	}
	for _, d := range flagValues {
		add(d)
	}
	for _, d := range filepath.SplitList(envList) {
		if d = strings.TrimSpace(d); d != "" && !filepath.IsAbs(d) {
			warn(fmt.Sprintf("bv serve: ignoring BV_SERVE_ALLOW entry %q: it is not an absolute path", d))
			continue
		}
		add(d)
	}
	return out
}

// validateServeFlags rejects an out-of-range --serve-port and --serve combined
// with another headless mode.
func validateServeFlags(flags *flag.FlagSet) error {
	if !isFlagActive(flags, "serve") {
		return nil
	}
	if port, err := flags.GetInt("serve-port"); err == nil && (port < 0 || port > 65535) {
		return fmt.Errorf("--serve-port %d is out of range (0-65535)", port)
	}
	for _, name := range serveExclusiveFlags {
		if f := flags.Lookup(name); f != nil && f.Changed && isFlagActive(flags, name) {
			return fmt.Errorf("--serve cannot be combined with --%s", name)
		}
	}
	return nil
}

// runServe runs the GUI server until SIGINT/SIGTERM.
func runServe(opts serveOptions) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	opts.ReleaseSignals = stop
	return serveGUI(ctx, opts)
}

// shutdownStore is the part of *api.Store that closeStore uses.
type shutdownStore interface {
	WriteInFlight() bool
	Close()
}

// announceShutdown is the first half of closing the store: say that a tracker
// write in flight is being waited for (instead of hanging silently), then give
// the signal handling back. With the notify context still active a second
// Ctrl+C would be swallowed; released, the default handler ends the process at
// once. serveGUI runs it the moment the first Ctrl+C cancels its context, not
// after the HTTP server has drained.
func announceShutdown(store shutdownStore, out io.Writer, release func()) {
	if store.WriteInFlight() {
		fmt.Fprintln(out, "Waiting for a tracker write to finish... (press Ctrl+C again to quit now, which may leave the write incomplete)")
	}
	if release != nil {
		release()
	}
}

// closeStore closes the store at shutdown. Close waits for a tracker write in
// flight (writes are uncancellable: bd must not be cut off halfway through a
// multi-step dispute), up to the 30 s write timeout, after announceShutdown.
func closeStore(store shutdownStore, out io.Writer, release func()) {
	announceShutdown(store, out, release)
	store.Close()
}

// serveGUI binds 127.0.0.1, prints the sign-in URL (it carries the per-run
// token), optionally opens the browser, and serves until ctx is cancelled.
func serveGUI(ctx context.Context, opts serveOptions) error {
	out := opts.Stdout
	if out == nil {
		out = os.Stdout
	}
	open := opts.Open
	if open == nil {
		open = export.OpenInBrowser
	}
	if opts.Port < 0 || opts.Port > 65535 {
		return fmt.Errorf("--serve-port %d is out of range (0-65535)", opts.Port)
	}

	// Load the tracker before binding, so a bad tracker fails fast and holds no
	// port. ctx bounds the store's background analysis: Ctrl+C cancels it.
	var store *api.Store
	closeTracker := func() {}
	if opts.BeadsPath != "" {
		fmt.Fprintf(os.Stderr, "Loading %s...\n", opts.BeadsPath)
		var err error
		store, err = api.NewStore(ctx, opts.BeadsPath, snapshot.LoadOptions{
			Recipe:     opts.Recipe,
			ProjectDir: opts.ProjectDir,
		})
		if err != nil {
			return fmt.Errorf("load %s: %w", opts.BeadsPath, err)
		}
		// The announcement and the signal release run once, as soon as ctx is
		// cancelled: api.Serve drains for up to its shutdown timeout after that,
		// and a second Ctrl+C in that window must not be swallowed. closeTracker
		// reaches them too (once) for the paths where ctx is never cancelled.
		announce := sync.OnceFunc(func() { announceShutdown(store, out, opts.ReleaseSignals) })
		serveEnded := make(chan struct{})
		defer close(serveEnded)
		go func() {
			select {
			case <-ctx.Done():
				announce()
			case <-serveEnded:
			}
		}()
		closeTracker = sync.OnceFunc(func() {
			announce()
			store.Close()
		})
		defer closeTracker()
		// Live updates are best effort, as in the TUI: without a watcher the
		// GUI serves what it loaded and polls meta.
		if err := store.StartWatching(); err != nil {
			fmt.Fprintf(os.Stderr, "Live updates are off: %v\n", err)
		}
	}

	// Loopback only, never 0.0.0.0. Port 0 lets the kernel pick a free port;
	// FindAvailablePort's probe-then-listen would race.
	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(opts.Port)))
	if err != nil {
		return fmt.Errorf("listen on 127.0.0.1:%d: %w", opts.Port, err)
	}
	port := ln.Addr().(*net.TCPAddr).Port

	token, err := api.NewToken()
	if err != nil {
		_ = ln.Close()
		return err
	}
	cfg := api.Config{Port: port, Token: token, Version: version.Version, Dev: opts.Dev, Store: store}
	if opts.BeadsPath != "" {
		// The pipeline's stall line is the workspace's lease.ttl (else 60m), read once.
		cfg.StaleAfter, _ = resolveStaleAfter(ctx, "", opts.BeadsPath)
	}
	// Local files: the tracker's project directory, which relative paths in bead text resolve
	// against, plus the directories the user allowed.
	if store != nil && store.ProjectDir() != "" {
		cfg.FileBase = store.ProjectDir()
		cfg.FileRoots = append(cfg.FileRoots, store.ProjectDir())
	}
	cfg.FileRoots = append(cfg.FileRoots, opts.AllowDirs...)
	if !opts.Dev {
		cfg.Assets = web.FS
	}
	handler, err := api.NewHandler(cfg)
	if err != nil {
		_ = ln.Close()
		return err
	}

	base := "http://127.0.0.1:" + strconv.Itoa(port)
	signIn := base + "/auth?token=" + token
	if opts.Dev {
		fmt.Fprintf(out, "bv serve (dev): API on %s, frontend not embedded.\n", base)
		fmt.Fprintln(out, "Run `npm --prefix web run dev`, then sign in through the Vite server")
		fmt.Fprintln(out, "(this URL contains the access token for this run; keep it private):")
		fmt.Fprintln(out, viteDevURL+"/auth?token="+token)
	} else {
		fmt.Fprintf(out, "bv serve: GUI on %s (127.0.0.1 only).\n", base)
		fmt.Fprintln(out, "Sign-in URL (contains the access token for this run; keep it private):")
		fmt.Fprintln(out, signIn)
	}
	fmt.Fprintln(out, "Press Ctrl+C to stop.")

	// In dev mode the page worth opening is Vite's, not this API-only server.
	if !opts.NoOpen && !opts.Dev {
		if err := open(signIn); err != nil {
			fmt.Fprintf(os.Stderr, "Could not open browser: %v\n", err)
		}
	}

	if err := api.Serve(ctx, ln, handler); err != nil {
		return err
	}
	// Close the tracker before the final notice, so a wait for a write in
	// flight is announced before "stopped" rather than after it.
	closeTracker()
	fmt.Fprintln(out, "bv serve stopped.")
	return nil
}
