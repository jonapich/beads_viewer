<script lang="ts">
  import { onDestroy } from "svelte";
  import { copyText } from "../../lib/copy";
  import { toasts } from "../../lib/toasts.svelte";
  import type { ListItem } from "../../lib/api/types";
  import TypeIcon from "./TypeIcon.svelte";

  /** How long the "Copied <id>" confirmation stays next to the icon. */
  const COPIED_FLASH_MS = 1200;

  let { item }: { item: Pick<ListItem, "id" | "issue_type" | "status"> } = $props();

  const closed = $derived(item.status === "closed");
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The first column of the row: the type icon, or a green check once the bead is closed. Pressing it
  // copies the full id (the row shows it without the project prefix). The confirmation is the inline flash,
  // so only a failure raises a toast.
  async function copy(e: MouseEvent): Promise<void> {
    e.stopPropagation();
    e.preventDefault();
    const quiet = { push: (kind: Parameters<typeof toasts.push>[0], text: string) => (kind === "success" ? undefined : toasts.push(kind, text)) };
    if (!(await copyText(item.id, "", { clipboard: navigator.clipboard, toasts: quiet }))) return;
    copied = true;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = false), COPIED_FLASH_MS);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<!-- No title: the type icon has no hover tooltip. -->
<button type="button" class="ty" class:copied class:closed data-type-slot aria-label="Copy id {item.id}" onclick={(e) => void copy(e)}>
  {#if closed}
    <svg class="chk" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="closed"><path d="M3 8.5l3.2 3.2L13 4.5" /></svg>
  {:else}
    <TypeIcon type={item.issue_type} size={14} />
  {/if}
  {#if copied}<span class="pop" role="status">Copied {item.id}</span>{/if}
</button>

<style>
  .ty {
    order: 3;
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .ty:hover {
    background: var(--bg-hover);
  }
  .ty.copied {
    background: var(--success-subtle);
  }
  :global(.row.sel) .ty:hover {
    background: color-mix(in srgb, var(--text) 10%, transparent);
  }
  .ty.closed {
    color: var(--success);
  }
  .chk {
    flex: none;
  }
  .pop {
    position: absolute;
    left: calc(100% + 6px);
    top: 50%;
    transform: translateY(-50%);
    z-index: 5;
    padding: 4px 8px;
    border-radius: 5px;
    background: var(--success);
    color: var(--on-accent);
    font: 600 var(--text-sm) / 1.3 var(--font-sans);
    white-space: nowrap;
    box-shadow: var(--shadow-pop);
    pointer-events: none;
  }
</style>
