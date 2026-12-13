<script lang="ts">
  import type { ListItem } from "../../lib/api/types";
  import { awaitsSignoff, canAnswer, type IssueIndex } from "../../lib/issues/model";
  import { shortId } from "../../lib/issues/ids";
  import { ago } from "../../lib/issues/present";
  import type { PeekSection } from "../../lib/issues/peek";
  import type { IssueRow } from "../../lib/issues/tree";
  import LabelChips from "./LabelChips.svelte";
  import PriorityPill from "./PriorityPill.svelte";
  import RowMenuButton from "./RowMenuButton.svelte";
  import RowInfo from "./RowInfo.svelte";
  import TitleLine from "./TitleLine.svelte";
  import TypeSlot from "./TypeSlot.svelte";

  interface Props {
    row: IssueRow;
    item: ListItem;
    index: IssueIndex;
    /** The parent row's issue, for the "Blocked by" / "resolved by" hint on a blocked or resolved placement. */
    via: ListItem | undefined;
    now: number;
    selected: boolean;
    /** The search text, to mark in the title. */
    query: string;
    /** The list is narrower than the breakpoint: two-line rows (title, then id/chip/priority). */
    narrow: boolean;
    ontoggle: (id: string) => void;
    onpeek: (id: string, section?: PeekSection) => void;
    /** The tracker takes writes (meta.capabilities.writes). */
    writes: boolean;
    /** A write on this issue is in flight. */
    busy: boolean;
    /** The priority pill or the "..." button was pressed: open the row actions popover at it. */
    onprio: (id: string, anchor: HTMLElement) => void;
    onmenu: (id: string, anchor: HTMLElement) => void;
    /** Which of this row's buttons has its popover open. */
    popKind: "prio" | "menu" | null;
  }

  let { row, item, index, via, now, selected, query, narrow, ontoggle, onpeek, writes, busy, onprio, onmenu, popKind }: Props = $props();

  /** Narrow rows indent 12px per level and stop at depth 4; deeper rows show "+n" instead. */
  const visualDepth = $derived(Math.min(row.depth, 4));

  const edge = $derived(row.edges[row.edges.length - 1]);
  const attention = $derived(awaitsSignoff(item) ? "Sign off" : canAnswer(item) ? "Answer" : null);
</script>

<div
  class="row"
  class:closed={item.status === "closed"}
  class:alt={row.group % 2 === 1}
  class:sel={selected}
  class:narrow
  class:busy
  data-depth={visualDepth}
  data-row
  data-id={item.id}
