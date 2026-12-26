<script lang="ts">
  import { app, loadBucket } from '../lib/store.svelte';
  import type { Summary } from '../lib/types';
  import { aws } from '../lib/links';
  import { fmt, costs, bytes } from '../lib/format';
  import { localStamp } from '../lib/operations';
  import { partColour } from '../lib/colours';
  import FilterChips from '../components/FilterChips.svelte';
  import Table from '../components/Table.svelte';
  let { summary }: { summary: Summary | null } = $props();
  const prefixes = $derived(Object.entries(app.bucket?.prefixes ?? {}).sort((a,b) => b[1].bytes - a[1].bytes));
  const estimate = $derived(costs(prefixes.map(([, entry]) => entry.bytes)));
  const rows = $derived((app.bucket?.newest ?? []).filter(o =>
    !app.prefix || ((o.key.includes('/') && o.key.split('/')[0]) || '(root)') === app.prefix));
</script>
{#if app.loadingBucket}
  <p class="skeleton" role="status">Listing your files…</p>
{:else if !app.bucket}
  <p>Bucket unavailable. Check your AWS session.</p><button onclick={loadBucket}>Retry storage</button>
{:else}
  <p class="muted">Select a prefix to filter recent objects. Estimates cover current objects only, not previous versions or requests.</p>
  {#if app.bucket.partial}<p class="warn">Listing capped at 50,000 objects. Prefix totals, newest objects, and storage cost estimates are partial.</p>{/if}
  {#if estimate.scale !== 1}<p class="muted">Estimated monthly storage in {estimate.unit}. US$1 = {fmt(estimate.scale)} {estimate.unit}.</p>{/if}
  {#if app.bucket.bytes}
    <div class="share" role="group" aria-label="Size by prefix">
      {#each prefixes as [key, entry], i (key)}<button aria-pressed={app.prefix === key} title={`${key}, ${bytes(entry.bytes)}`} aria-label={`${key}, ${bytes(entry.bytes)}`}
        class:dim={app.prefix && app.prefix !== key} style:flex-grow={entry.bytes / app.bucket.bytes} style:background={partColour(i)} onclick={() => app.prefix = app.prefix === key ? '' : key}></button>{/each}
    </div>
  {/if}
  <Table headers={['Prefix','Objects','Size',`Est. ${estimate.unit}/month`]} numeric={[1,2,3]}
    empty={prefixes.length ? '' : 'No bucket prefixes returned.'}>
    {#each prefixes as [key, entry], i}
      <tr>
        <td><button data-row class="plain mono" aria-pressed={app.prefix === key}
          onclick={() => app.prefix = app.prefix === key ? '' : key}><span class="who-dot" style:--who={partColour(i)}></span>{key === '(root)' ? key : key + '/'}</button></td>
        <td class="num">{fmt(entry.count)}</td><td class="num"><span title={`${fmt(entry.bytes)} bytes`}>{bytes(entry.bytes)}</span></td>
        <td class="num">{estimate.rows[i]}</td>
      </tr>
    {/each}
    <tr class="total">
      <td><button data-row class="plain" onclick={() => app.prefix = ''} title="Show all recent objects">{app.bucket.partial ? 'Subtotal' : 'Total'}</button></td>
      <td class="num">{fmt(app.bucket.total)}</td><td class="num"><span title={`${fmt(app.bucket.bytes)} bytes`}>{bytes(app.bucket.bytes)}</span></td>
      <td class="num">{estimate.total}</td>
    </tr>
  </Table>
  <h3 class="sub">{app.bucket.partial ? 'Newest in this listing' : 'Newest files'}</h3>
  {#if app.bucket.total > app.bucket.newest.length}<p class="muted">Filters apply to the {app.bucket.newest.length} newest objects in this listing.</p>{/if}
  <FilterChips filters={[['prefix', app.prefix, () => app.prefix = '']]} />
  <Table headers={['Key','Size','Modified']} numeric={[1,2]} empty={rows.length ? '' : 'No matching recent objects.'}>
    {#each rows as o}
      <tr>
        <td>{#if summary?.outputs.BucketName}<a data-row class="mono" target="_blank" rel="noreferrer"
          href={aws(summary.region).object(summary.outputs.BucketName, o.key)}>{o.key}</a>{:else}<span class="mono">{o.key}</span>{/if}</td>
        <td class="num"><span title={`${fmt(o.size)} bytes`}>{bytes(o.size)}</span></td><td class="num">{localStamp(Date.parse(o.modified))}</td>
      </tr>
    {/each}
  </Table>
{/if}