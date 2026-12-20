<script lang="ts">
  import { appLogo, dataUri } from '../../../src/core/logos';
  import health from '../logos/apple-health.png';
  import Icon from './Icon.svelte';
  let { name, late = false, small = false }: { name: string; late?: boolean; small?: boolean } = $props();
  const svg = $derived(appLogo(name));
  const icons: Record<string, 'steps' | 'moon' | 'term' | 'chat'> = { Steps: 'steps', Sleep: 'moon', 'Claude Code': 'term', 'Claude Code transcripts': 'term' };
</script>
{#if name === 'Apple Health'}<span class="dot logo app" class:late class:small><img src={health} alt="" /></span>
{:else if svg}<span class="dot logo" class:openai={name === 'ChatGPT'} class:late class:small><img src={dataUri(svg)} alt="" /></span>
{:else}<span class="dot" class:late class:small><Icon name={icons[name] ?? 'plug'} /></span>{/if}
