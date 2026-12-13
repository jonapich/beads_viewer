<script lang="ts">
  import { withArticle } from "../../lib/desk/desk";
  import NeedsCard from "./NeedsCard.svelte";

  interface Props {
    kind: "approved" | "disputed" | "answered" | "rejected" | "deferred" | "changes";
    /** The follow-up bead a dispute filed. */
    followUp?: string;
    /** For a bead sent back for changes: the artifact it now waits on, when it has a wait. */
    waitOn?: string;
  }

  let { kind, followUp, waitOn }: Props = $props();
</script>

<!-- The one-line note that stands where the card was, for the rest of this visit. View state, not API data. -->
<NeedsCard tone={kind === "disputed" || kind === "rejected" ? "danger" : "success"} label="Done" compact bell={false}>
  {#snippet title()}
    {#if kind === "approved"}✓ Approved just now
    {:else if kind === "answered"}✓ Answered just now
    {:else if kind === "rejected"}Rejected and closed
    {:else if kind === "deferred"}✓ Deferred just now
    {:else if kind === "changes"}↩ Sent back for changes just now{#if waitOn}{" · waiting on "}{withArticle(waitOn)}{/if}
    {:else}Disputed just now{#if followUp}{" · follow-up "}<a href="/issues/{encodeURIComponent(followUp)}">{followUp}</a>{/if}{/if}
  {/snippet}
</NeedsCard>
