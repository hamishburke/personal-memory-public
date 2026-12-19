<script lang="ts">
  import type { QueryResult } from '../lib/types';
  import { app, copyText } from '../lib/store.svelte';
  import { aws } from '../lib/links';
  import { bytes, fmt } from '../lib/format';
  import Table from './Table.svelte';
  import FilterChips from './FilterChips.svelte';
  import Chart from './Chart.svelte';
  let { result, clear, choice = $bindable('') }: { choice?: string; result: QueryResult; clear: () => void } = $props();
  let copied = $state('');
  let selected = $state<string | null>(null);
  const numeric = $derived(result.columns.flatMap((_, i) => {
    const values = result.rows.map(row => row[i]?.trim()).filter(Boolean);
    return values.length && values.every(v => Number.isFinite(Number(v))) ? [i] : [];
  }));
  const measure = $derived(numeric.find(i => i > 0));
  const temporal = $derived(/^\d{4}-\d\d-\d\d$/.test(result.rows[0]?.[0] ?? ''));
  const viz = $derived(measure == null ? 'table' : choice || (temporal ? 'line' : 'bar'));
  const rows = $derived(selected === null ? result.rows : result.rows.filter(row => row[0] === selected));
  function toggle(x: string) { copied = ''; selected = selected === x ? null : x; }
  async function copy() {
    const csv = [result.columns, ...rows].map(row =>
      row.map(v => `"${v.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    copied = await copyText(csv, 'CSV');
  }
</script>
<div class="controls">
  {#each ['table','bar','line','area','pie','scatter'] as type}
    <button aria-pressed={viz === type} disabled={measure == null && type !== 'table'}
      onclick={() => choice = type}>{type}</button>
  {/each}
  <span class="grow"></span>
  <button class="mono" onclick={() => document.getElementById('query-rows')?.scrollIntoView()}>
    {fmt(rows.length)} {rows.length === 1 ? 'row' : 'rows'}
  </button>
  {#if app.summary}
    <a class="mono" target="_blank" rel="noreferrer" href={aws(app.summary.region).history}>
      {bytes(result.scannedBytes)} scanned / {fmt(result.engineMs)} ms
    </a>
  {/if}
  <span role="status">{copied}</span>
  <button disabled={!rows.length} onclick={copy}>Copy CSV</button><button onclick={clear}>Clear</button>
</div>
{#if result.rows.length === 5000}<p class="warn">Display and CSV limited to the first 5,000 rows.</p>{/if}
{#if viz !== 'table' && measure != null}
  <Chart {result} {measure} {viz} {selected} {toggle} />
{/if}
<div id="query-rows"></div>
<FilterChips filters={[[result.columns[0] || 'x', selected === '' ? '(blank)' : selected, () => { selected = null; copied = ''; }]]} />
<Table headers={result.columns} {numeric} empty={rows.length ? '' : 'No rows returned.'}>
  {#each rows as row}
    <tr>
      {#each row as value, i}
        <td class="mono" class:num={numeric.includes(i)}>
          {#if i === 0}
            <button data-row class="plain mono" aria-pressed={selected === value} onclick={() => toggle(value)}>
              {value || '(blank)'}
            </button>
          {:else}{value}{/if}
        </td>
      {/each}
    </tr>
  {/each}
</Table>
