<script lang="ts">
  import { markRefInlines } from "../../lib/beadrefs";
  import { getRefMatcher } from "../../lib/beadrefs.svelte";
  import { markInlines } from "../../lib/glossary";
  import { getMatcher } from "../../lib/glossary.svelte";
  import { parseInline } from "../../lib/markdown";
  import Inlines from "./Inlines.svelte";

  /** One run of inline Markdown (code, **strong**, links): a sign-off line, a close reason, a decision question. */
  let { src, glossary = true, refs = true }: { src: string; glossary?: boolean; refs?: boolean } = $props();

  const parsed = $derived(parseInline(src));
  const withRefs = $derived(refs ? markRefInlines(parsed, getRefMatcher()) : parsed);
  const nodes = $derived(glossary ? markInlines(withRefs, getMatcher()) : withRefs);
</script>

<Inlines {nodes} />
