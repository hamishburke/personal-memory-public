<script lang="ts">
  import { app, checkSources } from '../lib/store.svelte';
  import { backupUrl, type Problem } from '../lib/operations';
  import Dot from './Dot.svelte';
  let { list }: { list: Problem[] } = $props();
</script>
{#if list.length}
  <ul class="waiting problems" aria-label="Things to fix">
    {#each list as p (p.kind + p.name)}
      <li class="on-pink">
        <Dot name={p.name} />
        <div class="what"><p class="statement">{p.title}</p><p>{p.detail}</p></div>
        <div class="controls">
          {#if p.kind === 'source'}<button disabled={app.checking} onclick={checkSources}>{app.checking ? 'Checking…' : 'Check again'}</button>
          {:else if p.kind === 'backup'}<a class="button" href={backupUrl} target="_blank" rel="noreferrer">Open the backups</a>
          {:else}<a class="button" href="#system" onclick={() => { app.errorsOnly = true; app.lambdaState = ''; }}>Open System</a>{/if}
        </div>
      </li>
    {/each}
  </ul>
{/if}
