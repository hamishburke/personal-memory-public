<script lang="ts">
  import { arrows } from '../lib/arrows';
  import type { Fact } from '../lib/types';
  import { app, colourOf } from '../lib/store.svelte';
  import { category as topic, from } from '../../../src/core/words';
  let { facts, reveal }: { facts: Fact[]; reveal: (id: string) => void } = $props();
  const groups = $derived([...new Set(facts.map(f => f.category))]);
  const nodes = $derived(groups.flatMap((category, i) => facts.filter(f => f.category === category)
    .map((fact, j) => ({ fact, x: 180 + j * 28, y: 20 + i * 40 }))));
</script>
{#if nodes.length}
  <p class="muted">Use arrow keys to explore categories and facts. Press Enter to open.</p>
  <div class="scroll" use:arrows>
    <svg class="graph" width={Math.max(...nodes.map(n => n.x)) + 20} height={groups.length * 40} aria-label="Facts by category">
      {#each nodes as node}
        {@const prior = nodes.find(n => n.fact.id === node.fact.supersedes)}
        {#if prior}<g role="button" data-step tabindex="-1" aria-label={`Open superseded fact: ${prior.fact.statement}`} onclick={() => reveal(prior.fact.id)}
          onkeydown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reveal(prior.fact.id); } }}>
          <title>{prior.fact.statement}</title>
          <line x1={node.x} y1={node.y} x2={prior.x} y2={prior.y} stroke="var(--fg-muted)" />
        </g>{/if}
      {/each}
      {#each groups as category, i}
        <line x1="152" y1={20+i*40} x2={nodes.filter(n => n.fact.category === category).at(-1)?.x}
          y2={20+i*40} stroke="var(--line-strong)" />
        <foreignObject x="0" y={i*40+4} width="152" height="32">
          <button data-step tabindex={i === 0 ? 0 : -1} class="plain" onclick={() => app.filters.category = app.filters.category === category ? '' : category}>{topic(category)}</button>
        </foreignObject>
      {/each}
      {#each nodes as n}
        <foreignObject x={n.x-14} y={n.y-14} width="28" height="28">
          <button data-step tabindex="-1" class="node" title={n.fact.statement} aria-label={n.fact.statement} onclick={() => reveal(n.fact.id)}>
            <svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill={n.fact.status === 'active' ? colourOf(from(n.fact.assertedBy)) : 'none'} stroke={colourOf(from(n.fact.assertedBy))} stroke-width="2" /></svg>
          </button>
        </foreignObject>
      {/each}
    </svg>
  </div>
{/if}
