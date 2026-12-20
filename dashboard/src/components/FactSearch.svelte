<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { category, STATES } from '../../../src/core/words';
  const categories = $derived([...new Set(app.facts.map(f => f.category))].sort());
</script>
<div class="find">
  <div class="search"><input type="search" bind:value={app.filters.search} aria-label="Search facts" placeholder="Search facts"
    onkeydown={event => { if (event.key === 'Escape') app.filters.search = ''; }} /></div>
  <div><select aria-label="Category" bind:value={app.filters.category}>
    <option value="">All categories</option>
    {#each categories as c}<option value={c}>{category(c)}</option>{/each}
  </select></div>
  <div class="states" role="group" aria-label="Show">
    <button aria-pressed={!app.filters.state} onclick={() => app.filters.state = ''}>All</button>
    {#each Object.entries(STATES) as [state, word]}
      <button aria-pressed={app.filters.state === state} onclick={() => app.filters.state = state}>{word}</button>
    {/each}
  </div>
</div>
