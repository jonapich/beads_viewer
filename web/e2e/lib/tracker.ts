import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv } from "./env";

/** The roles of the fixture tracker, each mapped to the id bd gave it. A test that mutates owns one. */
export interface Manifest {
  /** "Checkout redesign": epic with three children. */
  epic: string;
  /** "Cart model": child of the epic; blocks payform. */
  cart: string;
  /** "Payment form": feature P1, assignee Alice, two comments, blocked by cart. */
  payform: string;
  /** "Order summary": child of the epic. Its description names the glossary terms (GLOSSARY_DESCRIPTION). */
  summary: string;
  /** "Cross references": P4 task whose description names summary in plain text and in a code span, and an id the tracker lacks (refsDescription). Never written. */
  refs: string;
  /** "Tax rounding off by a cent": standalone bug P2; the priority target. */
  bug: string;
  /** "Old closed task": closed; hidden by the default state filter. */
  oldtask: string;
  /** "Ship the cart": closed and awaiting sign-off; the approve target. */
  signoff: string;
  /** "Pick a payment provider": needs-decision with options A to C; the answer target. */
  decision: string;
  /** "Edit target": the inline-edit target. */
  edit: string;
  /** "Conflict target": the 409 target. */
  conflict: string;
  /** "Live target": changed from outside while the page is open. */
  live: string;
  /** "Desk question one" and "Desk question two": needs-decision; the agent desk answer flow owns them. */
  deskA: string;
  deskB: string;
  /** "Desk design question": needs-design with no mock attached; the desk must still let the user answer it. */
  deskDesign: string;
  /** "Desk spec question": needs-spec; the only row of the desk Spec tab (the Skip-on-the-last-row target). It carries a typed capture link to .beads/captures/e2e/one.png with the note CAPTURE_NOTE (never written). */
  deskSpec: string;
  /** "Desk playtest question" and "Desk playtest two": needs-playtest; the Playtest tab's two rows (A is the answer target, both the Skip targets). */
  deskPlaytest: string;
  deskPlaytestB: string;
  /**
   * The ready and waiting questions of the Design and Playtest tabs (beads-hbq.6). deskDesignReady has a mock link
   * (the "Open mock" target, never written); deskDesignWait waits on a mock (--wait-on, with a note; never written).
   * deskPlaytestWait waits on a build and is the one the clear-the-wait test writes (a bd link add of kind build).
   * deskPlaytest carries a build link that is a path (shown to copy), deskPlaytestB one that is a URL (opened).
   */
  deskDesignReady: string;
  deskDesignWait: string;
  deskPlaytestWait: string;
  /**
   * "Desk deferred question": a needs-playtest question the user already set aside (bd defer, for 30 days, with a
   * reason; defer_reason metadata as bv records it). It sits in the Playtest tab's Deferred section, is in no count
   * and is never written (the Defer flows use deskDesignReady and put it back).
   */
  deskDeferred: string;
  /** "Desk sign-off target": closed and awaiting sign-off; the desk approve target. */
  deskSignoff: string;
  /** "Claimed target": claimed, stage code; the only row of the desk Pipeline tab. */
  claimed: string;
  /** "Sliced target": carries slice_outcome metadata; the only row of the desk Metrics tab. */
  sliced: string;
  /** "Captured target": closed sign-off whose description, captures and where-to-see name files under .beads/captures/e2e/ (the files exist in the writable tracker only). */
  captured: string;
  /**
   * The approval gate (beads-c3r.4): beads created while approval.required was on, so they are pending
   * the user's approval. apEpic is an ordinary epic (created before the toggle), apA and apB its pending
   * children (the approve-all target), apOne and apReject pending beads with no epic (the approve and
   * reject targets), apEpic2 with apC and apD another epic for the approve-all failure mock (never written).
   */
  apEpic: string;
  apA: string;
  apB: string;
  apOne: string;
  apReject: string;
  /** A pending bead with no epic: the request-changes target (beads-cij). */
  apRevise: string;
  /** A pending bead with no epic: the "Request changes, wait for a capture" target (beads-zun.9); it is back in the queue once the test links a capture. */
  apWait: string;
  apEpic2: string;
  apC: string;
  apD: string;
}

