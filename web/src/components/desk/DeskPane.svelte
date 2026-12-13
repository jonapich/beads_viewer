<script lang="ts">
  import type { IssueDetail } from "../../lib/api/types";
  import { KIND_LABEL, isLongText, isQuestionTab, isWebUrl, judgeLink, waitNotice, type DeskTab, type Outcome, type RowKind } from "../../lib/desk/desk";
  import type { IssueActions } from "../../lib/issues/actions.svelte";
  import { actionTarget, isLocalLink, isLocalPath, linkHost, localCaptures, rowLinks } from "../../lib/issues/detail";
  import type { DeferRequest } from "../../lib/api/types";
  import { deferNotice as deferNoticeOf, deferPillOf, deferReasonOf } from "../../lib/issues/deferred";
  import { awaitsSignoff, canAnswer } from "../../lib/issues/model";
  import { READ_ONLY_TITLE } from "../../lib/issues/writes";
  import CopyId from "../CopyId.svelte";
  import CopyValue from "../CopyValue.svelte";
  import CaptureStrip from "../files/CaptureStrip.svelte";
  import FileRef from "../files/FileRef.svelte";
  import DeferredPill from "../issues/DeferredPill.svelte";
  import DeferForm from "./DeferForm.svelte";
  import IdLink from "../IdLink.svelte";
  import ApprovalCard from "../detail/ApprovalCard.svelte";
  import CommentItem from "../detail/CommentItem.svelte";
  import DecisionCard from "../detail/DecisionCard.svelte";
  import InlineText from "../detail/InlineText.svelte";
  import Markdown from "../detail/Markdown.svelte";
  import ResolvedNote from "../detail/ResolvedNote.svelte";
  import SignoffCard from "../detail/SignoffCard.svelte";
  import Notice from "../work/Notice.svelte";
  import SkeletonRows from "../work/SkeletonRows.svelte";

  interface Props {
    tab: DeskTab;
    /** The selected id; the detail is only shown while it is this one. */
    id: string;
    detail: IssueDetail | null;
    /** The detail request failed and there is nothing to show (Retry). */
    failed: string | null;
    /** The id is not in the list any more (answered elsewhere), so nothing was loaded for it. */
    vanished: boolean;
    actions: IssueActions;
    /** The tracker (or this issue) takes no writes. */
    readOnly: boolean;
    /** The row's kind in the list: the bead's labels no longer say once it was answered. */
    rowKind: RowKind | undefined;
    /** What the user did with this row this visit. */
    outcome: Outcome | undefined;
    /** The row's write is in flight: it is marked at click, the request is not confirmed yet. */
    saving: boolean;
    /** Why the row's last write failed ("Not saved"); the card is back, since the mark was reverted. */
    notSaved: string | null;
    now: number;
    /** A card write started: the view moves the selection on once it landed. */
    onwrite: (write: Promise<boolean>, kind: "answered" | "approved" | "disputed" | "rejected" | "deferred" | "changes") => void;
    /** Select the next row not handled yet: the Skip of every list tab, and "Next item" on a row that left. */
    onnext: () => void;
    onretry: () => void;
  }

  let { tab, id, detail, failed, vanished, actions, readOnly, rowKind, outcome, saving, notSaved, now, onwrite, onnext, onretry }: Props = $props();

  const target = $derived(detail ? actionTarget(detail) : null);
  const card = $derived.by((): "decision" | "approval" | "signoff" | null => {
    if (!detail || !target || outcome) return null;
    if (isQuestionTab(tab)) return canAnswer(target) && detail.decision ? "decision" : null;
    if (tab === "approval") return target.status !== "closed" && (detail.approval?.state === "pending" || detail.approval?.state === "changes_requested") ? "approval" : null;
    return awaitsSignoff(target) && detail.signoff ? "signoff" : null;
  });
  /** What the tab's beads wait for, for "<id> no longer <awaits ...>". */
  const awaits = $derived(isQuestionTab(tab) ? "awaits you" : tab === "approval" ? "awaits approval" : "awaits sign-off");
  // The bead has left the list's state without the user's write here: answered or signed off elsewhere.
  const gone = $derived(vanished || outcome?.kind === "elsewhere" || (detail !== null && !outcome && card === null));
  // What a ready question is judged against (a waiting one shows its notice instead).
  // A local capture or mock never becomes an "Open ..." button (a path is not a URL the browser can
  // open): the captures show as thumbnails, a local mock as a file row. A build keeps its own branch.
  const judge = $derived(detail ? judgeLink(detail.links.filter((l) => l.kind === "build" || !isLocalPath(l.url)), tab) : undefined);
  const caps = $derived(detail ? localCaptures(detail) : []);
  const rows = $derived(detail ? rowLinks(detail) : []);
  const waiting = $derived(detail?.decision?.waiting === true);
  // The chip names the row's kind (a row keeps it once answered, when the labels no longer say);
  // on a question tab the tab is the fallback.
  const kind = $derived<RowKind>(tab === "signoff" || tab === "approval" ? tab : (rowKind ?? (isQuestionTab(tab) ? tab : "decision")));
  const kindLabel = $derived(KIND_LABEL[kind]);

  // Deferring: every question tab and the Approval tab can set an open bead aside; a bead that already is
  // offers Undefer instead (it sits in the list's Deferred section).
  const deferPill = $derived(detail ? deferPillOf(detail, now) : null);
  const deferrable = $derived(!!detail && (isQuestionTab(tab) || tab === "approval") && detail.status !== "closed");
  const deferReason = $derived(detail ? deferReasonOf(detail) : "");
  const deferNotice = $derived(detail ? deferNoticeOf(detail, now) : "");
  const busy = $derived(detail ? actions.isBusy(detail.id) : false);

  function defer(req: DeferRequest): void {
    if (!detail) return;
    // IssueActions marks the issue busy before its first await; the view takes it from there.
    onwrite(actions.defer(detail.id, req), "deferred");
  }

  let descOpen = $state<Record<string, boolean>>({});
  let commentOpen = $state<Record<string, boolean>>({});
  let commentRaw = $state<Record<string, boolean>>({});
  const recent = $derived(detail ? detail.comments.slice(-3) : []);

  let heading = $state<HTMLElement>();
  /** Parks focus on the title once a write moved the selection here (the form that had it went away). */
  export function focusHeading(): void {
    heading?.focus({ preventScroll: true });
  }
