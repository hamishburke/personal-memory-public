<script module lang="ts">
  // The whole field fills once per visit. After that, only a newly approved fact drops in.
  let filled = false;
</script>
<script lang="ts">
  import { onMount } from 'svelte';
  import { app, colourOf, showFacts } from '../lib/store.svelte';
  import { category, from } from '../../../src/core/words';
  import type { Fact } from '../lib/types';
  let { facts }: { facts: Fact[] } = $props();
  // Banded by app, then by ID, which is the order they were suggested.
  const topics = $derived.by(() => {
    const groups = new Map<string, Fact[]>();
    for (const f of [...facts].sort((a, b) => origins.indexOf(from(a.assertedBy)) - origins.indexOf(from(b.assertedBy)) || a.id.localeCompare(b.id))) groups.set(f.category, [...(groups.get(f.category) ?? []), f]);
    return [...groups].sort((a, b) => b[1].length - a[1].length);
  });
  const across = $derived(Math.min(16, Math.max(5, Math.ceil(Math.sqrt((topics[0]?.[1].length ?? 1) / 1.6)))));
  const origins = $derived.by(() => {
    const count = new Map<string, number>();
    for (const f of facts) { const who = from(f.assertedBy); count.set(who, (count.get(who) ?? 0) + 1); }
    return [...count].sort((a, b) => b[1] - a[1]).map(([who]) => who);
  });
  let pointed = $state('');
  const shown = $derived(facts.find(f => f.id === pointed));
  let mounted = false;
  onMount(() => { mounted = filled = true; return () => { app.lit = ''; }; });
  function drop(dot: SVGCircleElement, order: number) {
    if (filled && !mounted) return;
    dot.style.animationDelay = `${mounted ? 0 : Math.min(order * 22, 700)}ms`;
    dot.classList.add('drop');
  }
  // Pointing at a dot is a shortcut. The topic buttons and the list below do the same from a keyboard.
  function dots(field: HTMLElement) {
    const id = (event: Event) => (event.target as Element).getAttribute('data-id') ?? '';
    const over = (event: Event) => pointed = id(event), out = () => pointed = '';
    const click = (event: Event) => { if (id(event)) { event.stopPropagation(); showFacts('active', '', id(event)); } };
    field.addEventListener('pointerover', over); field.addEventListener('pointerleave', out); field.addEventListener('click', click, true);
    return { destroy() { field.removeEventListener('pointerover', over); field.removeEventListener('pointerleave', out); field.removeEventListener('click', click, true); } };
  }
</script>
<section class="memory" aria-label="Approved facts by topic">
  <div class="caption">
    <p aria-hidden={!!shown}>{#if shown}<strong>{shown.statement}</strong>{:else}Every dot is a fact you approved{/if}</p>
    <ul>
      {#each origins as who (who)}
        <li><button class="quiet" onpointerenter={() => app.lit = who} onpointerleave={() => app.lit = ''} onfocus={() => app.lit = who} onblur={() => app.lit = ''}
          onclick={() => showFacts('active', '', '', who)}><span class="swatch" style:background={colourOf(who)}></span>{who}</button></li>
      {/each}
    </ul>
  </div>
  <ul class="field" use:dots>
    {#each topics as [name, list] (name)}
      {@const rows = Math.ceil(list.length / across)}
      <li><button onclick={() => showFacts('active', name)} aria-label={`${category(name)}, ${list.length} approved`}>
        <svg viewBox={`0 0 ${across * 10} ${rows * 10}`} aria-hidden="true">
          {#each list as f, i (f.id)}
            <circle use:drop={i} data-id={f.id} cx={(i % across) * 10 + 5} cy={(rows - Math.floor(i / across)) * 10 - 5} r="4"
              fill={colourOf(from(f.assertedBy))} class:dim={(app.lit && app.lit !== from(f.assertedBy)) || (pointed && pointed !== f.id)} />
          {/each}
        </svg>
        <span class="label"><strong>{list.length}</strong> {category(name)}</span>
      </button></li>
    {/each}
  </ul>
</section>
<style>
  .memory { margin-top: clamp(24px, 3vw, 36px); }
  .caption { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 32px; min-height: 44px; }
  .caption p { flex: 1 1 320px; min-width: 0; margin: 0; overflow: hidden; color: var(--slab-muted); text-overflow: ellipsis; white-space: nowrap; }
  .caption strong { color: #fff; }
  .caption ul { display: flex; flex-wrap: wrap; gap: 0 20px; margin: 0; padding: 0; list-style: none; }
  .caption button { display: inline-flex; align-items: center; gap: 8px; }
  .swatch { width: 12px; height: 12px; border-radius: 50%; }
  .field { display: grid; grid-template-columns: repeat(auto-fit, minmax(76px, 1fr)); align-items: end; gap: 20px 10px; margin: 12px -4px 0; padding: 0; list-style: none; }
  .field button { display: block; width: 100%; max-width: 150px; min-height: 0; padding: 8px 4px; border: 0; border-radius: 12px; font-weight: 400; line-height: 1.25; text-align: left; }
  svg { display: block; width: 100%; overflow: visible; }
  circle { stroke: transparent; stroke-width: 2; pointer-events: all; transform-box: fill-box; transform-origin: center; transition: opacity .18s, transform .18s, cx .4s, cy .4s; }
  circle.dim { opacity: .22; }
  circle:hover { transform: scale(1.35); }
  .label { display: block; min-height: 72px; margin-top: 10px; padding-top: 8px; border-top: 1.5px solid var(--slab-line); font-size: 14px; color: var(--slab-muted); overflow-wrap: normal; }
  .label strong { display: block; font-size: 20px; color: #fff; }
  @media (max-width: 660px) { .field { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px 4px; } .field button { padding: 4px; } .label { font-size: 12px; letter-spacing: -.01em; } }
  @media (prefers-reduced-motion: no-preference) {
    circle:global(.drop) { animation: drop .55s cubic-bezier(.3, 1.35, .5, 1) backwards; }
    @keyframes drop { from { opacity: 0; transform: translateY(-90px); } 40% { opacity: 1; } }
  }
</style>
