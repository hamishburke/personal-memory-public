<script lang="ts">
  import { app, loadBucket } from '../lib/store.svelte';
  import type { Summary } from '../lib/types';
  import { recall, remember } from '../lib/shape';
  import Bones from '../components/Bones.svelte';
  import Hold from '../components/Hold.svelte';
  import Table from '../components/Table.svelte';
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
  $effect(() => { if (near && app.revision && app.bucketAt !== app.revision && !app.loadingBucket) void loadBucket(); });
  $effect(() => { if (summary) remember('functions', summary.lambdas.length); });
</script>
<section id="functions"><div class="sectionhead"><h2>Functions</h2><span class="muted small">Last 24 hours</span></div>
  <Hold name="functions" loading={!app.revision}>{#snippet shape()}<div><div class="controls"><span class="bone pill" style="width:240px"></span></div><Table headers={['Function','State','Runs','Errors','Average (ms)','Memory (MB)']} numeric={[2,3,4,5]} loading rows={recall('functions', 5)}>{''}</Table>
      <h3 class="sub">Addresses</h3><Table headers={['What','Address','AWS console']} loading rows={5}>{''}</Table></div>{/snippet}
    {#if summary}<Lambdas {summary} />{:else}<p>Stack data unavailable. Refresh to try again.</p>{/if}</Hold>
</section>
<section id="security"><h2>Security</h2><Security /></section>
<section id="files" use:whenNear><h2>Stored files</h2><Hold name="files" loading={!app.bucket && app.bucketAt < 0}>{#snippet shape()}<Table headers={['Prefix','Objects','Size','Est. month']} numeric={[1,2,3]} loading rows={6}>{''}</Table>{/snippet}<Storage {summary} /></Hold></section>
