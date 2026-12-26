<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { arrows } from '../lib/arrows';
  import { app, colourOf, copyText, showFacts } from '../lib/store.svelte';
  import type { Fact } from '../lib/types';
  import { localStamp } from '../lib/operations';
  import { basisWord, category, from, stateWord } from '../../../src/core/words';
  import { recall, remember } from '../lib/shape';
  import Hold from '../components/Hold.svelte';
  import Dot from '../components/Dot.svelte';
  import Table from '../components/Table.svelte';
  import Detail from '../components/Detail.svelte';
  import FactActions from '../components/FactActions.svelte';
  import Graph from './Graph.svelte';

  const loading = $derived(!app.revision);
  $effect(() => { if (!loading && !graph) remember('facts', rows.length); });
  let graph = $state(false);
  // Beside the list on a wide screen, under the fact on a narrow one.
  const wide = matchMedia('(min-width: 1000px)');
  let beside = $state(wide.matches);
  const filters = $derived(app.filters);
  const rows = $derived(app.facts.filter(f => (!filters.state || filters.state === f.status) &&
    (!filters.category || filters.category === f.category) &&
    (!filters.from || filters.from === from(f.assertedBy)) &&
    f.statement.toLowerCase().includes(filters.search.trim().toLowerCase())));
  const origins = $derived([...new Set(rows.map(f => from(f.assertedBy)))]);
  const chosen = $derived(rows.find(f => f.id === app.expanded));
  onMount(() => {
    const resized = () => beside = wide.matches;
    wide.addEventListener('change', resized);
    if (app.expanded) document.getElementById('fact-' + app.expanded)?.focus();
    return () => wide.removeEventListener('change', resized);
  });
  async function reveal(id: string) {
    graph = false;
    if (!app.facts.some(f => f.id === id)) { app.notice = 'Linked fact unavailable.'; return; }
    if (rows.some(f => f.id === id)) app.expanded = id;
    else showFacts('', '', id);
    await tick();
    document.getElementById('fact-' + id)?.focus();
  }
  const statement = (id: string) => app.facts.find(f => f.id === id)?.statement ?? id;
  const links = (f: Fact): [string, string][] => [
    ...(f.supersedes ? [['Replaces', f.supersedes]] : []), ...(f.supersededBy ? [['Replaced by', f.supersededBy]] : []),
    ...(f.disputes ?? []).map(id => ['Disputes', id]), ...(f.dependsOn ?? []).map(id => ['Depends on', id]),
  ] as [string, string][];
