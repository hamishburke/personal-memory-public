<script lang="ts">
  // The outline of what's coming. Each kind uses the real thing's classes, so the sizes match.
  let { kind, rows = 3, status = false }: { kind: 'feed' | 'pairs' | 'waiting' | 'card'; rows?: number; status?: boolean } = $props();
  const widths = [62, 48, 70, 55, 44, 66];
</script>
{#if kind === 'card'}
  <div class="card bones" aria-hidden="true">{#each { length: rows } as _, i}<p><span class="bone" style:width={`${widths[i % 6]}%`}></span></p>{/each}</div>
{:else if kind === 'waiting'}
  <ul class="waiting bones" aria-hidden="true">
    {#each { length: rows } as _, i}
      <li><span class="dot bone"></span><div class="what"><p class="statement"><span class="bone" style:width={`${widths[i % 6]}%`}></span></p><p><span class="bone" style:width={`${widths[(i + 2) % 6]! + 15}%`}></span></p></div>
        <div class="controls"><span class="bone pill"></span></div></li>
    {/each}
  </ul>
{:else}
  <ul class="feed bones" class:pairs={kind === 'pairs'} aria-hidden="true">
    {#each { length: rows } as _, i}
      <li><span><span class="dot small bone"></span><span class="who"><strong><span class="bone" style:width={`${widths[i % 6]}%`}></span></strong><span class="muted"><span class="bone" style:width={`${widths[(i + 3) % 6]! - 14}%`}></span></span></span>
        {#if status}<span class="status"><strong><span class="bone" style:width="84px"></span></strong><span class="muted"><span class="bone" style:width="60px"></span></span></span>{/if}</span></li>
    {/each}
  </ul>
{/if}
