<script lang="ts">
  import { arrows } from '../lib/arrows';
  import { partColour } from '../lib/colours';
  import { pie } from '../lib/pie';
  import type { QueryResult } from '../lib/types';
  let { result, measure, viz, selected, toggle }: {
    result: QueryResult; measure: number; viz: string; selected: string | null; toggle: (x: string) => void;
  } = $props();
  const data = $derived(result.rows.filter(row => row[measure]?.trim()).map(row => ({
    x: row[0] ?? '', y: Number(row[measure]), tip: `${row[0] || '(blank)'}: ${row[measure]}`
  })));
  const slices = $derived(viz === 'pie' ? pie(data.map(p => p.y)) : []);
  const first = $derived(viz === 'pie' ? slices.findIndex(Boolean) : 0);
  const min = $derived(Math.min(0, ...data.map(p => p.y)));
  const max = $derived(Math.max(0, ...data.map(p => p.y)));
  const step = $derived(Math.max(8, Math.min(24, 30000 / data.length), 760 / data.length));
  const width = $derived(viz === 'pie' ? 600 : 160 + data.length * step);
  const y = (value: number) => 260 - (value - min) / (max - min || 1) * 232;
  const points = $derived.by(() => {
    const numeric = viz === 'scatter' && data.every(p => p.x.trim() && Number.isFinite(Number(p.x)));
    const low = Math.min(...data.map(p => Number(p.x)));
    const high = Math.max(...data.map(p => Number(p.x)));
    return data.map((p,i) => ({ ...p, cy: y(p.y), cx: numeric
      ? 100 + (width - 160) * (high === low ? .5 : (Number(p.x) - low) / (high - low))
      : 100 + step * (i + 0.5) }));
  });
  function reset() {
    if (selected !== null) toggle(selected);
    document.getElementById('query-rows')?.scrollIntoView({ block: 'nearest' });
  }
  function key(event: KeyboardEvent, x: string) {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(x); }
  }
</script>
{#if viz === 'pie' && !slices.length}
  <p>Pie needs non-negative values with a positive total.</p>
{:else}
  <p class="muted">{result.columns[measure]} by {result.columns[0]}. Use arrow keys to explore marks. Enter filters rows.</p>
  <div class="scroll chart" use:arrows>
    <svg {width} height="312" aria-label={`${result.columns[measure]} by ${result.columns[0]}`}>
      {#if viz !== 'pie'}
        {#each [...new Set([min, 0, max])] as value}
          <line x1="96" x2={width - 48} y1={y(value)} y2={y(value)} stroke="var(--line-strong)" />
          {@const point = data.find(p => p.y === value)}
          {#if point}
            <g role="button" tabindex="0" aria-label={`Filter by ${point.x}`}
              onclick={() => toggle(point.x)} onkeydown={e => key(e, point.x)}>
              <title>{point.tip}</title>
              <text x="88" y={y(value)+4} text-anchor="end">{Number(value.toPrecision(5))}</text>
            </g>
          {:else}
            <g role="button" tabindex="0" aria-label="Show all rows" onclick={() => reset()}
              onkeydown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reset(); } }}>
              <title>Show all rows</title>
              <text x="88" y={y(value)+4} text-anchor="end">{value}</text>
            </g>
          {/if}
        {/each}
      {/if}
      {#each points as p, i}
        {@const prev = points[i-1]}
        {#if viz !== 'pie' || slices[i]}
          <g role="button" data-step tabindex={i === first ? 0 : -1} aria-label={p.tip} aria-pressed={selected === p.x}
            onclick={() => toggle(p.x)} onkeydown={e => key(e,p.x)}>
            <title>{p.tip}</title>
            {#if viz === 'pie'}
              <path transform="translate(300 156)" d={slices[i]} fill={partColour(i)} stroke="var(--bg)" />
            {:else}
              {#if viz === 'bar'}
                <rect x={p.cx-step/2} width={step} y={Math.min(p.cy,y(0))-12} height={Math.abs(p.cy-y(0))+24} fill="transparent" />
                <rect x={p.cx-step*.4} width={step*.8} y={Math.min(p.cy,y(0))} height={Math.max(1,Math.abs(p.cy-y(0)))} />
              {:else}
                {#if prev && (viz === 'line' || viz === 'area')}
                  {#if viz === 'area'}
                    <path d={`M${prev.cx} ${y(0)} L${prev.cx} ${prev.cy} L${p.cx} ${p.cy} V${y(0)} Z`} fill-opacity=".28" />
                  {/if}
                  <line x1={prev.cx} y1={prev.cy} x2={p.cx} y2={p.cy} stroke="currentColor" stroke-width="1.5" />
                {/if}
                <circle cx={p.cx} cy={p.cy} r="12" fill="transparent" />
                <circle cx={p.cx} cy={p.cy} r="4" />
              {/if}
              {#if i % Math.ceil(112 / step) === 0}
                <text x={p.cx} y="288" text-anchor="middle">{p.x.slice(0,14)}</text>
              {/if}
            {/if}
          </g>
        {/if}
      {/each}
    </svg>
  </div>
{/if}