</script>
{#snippet about(f: Fact)}
  <div class="fact-detail" class:on-pink={f.status === 'proposed'}>
    {#if beside}<div class="named"><Dot name={from(f.assertedBy)} small /><span><strong>{f.assertedBy === 'user' ? 'You added this' : `${from(f.assertedBy)} suggested this`}</strong><br /><span class="small muted">{stateWord(f.status)}</span></span></div><h2>{f.statement}</h2>{/if}
    <dl>
      {#if !beside}<dt>From</dt><dd>{from(f.assertedBy)}</dd>{/if}
      {#if f.provenance?.evidence}<dt>Because</dt><dd>{f.provenance.evidence}</dd>{/if}
      <dt>Basis</dt><dd>{basisWord(f.provenance?.basis)}{f.provenance?.origin ? `, in ${f.provenance.origin}` : ''}</dd>
      <dt>Category</dt><dd>{category(f.category)}</dd>
      <dt>Confidence</dt><dd>{category(f.confidence ?? 'medium')}</dd>
      {#if f.kind || f.sensitivity}<dt>Kind</dt><dd>{category(f.kind ?? 'unclassified')}{f.sensitivity && f.sensitivity !== 'none' ? `, ${f.sensitivity}` : ''}</dd>{/if}
      {#if f.attribute}<dt>Records</dt><dd>{f.subject}, {f.attribute}: {f.value}</dd>{/if}
      {#if f.validFrom}<dt>True from</dt><dd>{f.validFrom}</dd>{/if}
      {#if f.expiresAt}<dt>Expires</dt><dd>{f.expiresAt}</dd>{/if}
      {#if f.provenance?.observedAt}<dt>Observed</dt><dd>{f.provenance.observedAt}</dd>{/if}
      {#if f.provenance?.lastVerifiedAt}<dt>Verified</dt><dd>{f.provenance.lastVerifiedAt}</dd>{/if}
      {#if f.revision}<dt>Change</dt><dd>{category(f.revision)}</dd>{/if}
      <dt>Updated</dt><dd>{localStamp(Date.parse(f.updatedAt))}</dd>
      {#each links(f) as [label, id]}<dt>{label}</dt><dd><button class="textlink" onclick={() => reveal(id)}>{statement(id)}</button></dd>{/each}
      {#each f.conflicts ?? [] as conflict}<dt>May conflict</dt><dd><button class="textlink" onclick={() => reveal(conflict.factId)}>{conflict.statement}</button><br />{conflict.reason}</dd>{/each}
    </dl>
    {#if f.kind === 'agent_instruction'}<p>Kept as a record only. Approving it doesn’t give any app permission to act.</p>{/if}
    {#if f.disputes?.length}<p>If you approve this, apps stop seeing both accounts until the dispute is settled.</p>{/if}
    {#key app.revision}<FactActions fact={f} />{/key}
    <button class="textlink small muted" onclick={() => copyText(f.id, 'Fact ID').then(message => app.notice = message)}>Copy ID</button>
  </div>
{/snippet}
<div class="resultbar">
  <span role="status" class="muted">{#if loading}<span class="sr">Loading your facts</span><span class="bone" aria-hidden="true">59 of 59 facts</span>{:else}{rows.length} of {app.facts.length} facts{/if}</span>
  <span class="legend muted small">{#if loading}{#each { length: recall('origins', 3) } as _}<span class="bone" aria-hidden="true">Claude Code</span>{/each}{/if}{#each origins as who (who)}<span><span class="who-dot" style:--who={colourOf(who)}></span>{who}</span>{/each}</span>
  <span class="sr" id="fact-keys">Use the up and down arrows to move, and Enter to open.</span>
  <span class="controls" style="margin:0">
    {#if filters.search || filters.category || filters.from || filters.state}<button class="textlink" onclick={() => showFacts()}>Clear filters</button>{/if}
    <button class="textlink" aria-pressed={graph} onclick={() => graph = !graph}>{graph ? 'Show as a list' : 'Show as a graph'}</button>
  </span>
</div>
{#if graph && rows.length}
  <Graph facts={rows} {reveal} />
{:else}
<div class="facts">
  <div use:arrows>
    <Hold name="facts" {loading}>{#snippet shape()}<Table headers={filters.state ? ['Fact','Category'] : ['Fact','State','Category']} loading rows={recall('facts', 10) || 1}>{''}</Table>{/snippet}
    <Table headers={filters.state ? ['Fact','Category'] : ['Fact','State','Category']} empty={rows.length ? '' : filters.state === 'proposed' && !filters.category && !filters.from && !filters.search ? 'Nothing waiting.' : 'Nothing matches. Try a different word, or clear the filters.'}>
      {#each rows as f (f.id)}
        {@const open = app.expanded === f.id}
        <tr class:old={!['active','proposed'].includes(f.status)}>
          <td><button data-row data-step class="plain" aria-describedby="fact-keys" id={'fact-' + f.id} aria-expanded={open}
            onclick={() => app.expanded = open ? '' : f.id}><span class="who-dot" class:hollow={f.status !== 'active'} style:--who={colourOf(from(f.assertedBy)) ?? 'var(--line-strong)'} title={`From ${from(f.assertedBy)}`}></span>{f.statement}</button></td>
          {#if !filters.state}<td><span class="state" class:warn={f.status === 'proposed'}>{stateWord(f.status)}</span></td>{/if}
          <td class="muted">{category(f.category)}</td>
        </tr>
        {#if open && !beside}<Detail columns={filters.state ? 2 : 3}>{@render about(f)}</Detail>{/if}
      {/each}
    </Table></Hold>
  </div>
  {#if beside}
    <aside aria-label="Chosen fact" class:on-pink={chosen?.status === 'proposed'}>
      {#if chosen}{#key chosen.id}{@render about(chosen)}{/key}{:else}<p class="muted" style="margin:0">Choose a fact to see where it came from.</p>{/if}
    </aside>
  {/if}
</div>
{/if}
