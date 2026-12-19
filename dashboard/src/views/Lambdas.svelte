<script lang="ts">
  import type { Summary } from '../lib/types';
  import { app } from '../lib/store.svelte';
  import { functionLabel } from '../lib/operations';
  import { aws } from '../lib/links';
  import { fmt, relative } from '../lib/format';
  import Table from '../components/Table.svelte';
  import StateChip from '../components/StateChip.svelte';
  import FilterChips from '../components/FilterChips.svelte';
  import Detail from '../components/Detail.svelte';
  import Icon from '../components/Icon.svelte';
  let { summary }: { summary: Summary } = $props();
  let open = $state('');
  const rows = $derived(summary.lambdas.filter(fn => (!app.errorsOnly || (fn.errors ?? 0) > 0) &&
    (!app.lambdaState || (fn.state ?? 'Unknown') === app.lambdaState)));
</script>
<div class="controls">
  <span class="muted">CloudWatch · last 24 hours</span>
  <button aria-pressed={app.errorsOnly} onclick={() => app.errorsOnly = !app.errorsOnly}>
    Only functions with errors
  </button>
</div>
<FilterChips filters={[
  ['state', app.lambdaState, () => app.lambdaState = ''],
  ['errors', app.errorsOnly ? 'nonzero' : '', () => app.errorsOnly = false]
]} />
{#if summary.lambdas.some(fn => fn.errors === null)}
  <p class="muted">A dash means CloudWatch returned no reading. The errors filter excludes those functions.</p>
{/if}
<div class="lambdaTable">
<Table headers={['Function','State','Invocations','Errors','Avg duration (ms)','Memory (MB)']} numeric={[2,3,4,5]}
  empty={rows.length ? '' : summary.lambdas.length ? 'No matching functions. Clear a filter to see more.' : summary.availability && !summary.availability.lambdas ? 'Lambda inventory unavailable.' : 'No Lambda functions returned.'}>
  {#each rows as fn (fn.name)}
    {@const url = aws(summary.region).lambda(fn.name)}
    {@const label = functionLabel(fn.name)}
    {@const state = fn.state ?? 'Unknown'}
    {@const expanded = open === fn.name}
    <tr>
      <td><button data-row class="plain" title={fn.name} aria-expanded={expanded} onclick={() => open = expanded ? '' : fn.name}>
        <Icon name={expanded ? 'down' : 'right'} />{label}
      </button></td>
      <td><StateChip word={state} onclick={() => app.lambdaState = app.lambdaState === state ? '' : state} /></td>
      {#each [fn.invocations, fn.errors, fn.avgDuration, fn.memory] as value}
        <td class="num"><a class:muted={value === 0 || value === null} href={url} target="_blank" rel="noreferrer">{#if value === null}<span aria-label="No reading">—</span>{:else}{fmt(value)}{/if}</a></td>
      {/each}
    </tr>
    {#if expanded}
      <Detail columns={6}>
        <a class="mono" href={url} target="_blank" rel="noreferrer">
          {fn.name}<br />{fn.runtime} / Timeout {fmt(fn.timeout)} s / Code {fmt(fn.codeSize)} bytes /
          Modified {fn.lastModified ? relative(fn.lastModified) : 'unknown'} / Open Lambda<Icon name="link" />
        </a>
      </Detail>
    {/if}
  {/each}
</Table>
</div>