export const TITLES: Record<keyof Manifest, string> = {
  epic: "Checkout redesign",
  cart: "Cart model",
  payform: "Payment form",
  summary: "Order summary",
  refs: "Cross references",
  bug: "Tax rounding off by a cent",
  oldtask: "Old closed task",
  signoff: "Ship the cart",
  decision: "Pick a payment provider",
  edit: "Edit target",
  conflict: "Conflict target",
  live: "Live target",
  deskA: "Desk question one",
  deskB: "Desk question two",
  deskDesign: "Desk design question",
  deskSpec: "Desk spec question",
  deskPlaytest: "Desk playtest question",
  deskPlaytestB: "Desk playtest two",
  deskDesignReady: "Desk design with a mock",
  deskDesignWait: "Desk design waiting on a mock",
  deskPlaytestWait: "Desk playtest waiting on a build",
  deskDeferred: "Desk deferred question",
  deskSignoff: "Desk sign-off target",
  claimed: "Claimed target",
  sliced: "Sliced target",
  captured: "Captured target",
  apEpic: "Approval epic",
  apA: "Approval child A",
  apB: "Approval child B",
  apOne: "Approval target",
  apReject: "Approval reject target",
  apRevise: "Approval revise target",
  apWait: "Approval wait target",
  apEpic2: "Approval epic two",
  apC: "Approval child C",
  apD: "Approval child D",
};

/** A 10x10 PNG: small, but a real image the browser decodes (naturalWidth 10). */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
  "base64",
);
/** A 16x16, 0.2 s red VP8 WebM clip (574 bytes) the browser decodes, so a video thumbnail and the lightbox <video> render. */
const WEBM = Buffer.from(
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIOEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggH47AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAaQAAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIHhrChLd4nhecgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QL68IA4JCwgRC6gRCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAyc3PVY8CLY8WIHhrChLd4nhdnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAyIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDAuMjAwMDAwMDAwAB9DtnXC54EAo72BAACA8AIAnQEqEAAQAABHCIWFiIWEiAICAnWqA/gD+gINTRgA/v1u8//jmTcwxP+Obf/xYTwOKMj/8VEAHFO7a5G7j7OBALeK94EB8YIBsfCBAw==",
  "base64",
);
const PDF =
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";

/**
 * The description of the "Order summary" bead (beads-xwk.4): the glossary term Lifeline in plain text and in a code span, and Moonbeam,
 * a term the glossary test adds itself. Both words are used nowhere else in the fixture.
 */
export const GLOSSARY_DESCRIPTION = "The lifeline keeps a lease alive; written as `lifeline` in a code span it stays plain. A moonbeam is added to the glossary by the test.";

/**
 * The description of the "Cross references" bead (beads-d3j): the summary bead's id in plain text and in a code span, and an id in the same
 * project that does not exist. Built after the bead is created, because it embeds ids bd generated.
 */
export const refsDescription = (summary: string, prefix: string): string =>
  `Read ${summary} first; the same id in a code span: ` + "`" + summary + "`" + `. And ${prefix}-zzzzz, which the tracker does not have.`;

/** The id prefix of the fixture tracker (`bd init --prefix`). */
export const ID_PREFIX = "e2e";

/** The files the "Captured target" bead names, relative to the tracker directory. */
export const CAPTURE_DIR = ".beads/captures/e2e";

/** The note of the capture link on deskSpec (beads-ru1): shown as the caption under the thumbnail. */
export const CAPTURE_NOTE = "cart";

const CAPTURED_DESCRIPTION = [
  "Shots of the cart: ![first](.beads/captures/e2e/one.png) and ![second](.beads/captures/e2e/two.png).",
  "",
  "A bare path .beads/captures/e2e/one.png, a code span `.beads/captures/e2e/two.png`, a [missing one](.beads/captures/e2e/missing.png) and a remote ![tracker](https://example.invalid/pixel.png) image.",
  "",
  "A clip: ![clip](.beads/captures/e2e/clip.webm)",
].join("\n");

const CAPTURED_SIGNOFF = JSON.stringify({
  what_changed: ["Captured the cart."],
  captures: [".beads/captures/e2e/one.png", ".beads/captures/e2e/two.png", "C:\\Windows\\win.ini", ".beads/captures/e2e/missing.png"],
  where_to_see: ["Open .beads/captures/e2e/one.png or the manual .beads/captures/e2e/doc.pdf"],
});

