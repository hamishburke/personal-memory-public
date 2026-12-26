<script lang="ts">
  import { appLogo, dataUri } from '../../../src/core/logos';
  import health from '../logos/apple-health.png';
  import { colourOf } from '../lib/store.svelte';
  import Icon from './Icon.svelte';
  let { name, late = false, small = false }: { name: string; late?: boolean; small?: boolean } = $props();
  const svg = $derived(appLogo(name));
  // Sources each have a colour of their own. Late ones turn pink.
  const tints: Record<string, string> = { Steps: 'lime', Sleep: 'indigo', 'Claude Code transcripts': 'teal', 'Health Connect': 'teal' };
  const icons: Record<string, 'steps' | 'moon' | 'term' | 'storage' | 'close'> = { Backup: 'storage', Errors: 'close', Steps: 'steps', Sleep: 'moon', 'Claude Code': 'term', 'Claude Code transcripts': 'term' };
</script>
{#if name === 'Apple Health'}<span class="dot logo app" class:late class:small><img src={health} alt="" /></span>
{:else if svg}<span class="dot logo" class:openai={name === 'ChatGPT'} class:late class:small><img src={dataUri(svg)} alt="" /></span>
{:else}<span class={['dot', !late && tints[name]]} class:late class:small style:background={late ? undefined : colourOf(name)} style:color={!late && colourOf(name) ? '#10261d' : undefined}><Icon name={icons[name] ?? 'plug'} /></span>{/if}
