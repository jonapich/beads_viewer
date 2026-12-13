<script lang="ts">
  import type { TokenCost } from "../../lib/api/types";
  import { costSplit, countNoun, formatAgentMinutes, formatTokens, fullTokens, roleRows } from "../../lib/issues/cost";
  import Field from "./Field.svelte";

  interface Props {
    /** The agent token cost of the issue and its descendants (kind tokens comments). */
    cost: TokenCost;
  }

  let { cost }: Props = $props();

  const t = $derived(cost.total);
  const rows = $derived(roleRows(cost.total));
  const split = $derived(costSplit(cost));
</script>

<Field label="Agent cost" name="cost">
  <div class="cost">
    <div title={fullTokens(t.tokens)}><span class="n">{formatTokens(t.tokens)}</span> <span class="muted">tokens</span></div>
    <div class="sub">{countNoun(t.agents, "agent")} · {formatAgentMinutes(t.minutes)}</div>
    {#if rows.length > 0}
      <ul class="roles" aria-label="Cost by role">
        {#each rows as r (r.role)}
          <li>
            <span class="r" class:muted={r.role === "none"} title={r.title}>{r.label}</span>
            <span class="v" title={r.title}>{formatTokens(r.tokens)}</span>
            <span class="a" title={r.title}>×{r.agents}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if split}<div class="sub">{split}</div>{/if}
    {#if t.unknown_agents > 0}
      <div class="sub" title="These agents' records carry no token figure; the tokens comments in Activity say why">+{countNoun(t.unknown_agents, "agent")} without figures</div>
    {/if}
  </div>
</Field>

<style>
  .cost {
    flex: 1 1 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .n {
    font-size: var(--text-lg);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .sub,
  .muted,
  .a {
    color: var(--text-muted);
  }
  .sub {
    font-size: var(--text-sm);
  }
  .roles {
    list-style: none;
    margin: var(--space-1) 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 4ch;
    column-gap: var(--space-2);
    row-gap: 2px;
    font-size: var(--text-sm);
  }
  /* The rows share the list's columns; the title sits on each cell, since display: contents can drop an li's tooltip. */
  .roles li {
    display: contents;
  }
  .r {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .v,
  .a {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .a {
    font-size: var(--text-xs);
    align-self: center;
  }
</style>