/** Runs bd in `dir` and returns stdout. Throws (with bd's output in the message) on a non-zero exit. */
export function bd(bdExe: string, dir: string, ...args: string[]): string {
  try {
    return execFileSync(bdExe, args, {
      cwd: dir,
      env: childEnv(bdExe),
      encoding: "utf8",
      windowsHide: true,
      timeout: 120_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string };
    throw new Error(`bd ${args.join(" ")} failed in ${dir}: ${err.message}\n${err.stdout ?? ""}\n${err.stderr ?? ""}`);
  }
}

/** bd's JSON output, skipping any log line before the first brace or bracket. */
export function parseJson<T>(out: string): T {
  const start = out.search(/[[{]/);
  if (start < 0) throw new Error(`no JSON in bd output: ${out}`);
  return JSON.parse(out.slice(start)) as T;
}

export function bdJson<T>(bdExe: string, dir: string, ...args: string[]): T {
  return parseJson<T>(bd(bdExe, dir, ...args));
}

export interface BdIssue {
  id: string;
  title: string;
  status: string;
  priority: number;
  labels?: string[];
}

/** `bd show <id> --json` (an array of one). */
export function bdShow(bdExe: string, dir: string, id: string): BdIssue {
  const list = bdJson<BdIssue[]>(bdExe, dir, "show", id, "--json");
  const issue = list[0];
  if (!issue) throw new Error(`bd show ${id} returned nothing`);
  return issue;
}

/** Writes the tracker's JSONL (the file bv watches). bd's own auto-export is off in the fixture. */
export function exportJsonl(bdExe: string, dir: string): string {
  const out = join(dir, ".beads", "issues.jsonl");
  bd(bdExe, dir, "export", "-o", out);
  return out;
}

const SIGNOFF_COMMENT = JSON.stringify({
  what_changed: ["Cart now persists across sessions."],
  calls_made: [{ call: "Keep carts 30 days", alternative: "7 days", why: "Matches the marketing emails" }],
  removed_or_renamed: ["Nothing."],
  where_to_see: ["The cart page"],
});

const DECISION_DESCRIPTION = [
  "We must choose a provider before the payment form can ship.",
  "",
  "Question: Which provider should we integrate first?",
  "",
  "A (recommended): Stripe: best docs, saved cards",
  "B: Adyen: lower fees at scale",
  "C: Braintree: already in the legacy stack",
].join("\n");

const DESK_DESCRIPTION = (question: string): string =>
  [question, "", `Question: ${question}`, "", "A (recommended): Go ahead", "B: Hold off"].join("\n");

const DESK_DESIGN_DESCRIPTION = [
  "Which receipt layout do we ship?",
  "",
  "Question: Which receipt layout do we ship?",
  "",
  "Next artifact: an HTML mock of both layouts.",
  "",
  "A (recommended): Compact",
  "B: Detailed",
].join("\n");

/** Longer than the pane's old six-line clamp: the Approval tab shows it in full. */
const AP_DESCRIPTION = [
  "Add a saved-cards screen to the account page.",
  "",
  "Scope:",
  "- list the saved cards",
  "- remove a card",
  "- set a default card",
  "- show the expiry date",
  "",
  "Out of scope: adding a card (that is the payment form).",
].join("\n");

const SLICE_METADATA = JSON.stringify({
  slice_outcome: "committed",
  review_rounds: 1,
  test_runs: 3,
  test_red_runs: 1,
  slice_wall_minutes: 20,
  coder_tokens: 12000,
  reviewer_tokens: 3000,
  other_agent_tokens: 0,
});

/**
 * Creates the fixture tracker in `dir` (a git repo, with an embedded-Dolt bd database) and exports
 * it. Returns the role -> id manifest. ~25 bd calls.
 */
export function buildFixture(bdExe: string, dir: string): Manifest {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: dir, env: childEnv(bdExe), windowsHide: true, stdio: "ignore" });
  bd(bdExe, dir, "init", "--non-interactive", "--skip-hooks", "--prefix", ID_PREFIX);
  // bv watches only the JSONL file; the tests export it explicitly, never wait for bd's throttled auto-export.
  bd(bdExe, dir, "config", "set", "export.auto", "false");

  bd(bdExe, dir, "glossary", "set", "Lifeline", "A **lifeline** keeps a lease alive.");

  const create = (title: string, ...args: string[]): string => bdJson<{ id: string }>(bdExe, dir, "create", "--json", title, ...args).id;

  const epic = create(TITLES.epic, "--type", "epic", "--priority", "1", "--description", "Redesign the checkout so a returning customer pays in two clicks.");
  const cart = create(TITLES.cart, "--type", "task", "--parent", epic);
  const payform = create(TITLES.payform, "--type", "feature", "--priority", "1", "--parent", epic, "--assignee", "Alice");
  const summary = create(TITLES.summary, "--type", "task", "--parent", epic, "--description", GLOSSARY_DESCRIPTION);
  const refs = create(TITLES.refs, "--type", "task", "--priority", "4");
  bd(bdExe, dir, "update", refs, "--description", refsDescription(summary, ID_PREFIX));
  const bug = create(TITLES.bug, "--type", "bug", "--priority", "2");
  const oldtask = create(TITLES.oldtask, "--type", "task");
  const signoff = create(TITLES.signoff, "--type", "task", "--label", "needs-signoff");
  const decision = create(TITLES.decision, "--type", "task", "--label", "needs-decision", "--description", DECISION_DESCRIPTION);
  const edit = create(TITLES.edit, "--type", "task");
  const conflict = create(TITLES.conflict, "--type", "task");
  const live = create(TITLES.live, "--type", "task");

  // The agent desk (beads-c2o.11): its own beads, so the answer and approve flows there do not race the ones above.
  const deskA = create(TITLES.deskA, "--type", "task", "--label", "needs-decision", "--description", DESK_DESCRIPTION("Ship the beta this week?"));
  const deskB = create(TITLES.deskB, "--type", "task", "--label", "needs-decision", "--description", DESK_DESCRIPTION("Rename the export flag?"));
  const deskDesign = create(TITLES.deskDesign, "--type", "task", "--label", "needs-design", "--description", DESK_DESIGN_DESCRIPTION);
  const deskSpec = create(TITLES.deskSpec, "--type", "task", "--label", "needs-spec", "--description", DESK_DESCRIPTION("Which trinkets exist?"));
  const deskPlaytest = create(TITLES.deskPlaytest, "--type", "task", "--label", "needs-playtest", "--description", DESK_DESCRIPTION("Does the new jump feel right?"));
  const deskPlaytestB = create(TITLES.deskPlaytestB, "--type", "task", "--label", "needs-playtest", "--description", DESK_DESCRIPTION("Is the second level too long?"));
  const deskDesignReady = create(TITLES.deskDesignReady, "--type", "task", "--priority", "4", "--label", "needs-design", "--description", DESK_DESCRIPTION("Which receipt colour do we ship?"));
  const deskDesignWait = create(TITLES.deskDesignWait, "--type", "task", "--priority", "4", "--label", "needs-design", "--description", DESK_DESCRIPTION("Which badge shape do we ship?"));
  const deskPlaytestWait = create(TITLES.deskPlaytestWait, "--type", "task", "--priority", "4", "--label", "needs-playtest", "--description", DESK_DESCRIPTION("Is the boss fight fair?"));
  const deskDeferred = create(TITLES.deskDeferred, "--type", "task", "--priority", "4", "--label", "needs-playtest", "--description", DESK_DESCRIPTION("Is the new menu readable?"));
  const deskSignoff = create(TITLES.deskSignoff, "--type", "task", "--label", "needs-signoff");
  const claimed = create(TITLES.claimed, "--type", "task");
  const sliced = create(TITLES.sliced, "--type", "task", "--metadata", SLICE_METADATA);

  // Files for the captured bead (images and a PDF the file endpoint serves), inside the project directory.
  mkdirSync(join(dir, CAPTURE_DIR), { recursive: true });
  writeFileSync(join(dir, CAPTURE_DIR, "one.png"), PNG);
  writeFileSync(join(dir, CAPTURE_DIR, "two.png"), PNG);
  writeFileSync(join(dir, CAPTURE_DIR, "doc.pdf"), PDF);
  writeFileSync(join(dir, CAPTURE_DIR, "clip.webm"), WEBM);
  const captured = create(TITLES.captured, "--type", "task", "--label", "needs-signoff", "--description", CAPTURED_DESCRIPTION);

  // What a ready question is judged against, and what a waiting one waits for.
  bd(bdExe, dir, "link", "add", deskDesignReady, "--kind", "mock", "--url", "https://example.invalid/mock/receipt-colour", "--note", "colour options");
  bd(bdExe, dir, "update", deskDesignWait, "--wait-on", "mock", "--wait-note", "a dark-theme mock of the badges");
  bd(bdExe, dir, "update", deskPlaytestWait, "--wait-on", "build", "--wait-note", "the 0.4 build with the boss fight");
  bd(bdExe, dir, "link", "add", deskPlaytest, "--kind", "build", "--url", "builds/game-0.3.zip", "--note", "local build");
  bd(bdExe, dir, "link", "add", deskPlaytestB, "--kind", "build", "--url", "https://example.invalid/builds/0.3", "--note", "hosted build");
  // A capture attached to an open question (beads-ru1): the path is relative to the project directory, as agents write it.
  bd(bdExe, dir, "link", "add", deskSpec, "--kind", "capture", "--url", `${CAPTURE_DIR}/one.png`, "--note", CAPTURE_NOTE);

  // Set aside the way bv's Defer does it: bd defer with a date and a reason, plus the reason copy bv shows.
  bd(bdExe, dir, "defer", deskDeferred, "--until", "+30d", "--reason", "after the demo");
  bd(bdExe, dir, "update", deskDeferred, "--set-metadata", "defer_reason=after the demo");

  bd(bdExe, dir, "dep", "add", payform, cart);
  bd(bdExe, dir, "comments", "add", payform, "--kind", "brief", "Brief: the payment form must support saved cards.");
  bd(bdExe, dir, "comments", "add", payform, "Plain comment: pushed a fixup.");
  bd(bdExe, dir, "comments", "add", signoff, "--kind", "signoff", SIGNOFF_COMMENT);
  bd(bdExe, dir, "comments", "add", deskSignoff, "--kind", "signoff", SIGNOFF_COMMENT);
  bd(bdExe, dir, "comments", "add", captured, "--kind", "signoff", CAPTURED_SIGNOFF);
  bd(bdExe, dir, "close", captured, "--reason", "Shipped.");
  bd(bdExe, dir, "close", signoff, "--reason", "Shipped.");
  bd(bdExe, dir, "close", deskSignoff, "--reason", "Shipped.");
  bd(bdExe, dir, "update", claimed, "--claim", "--stage", "code");
  bd(bdExe, dir, "close", oldtask, "--reason", "Done.");

  // The approval gate (P4, so the Issues list, which sorts by priority, keeps these below the beads above): the epics first (while the toggle is off, so they are plain epics), then the beads
  // that start pending because approval.required is on. Turned off again so no other bead is stamped.
  const apEpic = create(TITLES.apEpic, "--type", "epic", "--priority", "4");
  const apEpic2 = create(TITLES.apEpic2, "--type", "epic", "--priority", "4");
  bd(bdExe, dir, "config", "set", "approval.required", "true");
  const apA = create(TITLES.apA, "--type", "task", "--priority", "1", "--parent", apEpic, "--description", "First half of the approval epic.");
  const apB = create(TITLES.apB, "--type", "bug", "--priority", "2", "--parent", apEpic);
  const apOne = create(TITLES.apOne, "--type", "feature", "--priority", "4", "--description", AP_DESCRIPTION);
  const apReject = create(TITLES.apReject, "--type", "task", "--priority", "4");
  const apRevise = create(TITLES.apRevise, "--type", "task", "--priority", "4");
  const apWait = create(TITLES.apWait, "--type", "task", "--priority", "4");
  const apC = create(TITLES.apC, "--type", "task", "--parent", apEpic2);
  const apD = create(TITLES.apD, "--type", "task", "--parent", apEpic2);
  bd(bdExe, dir, "config", "set", "approval.required", "false");

  exportJsonl(bdExe, dir);
  return {
    epic,
    cart,
    payform,
    summary,
    refs,
    bug,
    oldtask,
    signoff,
    decision,
    edit,
    conflict,
    live,
    deskA,
    deskB,
    deskDesign,
    deskSpec,
    deskPlaytest,
    deskPlaytestB,
    deskDesignReady,
    deskDesignWait,
    deskPlaytestWait,
    deskDeferred,
    deskSignoff,
    claimed,
    sliced,
    captured,
    apEpic,
    apA,
    apB,
    apOne,
    apReject,
    apRevise,
    apWait,
    apEpic2,
    apC,
    apD,
  };
}

/**
 * Copies only the exported JSONL to `roDir/.beads/issues.jsonl`. With no database next to it the
 * origin has no complete write route, so bv serves it read-only. Call before any test mutates.
 */
export function copyReadOnly(rwDir: string, roDir: string): void {
  mkdirSync(join(roDir, ".beads"), { recursive: true });
  copyFileSync(join(rwDir, ".beads", "issues.jsonl"), join(roDir, ".beads", "issues.jsonl"));
}
