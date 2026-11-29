<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    /** The header's name: "Waiting", later "Deferred". The button reads "<label> · <count>". */
    label: string;
    /** Rows in the section. */
    count: number;
    /** The body is shown; the owner keeps this per tab, so it survives tab switches and reloads. */
    open: boolean;
    ontoggle: () => void;
    /** For data-section, to tell two sections of one list apart (e2e and styling hooks). */
    name: string;
    children: Snippet;
  }

  let { label, count, open, ontoggle, name, children }: Props = $props();
</script>

<!-- A collapsible part of a desk list below its main rows (Waiting, later Deferred). Collapsed by
     default: the owner passes open=false until the user opens it. -->
<div class="sec" data-section={name}>
  <button type="button" class="head" aria-expanded={open} aria-controls={open ? `desk-section-${name}` : undefined} onclick={ontoggle}>
    <span class="glyph" aria-hidden="true">{open ? "▾" : "▸"}</span>
    <span>{label} · {count}</span>
  </button>
  {#if open}
    <div id="desk-section-{name}" class="body">{@render children()}</div>
  {/if}
</div>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    height: 28px;
    padding: 0 var(--space-3);
    border: 0;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: var(--text-sm);
    color: var(--text-muted);
    text-align: left;
    cursor: pointer;
  }
  .head:hover {
    background: var(--bg-hover);
  }
  .glyph {
    flex: none;
    width: 12px;
  }
</style>