</script>

<div class="pane" data-pane={id}>
  {#if vanished}
    <div class="msg">
      <h2 tabindex="-1" bind:this={heading}>{id}</h2>
      <p>{id} no longer {awaits} (it was handled elsewhere).</p>
      <button type="button" class="btn" onclick={onnext}>Next item</button>
    </div>
  {:else if failed && !detail}
    <div class="msg">
      <h2 tabindex="-1" bind:this={heading}>{id}</h2>
      <p class="err" role="alert">Can't load {id}: {failed}</p>
      <button type="button" class="btn" onclick={onretry}>Retry</button>
    </div>
  {:else if !detail}
    <div class="sk"><SkeletonRows n={5} label="Loading {id}…" /></div>
  {:else}
    <div class="head">
      <span class="kt" data-kind={kind}>{kindLabel}</span>
      {#if deferPill}<DeferredPill text={deferPill} reason={deferReason} />{/if}
      <IdLink id={detail.id} />
      <CopyId id={detail.id} />
      <span class="sp"></span>
      {#if !outcome}
        {#if deferrable && !deferPill}
          <button
            type="button"
            class="btn ghost"
            aria-expanded={actions.deferOpen === detail.id}
            disabled={readOnly}
            title={readOnly ? READ_ONLY_TITLE : "Put it off: it moves to the Deferred section"}
            onclick={() => (actions.deferOpen === detail.id ? actions.closeDefer() : actions.openDefer(detail.id))}>Defer</button
          >
        {/if}
        <!-- Skip writes nothing: it only moves the selection on (every list tab has it). -->
        <button type="button" class="btn ghost" onclick={onnext}>Skip</button>
      {/if}
    </div>
    <h2 class="title" tabindex="-1" bind:this={heading}><InlineText src={detail.title} /></h2>

    {#if outcome && outcome.kind !== "elsewhere"}
      <ResolvedNote kind={outcome.kind} followUp={actions.followUps[detail.id]} waitOn={outcome.kind === "changes" ? detail.approval?.wait?.on : undefined} />
      {#if saving}<p class="saving" role="status">Saving…</p>{/if}
    {/if}

    {#if notSaved}
      <Notice tone="danger" text="Not saved: {notSaved}" />
    {/if}

    {#if !outcome && deferrable && deferPill}
      <Notice tone="info" text={deferNotice} action={readOnly || busy ? undefined : { label: "Undefer", run: () => void actions.undefer(detail.id) }} />
    {:else if !outcome && deferrable && actions.deferOpen === detail.id}
      <DeferForm {now} {busy} onsubmit={defer} oncancel={() => actions.closeDefer()} />
    {/if}

    {#if gone}
      <div class="gone">
        <p>{detail.id} no longer {awaits} (it was handled elsewhere).</p>
        <button type="button" class="btn" onclick={onnext}>Next item</button>
      </div>
    {/if}

    {#if caps.length > 0}
      <section class="caps">
        <h3>Captures ({caps.length})</h3>
        <CaptureStrip captures={caps.map((l) => l.url)} notes={caps.map((l) => l.note)} />
      </section>
    {/if}

    {#if card === "decision" && detail.decision}
      {#if waiting}
        <!-- Informational only: the user can always answer, here and on the issue page. -->
        <Notice tone="info" text={waitNotice(detail.decision, now)} />
        {#if detail.decision.answer}
          <blockquote class="quote" data-answer>{detail.decision.answer.text}</blockquote>
        {/if}
      {:else if judge}
        {#if judge.kind === "build" && !isWebUrl(judge.url)}
          <!-- A build that is a path or a commit cannot be opened from here: show it to copy. -->
          <p class="mock" data-build>
            <span class="blabel">Build</span>
            <code class="bval">{judge.url}</code>
            <CopyValue text={judge.url} label="Copy build" done="Copied the build" />
            {#if judge.note}<span class="mnote">{judge.note}</span>{/if}
          </p>
        {:else}
          <p class="mock"><a class="btn" href={judge.url} target="_blank" rel="noopener noreferrer">Open {judge.kind} ↗</a>{#if judge.note}<span class="mnote">{judge.note}</span>{/if}</p>
        {/if}
      {/if}
      <DecisionCard
        id={detail.id}
        issueTitle={detail.title}
        decision={detail.decision}
        {actions}
        busy={actions.isBusy(detail.id)}
        {readOnly}
        onwrite={(write, kind) => onwrite(write, kind)}
      />
    {:else if card === "approval"}
      <ApprovalCard
        id={detail.id}
        {actions}
        busy={actions.isBusy(detail.id)}
        {readOnly}
        state={detail.approval?.state}
        changesNote={detail.approval?.note}
        wait={detail.approval?.wait}
        onwrite={(write, kind) => onwrite(write, kind)}
      />
    {:else if card === "signoff" && detail.signoff}
      <SignoffCard
        id={detail.id}
        signoff={detail.signoff}
        {actions}
        busy={actions.isBusy(detail.id)}
        {readOnly}
        onwrite={(write, kind) => onwrite(write, kind)}
      />
    {/if}

    {#if rows.length > 0}
      <section class="sec">
        <h3>Links ({rows.length})</h3>
        {#each rows as l, i (i)}
          {#if isLocalLink(l)}
            <!-- A local file goes through the file endpoint (FileRef), never an href: a relative path would 404. -->
            <div class="lnk">
              <span class="lk">{l.kind}</span>
              <span class="lu"><FileRef path={l.url} text={l.url} explicit={true} code={false} />{l.note ? ` · ${l.note}` : ""}</span>
            </div>
          {:else}
            <a class="lnk" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
              <span class="lk">{l.kind}</span>
              <span class="lu">{linkHost(l.url)}{l.note ? ` · ${l.note}` : ""}</span>
            </a>
          {/if}
        {/each}
      </section>
    {/if}

    {#if detail.description.trim()}
      {@const long = tab !== "approval" && isLongText(detail.description)}
      <section class="sec">
        <h3>Description</h3>
        <div class="desc" class:clamp={long && !descOpen[detail.id]}><Markdown src={detail.description} /></div>
        {#if long}
          <button type="button" class="more" aria-expanded={!!descOpen[detail.id]} onclick={() => (descOpen[detail.id] = !descOpen[detail.id])}>
            {descOpen[detail.id] ? "Show less" : "Show all"}
          </button>
        {/if}
      </section>
    {/if}

    {#if recent.length > 0}
      <section class="sec">
        <h3>Recent comments</h3>
        {#each recent as c (c.id)}
          {@const key = `${detail.id}:${c.id}`}
          <CommentItem
            comment={c}
            open={!!commentOpen[key]}
            raw={!!commentRaw[key]}
            {now}
            ontoggle={() => (commentOpen[key] = !commentOpen[key])}
            onraw={() => (commentRaw[key] = !commentRaw[key])}
          />
        {/each}
      </section>
    {/if}
  {/if}
</div>

<style>
  .pane {
    padding: var(--space-4) 20px;
    min-width: 0;
  }
  .sk {
    margin: calc(-1 * var(--space-4)) -20px 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .sp {
    flex: 1;
  }
  .kt {
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    line-height: 16px;
    background: var(--accent-subtle);
    color: var(--accent);
  }
  .kt[data-kind="design"] {
    background: color-mix(in srgb, var(--status-review) 14%, transparent);
    color: var(--status-review);
  }
  .kt[data-kind="playtest"] {
    background: color-mix(in srgb, var(--type-feature) 14%, transparent);
    color: var(--type-feature);
  }
  .kt[data-kind="spec"] {
    background: color-mix(in srgb, var(--type-epic) 14%, transparent);
    color: var(--type-epic);
  }
  .kt[data-kind="approval"] {
    background: color-mix(in srgb, var(--status-pinned) 14%, transparent);
    color: var(--status-pinned);
  }
  .kt[data-kind="signoff"] {
    background: var(--warning-subtle);
    color: var(--warning);
  }
  .title {
    margin: var(--space-2) 0 var(--space-3);
    font-size: var(--text-lg);
    overflow-wrap: anywhere;
  }
  .title:focus,
  .msg h2:focus {
    outline: none;
  }
  .msg {
    max-width: 420px;
    margin: 48px auto;
    text-align: center;
  }
  .msg p,
  .gone p {
    color: var(--text-muted);
  }
  .err {
    color: var(--danger);
  }
  .gone {
    padding: var(--space-3) var(--space-4);
    margin-bottom: var(--space-4);
    border: 1px solid var(--border);
    border-left: 3px solid var(--text-faint);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
  }
  .gone p {
    margin: 0 0 var(--space-2);
  }
  .mock {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin: 0 0 var(--space-3);
  }
  .mnote {
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .blabel {
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .bval {
    min-width: 0;
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
  /* The user's own answer, quoted under the waiting notice. */
  .quote {
    margin: 0 0 var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-left: 3px solid var(--border-strong);
    background: var(--bg-subtle);
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    font-size: var(--text-sm);
    cursor: pointer;
    color: var(--text);
    text-decoration: none;
  }
  .btn:hover {
    background: var(--bg-hover);
  }
  .btn.ghost {
    border-color: transparent;
    background: transparent;
    color: var(--text-muted);
  }
  .btn.ghost:hover {
    background: var(--bg-hover);
  }
  .saving {
    margin: 4px 0;
    font-size: var(--text-sm);
    color: var(--text-faint);
  }
  .sec {
    margin-top: var(--space-4);
  }
  .caps {
    margin: 0 0 var(--space-3);
  }
  .sec h3,
  .caps h3 {
    margin: 0 0 6px;
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .lnk {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 26px;
    color: var(--text);
    text-decoration: none;
    border-radius: var(--radius-sm);
  }
  .lnk:hover {
    background: var(--bg-hover);
  }
  .lk {
    flex: none;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: var(--text-xs);
    line-height: 16px;
    color: var(--text-muted);
  }
  .lu {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--accent);
  }
  .desc.clamp {
    max-height: calc(1.55em * 6);
    overflow: hidden;
  }
  .more {
    margin-top: 4px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .more:hover {
    text-decoration: underline;
  }
</style>
