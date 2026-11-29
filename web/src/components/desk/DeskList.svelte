<script lang="ts">
  import { KIND_LABEL, LIST_LABEL, OUTCOME_LABEL, readyCount, splitWaiting, unhandledCount, waitChip, type DeskGroup, type ListTab, type Outcomes } from "../../lib/desk/desk";
  import { relTime } from "../../lib/issues/detail";
  import { READ_ONLY_TITLE } from "../../lib/issues/writes";
  import DeskSection from "./DeskSection.svelte";
  import PriorityPill from "../issues/PriorityPill.svelte";
  import StatusGlyph from "../issues/StatusGlyph.svelte";
  import TypeIcon from "../issues/TypeIcon.svelte";

  interface Props {
    tab: ListTab;
    groups: readonly DeskGroup[];
    selectedId: string | null;
    outcomes: Outcomes;
    /** Rows whose write is in flight: shown with their final word at once, dimmed until it is confirmed. */
    saving: ReadonlySet<string>;
    /** Rows whose write failed, with the reason: no outcome, not muted, tagged "Not saved". */
    failed: ReadonlyMap<string, string>;
    now: number;
    /** The tracker takes no writes: "Approve all" is disabled. */
    readOnly?: boolean;
    /** The "Waiting · n" section is open (collapsed by default; the view keeps it per tab). */
    waitingOpen?: boolean;
    ontogglewaiting?: () => void;
    onselect: (id: string) => void;
    /** Approval tab: approve these rows (the unhandled rows of one group) in one request. */
    onapproveall?: (ids: string[]) => void;
  }

  let { tab, groups, selectedId, outcomes, saving, failed, now, readOnly = false, waitingOpen = false, ontogglewaiting = () => {}, onselect, onapproveall }: Props = $props();

  // The ready rows first; the waiting ones (not work for the user yet) under a collapsed header.
  const split = $derived(splitWaiting(groups));
  const hasWaiting = $derived(split.waiting.length > 0);
  /** Rows waiting that the user has not handled this visit. */
  const waitingLeft = $derived(unhandledCount(split.waiting, outcomes));
  /** Design and Playtest: every row above the Waiting header is ready, so a "ready to judge" tag says nothing there. */
  const judgeTab = $derived(tab === "design" || tab === "playtest");

  /** The epic whose "Approve all" is waiting for its inline confirm. */
  let confirming = $state<string | null>(null);

  function approveAll(g: DeskGroup): void {
    confirming = null;
    onapproveall?.(g.rows.filter((r) => !outcomes.has(r.id)).map((r) => r.id));
  }
</script>

