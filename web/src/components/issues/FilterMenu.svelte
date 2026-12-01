<script lang="ts">
  import {
    facetMode,
    facetOptions,
    FILTER_NAMES,
    STATE_LABELS,
    toggleExclude,
    toggleInclude,
    type FacetKey,
    type FilterKey,
  } from "../../lib/issues/chips";
  import { STATE_FILTERS, type ListFilters, type StateFilter } from "../../lib/issues/filter";
  import type { Facets } from "../../lib/issues/model";

  interface Props {
    filterKey: FilterKey;
    filters: ListFilters;
    facets: Facets;
    onchange: (f: ListFilters) => void;
  }

  /** One pickable value of a facet: a checkbox to include it, a button to exclude it. */
  interface Row {
    value: string | number;
    label: string;
    count: number | null;
    included: boolean;
    excluded: boolean;
  }

  let { filterKey, filters, facets, onchange }: Props = $props();

  let search = $state("");

  const searchable = $derived(filterKey === "label");
  const rows = $derived.by((): Row[] => {
    if (filterKey === "priority") {
      return [0, 1, 2, 3, 4].map((p) => {
        const m = facetMode(filters, "priority", p);
        return { value: p, label: `P${p}`, count: null, included: m === "include", excluded: m === "exclude" };
      });
    }
    if (filterKey === "type") {
      return facetOptions(facets.types, filters.type, "", filters.notType).map((o) => ({
        value: o.value,
        label: o.label,
        count: o.count,
        included: o.selected,
        excluded: o.excluded,
      }));
    }
    if (filterKey === "label") {
      return facetOptions(facets.labels, filters.label, search, filters.notLabel).map((o) => ({
        value: o.value,
        label: o.label,
        count: o.count,
        included: o.selected,
        excluded: o.excluded,
      }));
    }
    return [];
  });

  function include(value: string | number): void {
    onchange(toggleInclude(filters, filterKey as FacetKey, value));
  }
  function exclude(value: string | number): void {
    onchange(toggleExclude(filters, filterKey as FacetKey, value));
  }
</script>

<div class="pop" role="group" aria-label="{FILTER_NAMES[filterKey]} filter">
  {#if filterKey === "state"}
    {#each STATE_FILTERS as s (s)}
      <label class="opt">
        <input
          type="radio"
          name="state-filter"
          value={s}
          checked={filters.state === s}
          onchange={() => onchange({ ...filters, state: s as StateFilter })}
        />
        {STATE_LABELS[s]}
      </label>
    {/each}
  {:else}
    {#if searchable}
      <input
        class="find"
        type="text"
        placeholder="Filter {FILTER_NAMES[filterKey].toLowerCase()}s"
        aria-label="Filter {FILTER_NAMES[filterKey].toLowerCase()} list"
        autocomplete="off"
        bind:value={search}
      />
    {/if}
    {#each rows as r (r.value)}
      <div class="row" class:excluded={r.excluded}>
        <label class="opt">
          <input type="checkbox" checked={r.included} onchange={() => include(r.value)} />
          <span class="name">{r.label}</span>
          {#if r.count !== null}<span class="cnt">{r.count}</span>{/if}
        </label>
        <button
          type="button"
          class="exc"
          data-exclude={r.value}
          aria-pressed={r.excluded}
          aria-label="Exclude {r.label}"
          title={r.excluded ? "Excluded: click to stop excluding" : "Exclude this value"}
          onclick={() => exclude(r.value)}>&minus;</button
        >
      </div>
    {:else}
      <p class="none">Nothing to pick</p>
    {/each}
  {/if}
</div>
<style>
  .pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 50;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-pop);
    padding: 6px;
    min-width: 190px;
    max-width: min(320px, calc(100vw - 16px));
    max-height: 340px;
    overflow: auto;
  }
  .row {
    display: flex;
    align-items: center;
  }
  .row .opt {
    flex: 1 1 auto;
    min-width: 0;
  }
  .row.excluded .name {
    text-decoration: line-through;
    color: var(--text-faint);
  }
  .exc {
    flex: none;
    width: 24px;
    height: 24px;
    margin-left: 4px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-faint);
    font-size: var(--text-sm);
    line-height: 1;
    cursor: pointer;
  }
  .exc:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .exc[aria-pressed="true"] {
    border-color: var(--danger);
    color: var(--danger);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .opt:hover {
    background: var(--bg-hover);
  }
  .opt input {
    margin: 0;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cnt {
    margin-left: auto;
    font-size: var(--text-xs);
    color: var(--text-faint);
  }
  .find {
    width: 100%;
    height: 28px;
    margin-bottom: 4px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font: inherit;
    color: inherit;
  }
  .none {
    margin: 4px 8px;
    font-size: var(--text-sm);
    color: var(--text-faint);
  }
</style>
