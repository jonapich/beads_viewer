<script lang="ts">
  import type { ListItem } from "../../lib/api/types";
  import { highlight } from "../../lib/issues/highlight";
  import type { IssueIndex } from "../../lib/issues/model";
  import { percent } from "../../lib/issues/present";
  import { isReady } from "../../lib/issues/rowinfo";
  import type { IssueRow } from "../../lib/issues/tree";

  interface Props {
    item: ListItem;
    index: IssueIndex;
    /** Tree rows only: the placement, for the collapsed count. */
    row?: IssueRow;
    muted?: boolean;
    /** The search text to mark in the title. */
    query?: string;
    onpeek: (id: string) => void;
  }

  let { item, index, row, muted = false, query = "", onpeek }: Props = $props();

  const segments = $derived(highlight(item.title, query));

  const epic = $derived(item.issue_type === "epic");
  const kids = $derived(epic ? (index.childrenByParent.get(item.id)?.length ?? 0) : 0);
  const done = $derived(index.closedChildren.get(item.id) ?? 0);
  const pct = $derived(percent(done, kids));
  // A ready bead has no tag: its title is underlined in green.
  const ready = $derived(isReady(item));
  const collapsed = $derived(!!row && row.hasKids && !row.expanded);
</script>

<span class="c-title">
  <span class="t-line">
    <button type="button" class="t-btn" class:muted class:epic class:rdy={ready} onclick={() => onpeek(item.id)}>{#each segments as s, i (i)}{#if s.m}<mark>{s.t}</mark>{:else}{s.t}{/if}{/each}</button>
    {#if epic && kids > 0}
      <span class="pn">{done}/{kids}</span>
      <span class="prog" title="{done} of {kids} children closed"><i class="pct-{pct}"></i></span>
    {/if}
    {#if row && collapsed}
      {#if row.descCount > 0}<span class="cnt">({row.descCount})</span>{/if}
      {#if row.attention}
        <span
          class="dot"
          data-attn={row.attention}
          title={row.attention === "danger" ? "Contains blocked issues" : "Contains issues waiting on a decision"}
        ></span>
      {/if}
    {/if}
  </span>
</span>

<style>
  .c-title {
    order: 6;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .t-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .t-line > *:not(.t-btn) {
    flex: none;
  }
  .t-btn {
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
    font-size: var(--text-base);
  }
  .t-btn.muted {
    color: var(--text-muted);
  }
  .t-btn.epic {
    font-weight: 600;
  }
  /* Ready: the title keeps its colour and gets a green underline. */
  .t-btn.rdy {
    text-decoration: underline;
    text-decoration-color: var(--success);
    text-decoration-thickness: 2px;
    text-underline-offset: 4px;
  }
  .cnt {
    font-size: var(--text-xs);
    color: var(--text-faint);
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
  }
  .dot[data-attn="danger"] {
    background: var(--danger);
  }
  .dot[data-attn="warning"] {
    background: var(--warning);
  }
  .pn {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .prog {
    width: 48px;
    height: 4px;
    border-radius: 2px;
    background: var(--border);
    overflow: hidden;
    display: inline-block;
  }
  .prog i {
    display: block;
    height: 100%;
    background: var(--success);
  }
  mark {
    background: var(--warning-subtle);
    color: inherit;
    border-radius: 2px;
  }
</style>
