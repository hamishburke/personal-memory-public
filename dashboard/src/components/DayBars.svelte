<script lang="ts">
  import { arrows } from '../lib/arrows';
  // The big number follows whichever day you point at, and goes back to the newest reading.
  let { title, days, show, unit, average }: {
    title: string; days: { day: string; value: number | null }[]; show: (n: number) => string; unit: string; average: string;
  } = $props();
  let pointed = $state('');
  const latest = $derived([...days].reverse().find(d => d.value !== null));
  const chosen = $derived(days.find(d => d.day === pointed) ?? latest);
  const max = $derived(Math.max(1e-9, ...days.map(d => d.value ?? 0)));
  const read = $derived(days.filter(d => d.value !== null));
  const mean = $derived(read.length ? read.reduce((n, d) => n + d.value!, 0) / read.length : 0);
  const long = new Intl.DateTimeFormat('en-NZ', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const letter = new Intl.DateTimeFormat('en-NZ', { weekday: 'narrow', timeZone: 'UTC' });
  const at = (day: string) => Date.parse(day + 'T00:00:00Z');
</script>
<h3>{title}</h3>
{#if chosen}
  <p class="reading"><strong>{chosen.value === null ? 'No reading' : show(chosen.value)}</strong>{#if chosen.value !== null}<span class="unit">{unit}</span>{/if}</p>
  <p class="muted">{long.format(at(chosen.day))}</p>
  <ol aria-label={`${title}, last ${days.length} days`} use:arrows onpointerleave={() => pointed = ''}>
    {#each days as d, i (d.day)}
      <li><button data-step tabindex={i === days.length - 1 ? 0 : -1} aria-label={`${long.format(at(d.day))}: ${d.value === null ? 'no reading' : `${show(d.value)} ${unit}`}`}
        onpointerenter={() => pointed = d.day} onfocus={() => pointed = d.day} onblur={() => pointed = ''}>
        <span class="track"><span class="fill" class:on={chosen.day === d.day} class:none={d.value === null} style:height={`${(d.value ?? 0) / max * 100}%`} style:animation-delay={`${i * 25}ms`}></span></span>
        <span class="name">{letter.format(at(d.day))}</span>
      </button></li>
    {/each}
  </ol>
  <p class="muted small">{average} {show(mean)} {unit}, over {read.length} {read.length === 1 ? 'day' : 'days'} with a reading</p>
{:else}<p class="reading"><strong>No readings</strong></p><p class="muted">Nothing arrived in the last {days.length} days.</p>{/if}
<style>
  .reading { margin: 2px 0 0; font-size: 20px; color: var(--fg-muted); }
  .reading strong { font-size: 52px; line-height: 1.1; letter-spacing: -.032em; color: var(--fg); }
  .unit { margin-left: 6px; }
  .reading + p { margin: 0; }
  ol { display: flex; gap: 2px; margin: 18px 0 10px; padding: 0; list-style: none; }
  li { flex: 1; min-width: 0; }
  button { display: block; width: 100%; min-height: 0; padding: 0 2px; border: 0; border-radius: 6px; font-weight: 400; cursor: default; }
  button:hover:not(:disabled) { background: none; }
  .track { display: flex; align-items: flex-end; height: 110px; border-bottom: 1.5px solid var(--line-strong); }
  .fill { width: 100%; min-height: 4px; border-radius: 6px 6px 0 0; background: var(--accent); opacity: .55; transition: opacity .15s; }
  .fill.on { opacity: 1; }
  .fill.none { display: none; }
  .name { font-size: 14px; color: var(--fg-muted); }
  @media (prefers-reduced-motion: no-preference) {
    .fill { transform-origin: bottom; animation: grow .6s cubic-bezier(.2, .9, .3, 1) backwards; }
    @keyframes grow { from { transform: scaleY(0); } }
  }
</style>
