<script lang="ts">
  import type { ListItem } from "../../lib/api/types";
  import { infoTags } from "../../lib/issues/rowinfo";
  import type { EdgeKind, IssueRow } from "../../lib/issues/tree";

  interface Props {
    item: ListItem;
    /** The placement: under its blocker the row already says "blocked", so the tag is left out there. */
    row: IssueRow;
    now: number;
    /** The list's shared id prefix, dropped from the id a handed-off dispute names. */
    prefix: string;
    /** The two-line layout keeps its fixed 156px cell, even empty (TreeRow sizes it). */
    narrow?: boolean;
  }

  let { item, row, now, prefix, narrow = false }: Props = $props();

  const lastEdge = $derived<EdgeKind>(row.edges[row.edges.length - 1] ?? "child");
  const tags = $derived(infoTags(item, now, { prefix, showBlocked: lastEdge === "child" }));
</script>

<!-- The state of the bead as text-only tags; a plain open bead leaves the cell empty. -->
{#if tags.length > 0 || narrow}
<span class="info" data-info>
  {#each tags as t (t.kind)}
    {#if t.kind === "blocked"}
      <span class="tag blk" data-tag="blocked" title={t.title}>
        <svg class="gi" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M4.2 8h7.6" /></svg>{#if t.count > 0}({t.count}){/if}
      </span>
    {:else if t.kind === "deferred"}
      <span class="tag def" data-tag="deferred" data-deferred title={t.title}>
        <svg class="gi" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
          ><path d="M8 1.5v13M2.4 4.75l11.2 6.5M2.4 11.25l11.2-6.5M6.3 2.6L8 4.2l1.7-1.6M6.3 13.4L8 11.8l1.7 1.6" /></svg
        >{#if t.date}until {t.date}{/if}
      </span>
    {:else if t.kind === "waiting"}
      <span class="tag wait" data-tag="waiting" title={t.title}>Waiting</span>
    {:else if t.kind === "progress"}
      <span class="tag prog" data-tag="progress">In progress</span>
    {:else}
      <span class="tag disp" data-tag="disputed" data-disputed title={t.title}>{t.text}</span>
    {/if}
  {/each}
</span>
{/if}

<style>
  /* As wide as its tags need, up to 156px (longer text truncates inside); a bead with no tag renders no
     column at all, so the title and the labels take its room. */
  .info {
    order: 7;
    max-width: 156px;
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    overflow: hidden;
  }
  /* Plain inline text: the glyph below sits on the text baseline, not centred on the line box. */
  .tag {
    display: inline-block;
    padding: 0;
    font-size: var(--text-xs);
    font-weight: 500;
    line-height: 16px;
    white-space: nowrap;
    min-width: 0;
  }
  .tag.disp {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* The two custom glyphs follow the text size (0.8em, about 9px) and are centred on its cap height. */
  .gi {
    display: inline-block;
    width: 0.8em;
    height: 0.8em;
    vertical-align: -0.16em;
    margin-right: 3px;
  }
  .tag.blk {
    color: var(--danger);
  }
  .tag.def {
    color: var(--text-muted);
  }
  .tag.wait {
    color: var(--wait);
  }
  .tag.prog {
    color: var(--accent);
  }
  .tag.disp {
    color: var(--warning);
  }
</style>
