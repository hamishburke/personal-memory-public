<script lang="ts">
  import { athena, schema } from '../lib/api';
  import type { QueryResult } from '../lib/types';
  import Builder from '../components/Builder.svelte';
  import Results from '../components/Results.svelte';
  import Bones from '../components/Bones.svelte';
  let catalog = $state<ReturnType<typeof schema> | null>(null);
  let sql = $state('');
  let draft = $state('');
  let choice = $state('');
  let editing = $state(false);
  let result = $state.raw<QueryResult | null>(null);
  let busy = $state(false);
  let error = $state('');
  function edit(value: string) {
    if (draft && draft !== value && !confirm('Replace your SQL draft with the builder query?')) return;
    sql = value;
    editing = true;
  }
  async function run(query: string) {
    if (busy) return;
    error = '';
    if (!/^\s*(select|with|show|describe)\b/i.test(query)) {
      error = 'Only SELECT, WITH, SHOW and DESCRIBE are permitted.';
      return;
    }
    result = null;
    busy = true;
    try { result = await athena(query); }
    catch (e) { error = String(e); }
    finally { busy = false; }
  }
</script>
<div hidden={editing}>
  {#if draft}<button onclick={() => { sql = draft; editing = true; }}>Resume SQL draft</button>{/if}
  {#if !catalog}
    <div class="card">
    <h3>Build your own chart</h3>
    <p class="muted">Pick any metric or workout your phone sends, or write the SQL yourself. Loading the builder runs two read-only Athena queries to discover metrics and workouts. AWS charges may apply.</p>
    <div class="controls">
      <button class="primary" onclick={() => catalog = schema()}>Load query builder</button>
      {#if !draft}<button onclick={() => edit('')}>Write SQL</button>{/if}
    </div>
    </div>
  {:else}
  {#await catalog}
    <Bones kind="card" rows={5} />
  {:then data}
    <div class="card"><Builder schema={data} {busy} {edit} {run} /></div>
  {:catch e}
    <p role="alert" class="bad">{String(e)}</p>
    <button onclick={() => catalog = schema()}>Retry schema</button>
    <button onclick={() => edit('')}>Write SQL</button>
  {/await}
  {/if}
</div>
{#if editing}
  <p class="muted">Read-only SQL · ⌘ Enter or Ctrl Enter to run. Athena charges may apply.</p>
  <textarea onkeydown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !busy && sql.trim()) { e.preventDefault(); void run(sql); } }} bind:value={sql} spellcheck="false" aria-label="Read-only SQL query"></textarea>
  <div class="controls">
    <button onclick={() => { draft = sql; editing = false; }}>{catalog ? 'Builder' : 'Back'}</button>
    <button class="primary" disabled={busy || !sql.trim()} onclick={() => run(sql)}>{busy ? 'Running...' : 'Run query'}</button>
  </div>
{/if}
{#if error}<p class="bad" role="alert">{error}</p>{/if}
{#if busy}<Bones kind="card" rows={6} />{/if}
{#if result}<Results {result} bind:choice clear={() => result = null} />{/if}