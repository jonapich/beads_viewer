<script lang="ts">
  import { markInlines } from "../../lib/glossary";
  import { getMatcher } from "../../lib/glossary.svelte";
  import { parseInline } from "../../lib/markdown";
  import Inlines from "./Inlines.svelte";

  /** One run of inline Markdown (code, **strong**, links): a sign-off line, a close reason, a decision question. */
  let { src, glossary = true }: { src: string; glossary?: boolean } = $props();

  const parsed = $derived(parseInline(src));
  const nodes = $derived(glossary ? markInlines(parsed, getMatcher()) : parsed);
</script>

<Inlines {nodes} />
