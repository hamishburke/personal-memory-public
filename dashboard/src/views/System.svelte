<script lang="ts">
  import { app, loadBucket } from '../lib/store.svelte';
  import type { Summary } from '../lib/types';
  import Lambdas from './Lambdas.svelte';
  import Security from './Security.svelte';
  import Storage from './Storage.svelte';
  let { summary }: { summary: Summary | null } = $props();
  // Listing the bucket takes a while, so it waits until you scroll near it.
  let near = $state(false);
  function whenNear(section: HTMLElement) {
    const watch = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) { near = true; watch.disconnect(); } }, { rootMargin: '200px' });
    watch.observe(section);
    return { destroy: () => watch.disconnect() };
  }
  $effect(() => { if (near && !app.bucket && !app.busy) void loadBucket(); });
</script>
<section id="functions"><div class="sectionhead"><h2>Functions</h2><span class="muted small">Last 24 hours</span></div>
  {#if summary}<Lambdas {summary} />{:else}<p>{app.busy ? 'Loading…' : 'Stack data unavailable. Refresh to try again.'}</p>{/if}
</section>
<section id="security"><h2>Security</h2><Security /></section>
<section id="files" use:whenNear><h2>Stored files</h2>{#if near}<Storage {summary} />{/if}</section>
