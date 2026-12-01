<script lang="ts">
  /**
   * The issue type as a small line icon, coloured by the --type-* tokens through [data-type]. The types
   * without a hue (spike, story, ...) stay muted; an unknown or custom type draws the diamond.
   */
  let { type, size = 16 }: { type: string; size?: number } = $props();
</script>

<svg
  class="ticon"
  data-type={type}
  viewBox="0 0 16 16"
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  role="img"
  aria-label={type}
>
  {#if type === "epic"}
    <path d="M9 1.5L3.5 9h4l-1 5.5L12.5 7h-4z" />
  {:else if type === "feature"}
    <path d="M8 1.8l1.9 4 4.3.5-3.2 3 .9 4.3L8 11.4l-3.9 2.2.9-4.3-3.2-3 4.3-.5z" />
  {:else if type === "bug"}
    <ellipse cx="8" cy="9.2" rx="3.2" ry="4.3" />
    <path d="M5.6 5.2L4 3.4M10.4 5.2L12 3.4M4.8 9H1.8M11.2 9h3M5.4 12.6l-1.8 1.6M10.6 12.6l1.8 1.6" />
  {:else if type === "task"}
    <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2" />
    <path d="M5.2 8.2l2 2 3.6-4" />
  {:else if type === "chore"}
    <circle cx="8" cy="8" r="2.4" />
    <path d="M8 1.5v2.3M8 12.2v2.3M1.5 8h2.3M12.2 8h2.3M3.4 3.4l1.6 1.6M11 11l1.6 1.6M12.6 3.4L11 5M5 11l-1.6 1.6" />
  {:else if type === "decision"}
    <path d="M5.4 6.1C5.4 4.4 6.5 3 8.1 3s2.7 1.1 2.7 2.6c0 2.2-2.7 2.4-2.7 4.6M8.1 13v.1" />
  {:else if type === "spike"}
    <circle cx="6.8" cy="6.8" r="4.3" />
    <path d="M10 10l4.2 4.2" />
  {:else if type === "story"}
    <circle cx="8" cy="5.2" r="2.7" />
    <path d="M2.8 14.2c0-3 2.3-4.8 5.2-4.8s5.2 1.8 5.2 4.8z" />
  {:else if type === "milestone"}
    <path d="M3.5 14.5V2M3.5 2.5h8.5l-2 3 2 3H3.5" />
  {:else if type === "message"}
    <path d="M2.5 3h11v7.5H7.2L4.5 13v-2.5h-2z" />
  {:else if type === "gate"}
    <path d="M4.5 2h7M4.5 14h7M5.5 2v1.5L8 8l-2.5 4.5V14M10.5 2v1.5L8 8l2.5 4.5V14" />
  {:else if type === "molecule"}
    <circle cx="8" cy="4" r="1.8" />
    <circle cx="3.8" cy="11.8" r="1.8" />
    <circle cx="12.2" cy="11.8" r="1.8" />
    <path d="M7.1 5.6l-2.4 4.6M8.9 5.6l2.4 4.6M5.6 11.8h4.8" />
  {:else if type === "event"}
    <path d="M1.5 8h3l1.5-4 3 8 1.5-4h4" />
  {:else}
    <path d="M8 2.2L13.8 8 8 13.8 2.2 8z" />
  {/if}
</svg>

<style>
  .ticon {
    flex: none;
    color: var(--text-muted);
  }
  .ticon[data-type="epic"] {
    color: var(--type-epic);
  }
  .ticon[data-type="feature"] {
    color: var(--type-feature);
  }
  .ticon[data-type="bug"] {
    color: var(--type-bug);
  }
  .ticon[data-type="task"] {
    color: var(--type-task);
  }
  .ticon[data-type="chore"] {
    color: var(--type-chore);
  }
  .ticon[data-type="decision"] {
    color: var(--type-decision);
  }
</style>
