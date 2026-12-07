<script lang="ts">
  import { appCaps } from "../../lib/desk/nav-counts.svelte";
  import { fileStats, requestStat } from "../../lib/files.svelte";
  import FileChip from "./FileChip.svelte";
  import FileLink from "./FileLink.svelte";
  import RevealButton from "./RevealButton.svelte";
  import Thumb from "./Thumb.svelte";

  interface Props {
    /** The capture paths of a sign-off, as written. */
    captures: readonly string[];
    /** tile 144x96 (the sign-off card), compact 96x64 (the drawer). */
    size?: "tile" | "compact";
    /** A caption per capture, by index (the link notes); sign-offs pass none. */
    notes?: readonly (string | undefined)[];
  }
  let { captures, size = "tile", notes }: Props = $props();

  $effect(() => {
    if (!appCaps.files) return;
    for (const c of captures) requestStat(c);
  });

  /** A capture that failed to load as a picture: drawn as a chip instead. */
  let broken = $state<Record<string, boolean>>({});

  const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
</script>

{#snippet note(i: number)}
  {@const n = notes?.[i]}
  {#if n}<span class="note" title={n}>{n}</span>{/if}
{/snippet}

<!-- One lightbox group: the captures of this list step together. -->
<div class="strip" data-lightbox-group>
  {#each captures as c, i (i)}
    {@const stat = appCaps.files ? fileStats.get(c) : undefined}
    {@const framed = !appCaps.files || !stat || (stat.status === "ok" && !!stat.url && !broken[c] && (stat.kind === "image" || stat.kind === "video"))}
    <div class="cell {size}" class:wide={!framed}>
      {#if !appCaps.files}
        <span class="plain" title={c}>{baseName(c)}</span>
        {@render note(i)}
      {:else if !stat}
        <span class="ph {size}" aria-hidden="true"></span>
        {@render note(i)}
        <span class="nm">{baseName(c)}</span>
      {:else if stat.status === "ok" && stat.url && !broken[c] && (stat.kind === "image" || stat.kind === "video")}
        <Thumb {stat} alt={baseName(c)} {size} note={notes?.[i]} onerror={() => (broken[c] = true)} />
        {@render note(i)}
        <span class="nm" title={stat.abs}>{baseName(c)}<RevealButton abs={stat.abs ?? ""} /></span>
      {:else if stat.status === "ok" && stat.url && !broken[c]}
        <FileLink {stat} text={baseName(c)} />
        {@render note(i)}
      {:else}
        <FileChip stat={broken[c] ? { ...stat, status: "unsupported" } : stat} text={c} />
        {@render note(i)}
      {/if}
    </div>
  {/each}
</div>

<style>
  .strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
  }
  .cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .cell.tile {
    max-width: 144px;
  }
  .cell.compact {
    max-width: 96px;
  }
  /* A chip or a file link is as wide as its text, not as wide as a tile. */
  .cell.wide {
    max-width: 100%;
  }
  /* The link's note under the picture: at most two lines, the full text in the title. */
  .note {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: var(--text-xs);
    line-height: 1.35;
    color: var(--text);
  }
  .nm {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .plain {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
  .ph {
    display: block;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .ph.tile {
    width: 144px;
    height: 96px;
  }
  .ph.compact {
    width: 96px;
    height: 64px;
  }
</style>