<!-- The epic groups of one side of the list (the ready rows, or the ones under the Waiting header). -->
{#snippet block(gs: readonly DeskGroup[])}
  {#each gs as g (g.epic)}
    {@const ready = readyCount(g.rows, outcomes)}
    {@const left = tab === "approval" ? unhandledCount([g], outcomes) : 0}
    <div class="gh">
      <span class="eid">{g.epic || "(no epic)"}</span>
      {#if g.title}<span class="et">{g.title}</span>{/if}
      <span class="gc">{g.rows.length}</span>
      {#if ready > 0 && (!judgeTab || hasWaiting)}<span class="tag ok">{ready} ready to judge</span>{/if}
      {#if left > 0}
        {#if confirming === g.epic}
          <span class="cf" role="group" aria-label="Confirm approving {left} {left === 1 ? 'bead' : 'beads'}">
            <span class="cq">Approve {left} {left === 1 ? "bead" : "beads"}?</span>
            <button type="button" class="gb primary" onclick={() => approveAll(g)}>Approve</button>
            <button type="button" class="gb" onclick={() => (confirming = null)}>Cancel</button>
          </span>
        {:else}
          <button type="button" class="gb ghost" disabled={readOnly} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => (confirming = g.epic)}>Approve all ({left})</button>
        {/if}
      {/if}
    </div>
    {#each g.rows as r (r.id)}
      {@const out = outcomes.get(r.id)}
      {@const isSaving = saving.has(r.id)}
      {@const err = failed.get(r.id)}
      <button
        type="button"
        class="row"
        class:sel={r.id === selectedId}
        class:handled={out !== undefined}
        class:waiting={r.waiting}
        class:saving={isSaving}
        aria-busy={isSaving ? "true" : undefined}
        data-row={r.id}
        aria-current={r.id === selectedId ? "true" : undefined}
        onclick={() => onselect(r.id)}
      >
        <span class="l1">
          {#if r.kind === "signoff"}
            <span class="gl">
              {#if out}<span class="mark" data-outcome={out.kind} aria-hidden="true">{out.kind === "disputed" ? "!" : "✓"}</span>{:else}<StatusGlyph status="closed" />{/if}
            </span>
          {:else if r.kind === "approval"}
            <span class="gl">
              {#if out}<span class="mark" data-outcome={out.kind} aria-hidden="true">{out.kind === "rejected" ? "✕" : "✓"}</span>{:else if r.issueType}<TypeIcon type={r.issueType} />{/if}
            </span>
          {:else if out}
            <span class="mark" data-outcome={out.kind} aria-hidden="true">✓</span>
          {:else if r.waiting}
            <span class="wk" data-wait={waitChip(r)}>{waitChip(r)}</span>
          {:else}
            <span class="kt" data-kind={r.kind}>{KIND_LABEL[r.kind]}</span>
          {/if}
          <span class="id">{r.id}</span>
          <span class="ti">{r.title}</span>
          {#if out}
            <span class="tag" data-outcome={out.kind} title={isSaving ? "Saving…" : undefined}>{OUTCOME_LABEL[out.kind]}</span>
          {:else if err !== undefined}
            <span class="tag err" title={err}>Not saved</span>
          {:else if r.kind === "signoff"}
            {#if r.noNote}<span class="tag warn">No sign-off note</span>{/if}
          {:else if r.ready && !judgeTab}
            <!-- On the Design and Playtest tabs every row above the Waiting header is ready: no tag. -->
            <span class="tag ok">Ready to judge</span>
          {/if}
          {#if r.links > 0}<span class="lk" title="{r.links} {r.links === 1 ? 'link' : 'links'}">⧉{r.links}</span>{/if}
          <span class="pp"><PriorityPill priority={r.priority} /></span>
          {#if r.kind !== "approval"}<span class="age">{r.at ? relTime(r.at, now) : ""}</span>{/if}
        </span>
        {#if r.kind === "approval"}
          <span class="l2">{r.createdBy ? `by ${r.createdBy}` : ""}{r.createdBy && r.at ? " · " : ""}{r.at ? relTime(r.at, now) : ""}</span>
        {:else if out?.note}
          <span class="l2">Answered: {out.note}</span>
        {:else if !out && r.waiting && r.waitingOn}
          <span class="l2">Waiting on: {r.waitingOn}{r.waitAt ? ` · ${relTime(r.waitAt, now)}` : ""}</span>
        {/if}
      </button>
    {/each}
  {/each}
{/snippet}

<div class="list" role="group" aria-label={LIST_LABEL[tab]}>
  {@render block(split.ready)}
  {#if hasWaiting}
    <DeskSection name="waiting" label="Waiting" count={waitingLeft} open={waitingOpen} ontoggle={ontogglewaiting}>
      {@render block(split.waiting)}
    </DeskSection>
  {/if}
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
  }
  .gh {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 28px;
    padding: 0 var(--space-3);
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: var(--text-sm);
  }
  .eid {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .et {
    font-weight: 600;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .gc {
    font-size: var(--text-xs);
    color: var(--text-faint);
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 6px var(--space-3);
    border: 0;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .row:hover {
    background: var(--bg-hover);
  }
  .row.sel {
    background: var(--bg-selected);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .l1 {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 20px;
  }
  .l2 {
    padding-left: 64px;
    font-size: var(--text-sm);
    color: var(--text-faint);
    overflow-wrap: anywhere;
  }
  .handled .id,
  .handled .ti,
  .handled .age,
  .handled .l2 {
    color: var(--text-muted);
  }
  .handled .ti {
    opacity: 0.8;
  }
  .gl {
    flex: none;
    display: inline-flex;
    width: 56px;
    justify-content: center;
  }
  .kt {
    flex: none;
    width: 56px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    line-height: 16px;
    text-align: center;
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
  /* The wait-kind chip of a waiting row, in the style of the close-candidate chip. */
  .wk {
    flex: none;
    min-width: 56px;
    padding: 0 6px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-xs);
    line-height: 14px;
    text-align: center;
    color: var(--text-faint);
    white-space: nowrap;
  }
  .row.waiting .ti,
  .row.waiting .id {
    color: var(--text-muted);
  }
  .mark {
    flex: none;
    width: 56px;
    text-align: center;
    color: var(--success);
    font-weight: 600;
  }
  .mark[data-outcome="disputed"],
  .mark[data-outcome="rejected"] {
    color: var(--danger);
  }
  .id {
    flex: none;
    width: 104px;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ti {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    flex: none;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    line-height: 16px;
    white-space: nowrap;
    background: var(--bg-subtle);
    color: var(--text-muted);
    border: 1px solid var(--border);
  }
  .tag.ok,
  .tag[data-outcome="answered"],
  .tag[data-outcome="approved"] {
    background: var(--success-subtle);
    color: var(--success);
    border-color: transparent;
  }
  .tag.warn {
    background: var(--warning-subtle);
    color: var(--warning);
    border-color: transparent;
  }
  .row.saving .mark,
  .row.saving .tag {
    opacity: 0.55;
  }
  .mark[data-outcome="elsewhere"] {
    color: var(--text-faint);
  }
  .tag.err {
    background: var(--danger-subtle);
    color: var(--danger);
    border-color: transparent;
  }
  .tag[data-outcome="disputed"],
  .tag[data-outcome="rejected"] {
    background: var(--danger-subtle);
    color: var(--danger);
    border-color: transparent;
  }
  .gh .tag {
    margin-left: auto;
  }
  .gh > .gb,
  .gh > .cf {
    margin-left: auto;
  }
  .cf {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
  .cq {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .gb {
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg-raised);
    font-size: var(--text-xs);
    color: var(--text);
    cursor: pointer;
  }
  .gb:hover:not(:disabled) {
    background: var(--bg-hover);
  }
  .gb:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .gb.ghost {
    border-color: transparent;
    background: transparent;
    color: var(--text-muted);
  }
  .gb.primary {
    background: var(--accent-strong);
    border-color: var(--accent-strong);
    color: var(--on-accent);
  }
  .lk {
    flex: none;
    font-size: var(--text-xs);
    color: var(--text-faint);
  }
  .pp {
    flex: none;
    display: inline-flex;
  }
  .age {
    flex: none;
    width: 48px;
    text-align: right;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-faint);
    white-space: nowrap;
  }
</style>
