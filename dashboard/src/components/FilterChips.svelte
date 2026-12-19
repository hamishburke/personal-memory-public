<script lang="ts">
  import Icon from './Icon.svelte';
  let { filters }: { filters: [string, string | null, () => void][] } = $props();
</script>
{#if filters.some(([, value]) => value !== null && value !== '')}
  <div class="controls" aria-label="Current filters">
    {#each filters as [key, value, clear]}
      {#if value}
        <button class="chip" onclick={clear} aria-label={`Clear ${key}: ${value}`}>
          {key}: <span class="mono">{value}</span><Icon name="close" />
        </button>
      {/if}
    {/each}
  </div>
{/if}
