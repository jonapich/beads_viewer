<script lang="ts">
  import type { DecisionInfo } from "../../lib/api/types";
  import { answerKey, changesKey, optionKey, type IssueActions } from "../../lib/issues/actions.svelte";
  import DecisionForm from "../issues/DecisionForm.svelte";
  import DesignActions from "../issues/DesignActions.svelte";
  import InlineText from "./InlineText.svelte";
  import NeedsCard from "./NeedsCard.svelte";

  interface Props {
    id: string;
    /** The issue title: the question when the description has none. */
    issueTitle: string;
    decision: DecisionInfo;
    actions: IssueActions;
    /** Any write on this issue is in flight; defaults to the quick actions' own state. */
    busy?: boolean;
    /** The tracker (or this issue) takes no writes. */
    readOnly: boolean;
    /** Hands a started write to the page, which keeps focus and shows the "done" note once it landed. */
    onwrite: (write: Promise<boolean>, kind: "answered" | "approved") => void;
  }

  let { id, issueTitle, decision, actions, readOnly, busy: busyProp, onwrite }: Props = $props();

  /** The card's title by awaiting label; needs-decision (and anything unknown) reads "Needs your decision". */
  const TITLE: Record<string, string> = {
    "needs-spec": "Needs your spec decision",
    "needs-design": "Needs your design review",
    "needs-playtest": "Needs your playtest",
  };

  // The page passes its combined busy state (a field edit in flight counts too).
  const busy = $derived(busyProp ?? actions.isBusy(id));
  // A needs-design bead with nothing the agent still owes (a waiting one is still a plain answer form).
  const review = $derived(decision.label === "needs-design" && !decision.waiting);
</script>

<NeedsCard tone="accent" label="Decision" sub={decision.waiting_on ? `Waiting on: ${decision.waiting_on}` : undefined}>
  {#snippet title()}{TITLE[decision.label] ?? "Needs your decision"}{/snippet}
  <p class="q"><InlineText src={decision.question ?? issueTitle} /></p>
  {#if review}
    <!-- A design review: approve the mock (the answer "approved") or ask for changes (a user comment, the card stays). -->
    <DesignActions
      issueId={id}
      {busy}
      disabled={readOnly}
      open={actions.changesOpen === id}
      text={actions.getDraft(changesKey(id))}
      onapprove={() => onwrite(actions.approveMock(id), "approved")}
      onopen={() => actions.openChanges(id)}
      oncancel={() => actions.closeChanges()}
      ontext={(v) => actions.setDraft(changesKey(id), v)}
      onrequest={(text) => void actions.requestChanges(id, text)}
    />
  {/if}
  <!-- The shared decision form (beads-c2o.19): the same component and wiring as the peek drawer. A design review
       with no options to pick from has no free-text answer: its two buttons are the answers. -->
  {#if !review || decision.options.length > 0}
    <DecisionForm
      issueId={id}
      {decision}
      {busy}
      disabled={readOnly}
      option={actions.getDraft(optionKey(id))}
      text={actions.getDraft(answerKey(id))}
      onoption={(k) => actions.setDraft(optionKey(id), k)}
      ontext={(v) => actions.setDraft(answerKey(id), v)}
      onanswer={(a) => onwrite(actions.answer(id, a), "answered")}
    />
  {/if}
</NeedsCard>

<style>
  .q {
    margin: var(--space-2) 0 0;
    font-size: var(--text-base);
    font-weight: 600;
  }
</style>
