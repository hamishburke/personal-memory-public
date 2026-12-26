<script lang="ts">
  import { app, health } from '../lib/store.svelte';
  import { recall, remember } from '../lib/shape';
  import { localStamp } from '../lib/operations';
  import DayBars from '../components/DayBars.svelte';
  import Hold from '../components/Hold.svelte';
  import Table from '../components/Table.svelte';
  const h = $derived(health.value);
  const loading = $derived(!h && !health.error);
  $effect(() => { void health.load(Math.max(1, app.revision)); });
  $effect(() => { if (h) remember('workouts', h.workouts.length); });
  const hours = (n: number) => { const m = Math.round(n * 60); return `${Math.floor(m / 60)} h ${m % 60}`; };
</script>
{#snippet bars(title: string)}
  <h3>{title}</h3>
  <p class="reading"><strong><span class="bone">8,443</span></strong></p>
  <p><span class="bone">Sunday, 27 December</span></p>
  <div class="bars">{#each [46, 60, 70, 54, 40, 64, 76, 58, 90, 66, 82, 62, 48, 56] as height}<span class="bone" style:height={`${height}%`}></span>{/each}</div>
  <p class="small"><span class="bone">Average 8,091, over 13 days</span></p>
{/snippet}
<Hold name="charts" {loading}>
  {#snippet shape()}<div class="inputs">
    <section class="card lime-block" aria-hidden="true">{@render bars('Steps')}</section>
    <section class="card indigo-block" aria-hidden="true">{@render bars('Sleep')}</section>
  </div>{/snippet}
  {#if h}
    <div class="inputs">
      <section class="card lime-block"><DayBars title="Steps" days={h.days.map(d => ({ day: d.day, value: d.steps }))} show={n => Math.round(n).toLocaleString()} unit="steps" average="Average" /></section>
      <section class="card indigo-block"><DayBars title="Sleep" days={h.days.map(d => ({ day: d.day, value: d.asleepHours }))} show={hours} unit="min" average="Average" /></section>
    </div>
  {:else}<p class="card">Couldn’t load steps and sleep. <button class="textlink" onclick={() => health.load(app.revision, true)}>Try again</button></p>{/if}
</Hold>
{#if h || loading}
  <div class="sectionhead"><h2>Workouts</h2><span class="muted small">Last 14 days</span></div>
  <Hold name="workouts" {loading}>
    {#snippet shape()}<Table headers={['Workout', 'Time', 'Distance', 'When']} numeric={[1, 2]} loading rows={recall('workouts', 3) || 1}>{''}</Table>{/snippet}
    <Table headers={['Workout', 'Time', 'Distance', 'When']} numeric={[1, 2]} empty={h?.workouts.length ? '' : 'No workouts recorded.'}>
      {#each h?.workouts ?? [] as w (w.startMs + w.name)}
        <tr><td>{w.name}</td><td class="num">{w.minutes === null ? 'Unknown' : `${w.minutes} min`}</td>
          <td class="num">{w.distanceKm ? `${w.distanceKm} km` : ''}</td><td class="muted">{localStamp(w.startMs)}</td></tr>
      {/each}
    </Table>
  </Hold>
{/if}
<style>
  .reading { margin: 2px 0 0; font-size: 20px; }
  .reading strong { font-size: 52px; line-height: 1.1; letter-spacing: -.032em; }
  .reading + p { margin: 0; }
  .bars { display: flex; align-items: flex-end; gap: 6px; height: 110px; margin: 18px 0 36px; }
  .bars .bone { flex: 1; border-radius: 6px 6px 0 0; }
</style>
