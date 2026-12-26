<script lang="ts">
  import type { Snippet } from 'svelte';
  import { recallAll, remember } from '../lib/shape';
  // Keeps the space its content took last time, at this window width, until the content is back.
  let { name, loading, shape, children }: { name: string; loading: boolean; shape: Snippet; children: Snippet } = $props();
  const key = $derived(`hold-${name}-${innerWidth < 661 ? 'phone' : 'wide'}`);
  let waited = $state(false);
  const held = $derived.by(() => {
    if (!loading) return null;
    const [width, height] = recallAll(key, []);
    return height && Math.abs(width! - innerWidth) < 24 ? height : null;
  });
  $effect(() => { if (loading) waited = true; });
  function measure(box: HTMLElement) {
    const watch = new ResizeObserver(() => {
      if (!loading && box.offsetWidth) remember(key, [innerWidth, Math.ceil(box.offsetHeight)]);
    });
    watch.observe(box);
    return { destroy: () => watch.disconnect() };
  }
</script>
<div class="hold" class:held={held !== null} class:arrived={waited && !loading} aria-busy={loading} use:measure style:height={held === null ? undefined : `${held}px`}>
  {#if loading}{@render shape()}{:else}{@render children()}{/if}
</div>
