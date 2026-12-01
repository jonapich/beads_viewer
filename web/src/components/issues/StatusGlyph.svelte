<script lang="ts">
  import type { DisplayStatus } from "../../lib/issues/model";
  import { GLYPH, STATUS_NAME } from "../../lib/issues/present";

  let { status }: { status: DisplayStatus } = $props();
</script>

<span class="sg" data-status={status} title={STATUS_NAME[status]}>{GLYPH[status]}</span>

<style>
  .sg {
    order: 3;
    width: 16px;
    flex: none;
    text-align: center;
    font-size: 13px;
    line-height: 1;
  }
  .sg[data-status="open"] {
    color: var(--text-muted);
  }
  .sg[data-status="in_progress"] {
    color: var(--accent);
  }
  .sg[data-status="blocked"] {
    color: var(--danger);
  }
  .sg[data-status="closed"] {
    color: var(--success);
  }
  .sg[data-status="deferred"] {
    color: var(--text-faint);
  }
</style>