>
  <div class="rl1">
    <span class="indent">
      {#each row.edges as e, k (k)}<span class="g" class:gb={e === "block"}></span>{/each}
    </span>
    {#if edge === "block"}
      <span class="conn" title={via ? `Blocked by ${via.id} ${via.title}` : "Blocked"}>⤷</span>
    {:else if edge === "resolves"}
      <span class="conn res" title={via ? `Disputed sign-off, resolved by ${via.id} ${via.title}` : "Disputed sign-off, resolved by its parent"}>↳</span>
    {/if}
    {#if row.hasKids}
      <button
        type="button"
        class="caret"
        aria-expanded={row.expanded}
        aria-label="Expand {item.id}"
        onclick={() => ontoggle(item.id)}>{row.expanded ? "▾" : "▸"}</button
      >
    {:else}
      <span class="caret-sp"></span>
    {/if}
    <TypeSlot {item} />
    {#if narrow && row.depth > 4}<span class="deep" title="Nesting level {row.depth + 1}">+{row.depth - 4}</span>{/if}
    <TitleLine {item} {index} {row} muted={item.status === "closed"} {query} {onpeek} />
  </div>
  <div class="rl2">
    <span class="c-id" title={item.id}>{shortId(item.id, index.prefix)}</span>
    <PriorityPill priority={item.priority} {busy} expanded={popKind === "prio"} disabled={!writes} onpick={(el) => onprio(item.id, el)} />
    <RowInfo {item} {row} {now} prefix={index.prefix} {narrow} />
    {#if attention}
      <button type="button" class="att" data-kind={attention === "Sign off" ? "sign" : "answer"} onclick={() => onpeek(item.id, attention === "Sign off" ? "signoff" : "answer")}>{attention}</button>
    {/if}
    <LabelChips labels={item.labels} />
    <span class="c-upd" title="Updated">{ago(item.updated_at, now)}</span>
    <RowMenuButton id={item.id} {busy} expanded={popKind === "menu"} disabled={!writes} onmenu={(el) => onmenu(item.id, el)} />
  </div>
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--row-h);
    padding: 0 8px;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
    position: relative;
  }
  /* Every second top-level group is tinted; before hover and selection so they win (same specificity). */
  .row.alt {
    background: var(--bg-group);
  }
  .row:hover {
    background: var(--bg-hover);
  }
  .row.busy {
    cursor: progress;
  }
  .row.sel {
    background: var(--bg-selected);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  /* The two wrappers exist for the narrow layout; wide rows lay out as one flex line. */
  .rl1,
  .rl2 {
    display: contents;
  }
  .indent {
    order: 1;
    display: flex;
    flex: none;
    align-self: stretch;
  }
  .g {
    display: block;
    width: 16px;
    border-left: 1px solid var(--border);
  }
  .g.gb {
    border-left: 1px dashed color-mix(in srgb, var(--danger) 50%, transparent);
  }
  .conn {
    order: 1;
    color: var(--danger);
    width: 14px;
    flex: none;
    text-align: center;
    font-size: var(--text-sm);
  }
  .conn.res {
    color: var(--text-muted);
  }
  .caret,
  .caret-sp {
    order: 2;
    width: 24px;
    height: 24px;
    flex: none;
    text-align: center;
    line-height: 24px;
    color: var(--text-muted);
    font-size: 12px;
    border-radius: var(--radius-sm);
  }
  .caret {
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .caret:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .c-id {
    order: 4;
    width: 104px;
    flex: none;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Left to right: indent/connector (1), caret (2), type icon or closed check (3), id (4), priority (5), title
     with its epic progress (6), info tags (7), Answer / Sign off (8), labels (9), age (10), "..." (11). */
  .row :global(.pp) {
    order: 5;
  }
  .att {
    order: 8;
    flex: none;
    height: 20px;
    padding: 0 8px;
    border-radius: 10px;
    font-size: var(--text-xs);
    font-weight: 600;
    border: 1px solid transparent;
    cursor: pointer;
  }
  .att[data-kind="sign"] {
    background: var(--accent-subtle);
    color: var(--accent);
    border-color: var(--accent);
  }
  .att[data-kind="answer"] {
    background: var(--warning-subtle);
    color: var(--warning);
    border-color: var(--warning);
  }
  .c-upd {
    order: 10;
    display: none;
    width: 56px;
    flex: none;
    font-size: var(--text-xs);
    color: var(--text-muted);
    text-align: right;
  }
  @container list (min-width: 1040px) {
    .c-upd {
      display: block;
    }
  }
  /* Where the labels show, the title keeps a floor: the label column shrinks (folding labels into "+N")
     before the title is squeezed under it. Narrower lists hide the labels and keep the plain title. */
  @container list (min-width: 780px) {
    .row:not(.narrow) :global(.c-title) {
      min-width: 240px;
    }
  }
  .deep {
    order: 4;
    flex: none;
    font-size: var(--text-xs);
    color: var(--text-faint);
  }

  /* Narrow lists (the scroller is under 560px, see lib/issues/rows.ts): a fixed-height two-line
     row. Line 1: caret, type icon, one-line title. Line 2: id, priority, attention chip. */
  .row.narrow {
    display: block;
    padding: 4px 8px 0;
  }
  .row.narrow .rl1,
  .row.narrow .rl2 {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row.narrow .rl1 {
    height: 26px;
  }
  .row.narrow .rl2 {
    height: 20px;
    gap: 8px;
  }
  .row.narrow .g {
    width: 12px;
  }
  .row.narrow .g:nth-child(n + 5) {
    display: none;
  }
  .row.narrow .c-id {
    width: auto;
  }
  .row.narrow .c-upd {
    display: none;
  }
  /* Only the wide row's info cell is content-sized; line 2 keeps its fixed 156px cell. */
  .row.narrow :global(.info) {
    width: 156px;
    flex: none;
  }
  .row.narrow :global(.menu) {
    height: 20px;
    margin-left: auto;
  }
  /* Line 2 starts under the title: indent gap 6 + caret 24 + gap 6 + type slot 22 + gap 6, plus 12 per level. */
  .row.narrow[data-depth="0"] .rl2 {
    padding-left: 64px;
  }
  .row.narrow[data-depth="1"] .rl2 {
    padding-left: 76px;
  }
  .row.narrow[data-depth="2"] .rl2 {
    padding-left: 88px;
  }
  .row.narrow[data-depth="3"] .rl2 {
    padding-left: 100px;
  }
  .row.narrow[data-depth="4"] .rl2 {
    padding-left: 112px;
  }</style>
