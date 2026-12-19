<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { arrows } from '../lib/arrows';
  import { app, copyText, showFacts } from '../lib/store.svelte';
  import type { Fact } from '../lib/types';
  import { relative } from '../lib/format';
  import { localStamp } from '../lib/operations';
  let graph = $state(false);
  import FilterChips from '../components/FilterChips.svelte';
  import Table from '../components/Table.svelte';
  import Icon from '../components/Icon.svelte';
  import StateChip from '../components/StateChip.svelte';
  import Detail from '../components/Detail.svelte';
  import FactActions from '../components/FactActions.svelte';
  import Graph from './Graph.svelte';

  const filters = $derived(app.filters);
  const categories = $derived([...new Set(app.facts.map(f => f.category))].sort());
  const rows = $derived(app.facts.filter(f => (!filters.state || filters.state === f.status) &&
    (!filters.category || filters.category === f.category) &&
    f.statement.toLowerCase().includes(filters.search.trim().toLowerCase())));
  onMount(() => {
    if (app.expanded) document.getElementById('fact-' + app.expanded)?.focus();
  });
  async function reveal(id: string) {
    graph = false;
    if (!app.facts.some(f => f.id === id)) { app.notice = 'Linked fact unavailable.'; return; }
    if (rows.some(f => f.id === id)) app.expanded = id;
    else showFacts('', '', id);
    await tick();
    document.getElementById('fact-' + id)?.focus();
  }
</script>
<div class="controls">
  <select aria-label="Filter by status" bind:value={filters.state}>
    <option value="">All statuses</option>
    {#each ['active','proposed','rejected','retracted','superseded'] as state}<option>{state}</option>{/each}
  </select>
  <select aria-label="Filter by category" bind:value={filters.category}>
    <option value="">All categories</option>
    {#each categories as c}<option>{c}</option>{/each}
  </select>
  <input onkeydown={event => { if (event.key === 'Escape') filters.search = ''; }} type="search" bind:value={filters.search} aria-label="Search statement" placeholder="Search statement" />
  <button aria-pressed={graph} onclick={() => graph = !graph}>{graph ? 'Show list' : 'Show graph'}</button>
</div>
<div class="resultbar">
  <span role="status">{rows.length} of {app.facts.length} facts</span>
  <span class="muted" id="fact-keys">{graph ? 'Choose a point to open its fact.' : 'Use ↑ and ↓ to move, Enter to expand.'}</span>
  {#if filters.search || filters.category || filters.state}<button class="textlink" onclick={() => showFacts()}>Clear all</button>{/if}
</div>
<FilterChips filters={[
  ['status', filters.state, () => filters.state = ''],
  ['category', filters.category, () => filters.category = '']
]} />
{#snippet chips(f: Fact, secondary = false)}
  {#if filters.category !== f.category}
    <button class="chip" tabindex={secondary ? -1 : 0} data-step={secondary || undefined} onclick={() => filters.category = filters.category === f.category ? '' : f.category}>{f.category}</button>
  {/if}
  {#if filters.state !== f.status}
    <StateChip {secondary} word={f.status} onclick={() => filters.state = filters.state === f.status ? '' : f.status} />
  {/if}
{/snippet}
{#if graph && rows.length}
  <Graph facts={rows} {reveal} />
{:else}
<div class="factTable" use:arrows>
<Table headers={['Statement','Category / status']} empty={rows.length ? '' : filters.state === 'proposed' && !filters.category && !filters.search ? 'No proposals waiting for review.' : 'No matching facts. Change or clear the filters.'}>
  {#each rows as f (f.id)}
    {@const expanded = app.expanded === f.id}
    <tr>
      <td><button data-row data-step class="plain" aria-describedby="fact-keys" id={'fact-' + f.id} aria-expanded={expanded}
        onclick={() => app.expanded = expanded ? '' : f.id}>
        <Icon name={expanded ? 'down' : 'right'} />{f.statement}
      </button></td>
      <td>{#if !expanded}<div class="pair">{@render chips(f, true)}</div>{/if}</td>
    </tr>
    {#if expanded}
      <Detail columns={2}>
        <div class="controls">
          <button class="plain mono" title="Copy ID" onclick={() => copyText(f.id, 'Fact ID').then(message => app.notice = message)}>{f.id}</button>
          {@render chips(f)}
          <span>Confidence: {f.confidence ?? 'medium'}</span>
          <button class="plain mono" title={'Copy ' + f.updatedAt} onclick={() => copyText(f.updatedAt, 'Timestamp').then(message => app.notice = message)}>
            Updated {localStamp(Date.parse(f.updatedAt))} ({relative(f.updatedAt)})
          </button>
        </div>
        {#each [['Supersedes', f.supersedes], ['Superseded by', f.supersededBy]] as [label, id]}
          {#if id}<button class="plain mono" onclick={() => reveal(id)}>{label}: {id}</button>{/if}
        {/each}
        <p>Asserted by <span class="mono">{f.assertedBy}</span> via <span class="mono">{f.provenance?.source ?? 'unknown'}</span></p>
        {#if f.kind || f.sensitivity}<p>{f.kind ?? 'Unclassified'} · {f.sensitivity ?? 'Sensitivity unknown'}</p>{/if}
        {#if f.kind === 'agent_instruction'}<p>Archival only. Approval does not grant authority.</p>{/if}
        {#if f.attribute}<p>{f.subject} / {f.attribute}: {f.value}</p>{/if}
        <p>Reported basis: {f.provenance?.basis ?? 'unknown'} {f.provenance?.origin ?? ''}
          {#if f.provenance?.observedAt} · Observed {f.provenance.observedAt}{/if}
          {#if f.provenance?.lastVerifiedAt} · Verified {f.provenance.lastVerifiedAt}{/if}
          {#if f.revision} · Revision: {f.revision}{/if}
          {#if f.validFrom} · From {f.validFrom}{/if}
          {#if f.expiresAt} · Expires {f.expiresAt}{/if}
        </p>
        {#if f.disputes?.length}<p>Approval withholds both accounts from current recall while disputed.</p>{/if}
        {#each f.disputes ?? [] as id}<button class="plain mono" onclick={() => reveal(id)}>Disputes: {id}</button>{/each}
        {#each f.dependsOn ?? [] as id}<button class="plain mono" onclick={() => reveal(id)}>Depends on: {id}</button>{/each}
        {#if f.provenance?.evidence}<p>Evidence: {f.provenance.evidence}</p>{/if}
        {#each f.conflicts ?? [] as conflict}
          <p class="warn">Possible conflict: {conflict.reason}</p>
          <button class="plain" onclick={() => reveal(conflict.factId)}>{conflict.statement}</button>
        {/each}
        {#key app.revision}<FactActions fact={f} />{/key}
      </Detail>
    {/if}
  {/each}
</Table>
</div>
{/if}
