<script lang="ts">
  import { app, showFacts } from '../lib/store.svelte';
  import { ago } from '../lib/operations';
  import { from } from '../../../src/core/words';
  import { recall, remember } from '../lib/shape';
  import Bones from '../components/Bones.svelte';
  import Hold from '../components/Hold.svelte';
  import Dot from '../components/Dot.svelte';
  import Inputs from '../components/Inputs.svelte';
  const approved = $derived(app.facts.filter(f => f.status === 'active').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  $effect(() => { if (app.revision) remember('newest', Math.min(approved.length, 8)); });
</script>
<Inputs />
<div class="sectionhead"><h2>Newly approved</h2>{#if !app.revision}<span class="textlink" aria-hidden="true"><span class="bone">See all 59 approved facts</span></span>{:else if approved.length}<button class="textlink" onclick={() => showFacts('active')}>See all {approved.length} approved facts</button>{/if}</div>
<Hold name="newest" loading={!app.revision}>{#snippet shape()}<div class="card"><Bones kind="pairs" rows={recall('newest', 8)} /></div>{/snippet}
{#if !approved.length}
  <p class="card muted">{app.factsError ? 'Facts unavailable. Refresh to try again.' : 'Nothing approved yet. Facts you approve show up here.'}</p>
{:else}
  <section class="card">
    <ul class="feed pairs">
      {#each approved.slice(0, 8) as f (f.id)}
        <li><button onclick={() => showFacts('active', '', f.id)}>
          <Dot name={from(f.assertedBy)} small />
          <span class="who"><strong>{f.statement}</strong><span class="muted">From {f.assertedBy === 'user' ? 'you' : from(f.assertedBy)}, {ago(app.now - Date.parse(f.updatedAt))}</span></span>
        </button></li>
      {/each}
    </ul>
  </section>
{/if}
</Hold>
