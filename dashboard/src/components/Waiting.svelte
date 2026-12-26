<script lang="ts">
  import { flip } from 'svelte/animate';
  import { fly } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import { app, showFacts } from '../lib/store.svelte';
  import { basisWord, from } from '../../../src/core/words';
  import Dot from './Dot.svelte';
  import FactActions from './FactActions.svelte';
  const SHOWN = 5;
  const ms = $derived(prefersReducedMotion.current ? 0 : 260);
  const waiting = $derived(app.facts.filter(f => f.status === 'proposed'));
</script>
{#if waiting.length}
  <ul class="waiting">
    {#each waiting.slice(0, SHOWN) as f (f.id)}
      <li class="on-pink" animate:flip={{ duration: ms }} out:fly={{ y: 40, duration: ms }}>
        {#if f.assertedBy !== 'user'}<Dot name={from(f.assertedBy)} />{/if}
        <div class="what">
          <p class="statement">{f.statement}</p>
          <p>{from(f.assertedBy)}{f.provenance?.evidence ? ` · ${f.provenance.evidence}` : f.provenance?.basis ? ` · ${basisWord(f.provenance.basis)}` : ''}</p>
          {#if f.conflicts?.length || f.disputes?.length || f.dependsOn?.length}<p><button class="textlink" onclick={() => showFacts('proposed', '', f.id)}>Check linked facts first</button></p>{/if}
        </div>
        {#key app.revision}<FactActions fact={f} />{/key}
      </li>
    {/each}
  </ul>
  {#if waiting.length > SHOWN}<button class="white more" onclick={() => showFacts('proposed')}>See all {waiting.length}</button>{/if}
{/if}
