<script lang="ts">
  interface Props {
    /** "deferred" or "deferred · Dec 6" (lib/issues/deferred deferPillText). */
    text: string;
    /** The reason the bead was deferred, as the tooltip. */
    reason?: string;
  }

  let { text, reason = "" }: Props = $props();
</script>

<!-- The pill every list shows on a bead the user set aside (bd defer, or a defer_until in the future). -->
<span class="dpill" data-deferred title={reason || undefined}>{text}</span>

<style>
  .dpill {
    flex: none;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    border: 1px solid color-mix(in srgb, var(--status-deferred) 40%, transparent);
    background: color-mix(in srgb, var(--status-deferred) 14%, transparent);
    color: var(--text-muted);
    font-size: var(--text-xs);
    line-height: 16px;
    white-space: nowrap;
  }
</style>
