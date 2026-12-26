<script lang="ts">
  import { health } from '../lib/api';
  import { app } from '../lib/store.svelte';
  import { localStamp } from '../lib/operations';
  import DayBars from '../components/DayBars.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Table from '../components/Table.svelte';
  let attempt = $state(0);
  const data = $derived.by(() => { void app.revision; void attempt; return health(); });
  const hours = (n: number) => { const m = Math.round(n * 60); return `${Math.floor(m / 60)} h ${m % 60}`; };
</script>
{#await data}
  <Skeleton />
{:then h}
  <div class="inputs">
    <section class="card lime-block"><DayBars title="Steps" days={h.days.map(d => ({ day: d.day, value: d.steps }))} show={n => Math.round(n).toLocaleString()} unit="steps" average="Average" /></section>
    <section class="card indigo-block"><DayBars title="Sleep" days={h.days.map(d => ({ day: d.day, value: d.asleepHours }))} show={hours} unit="min" average="Average" /></section>
  </div>
{:catch}
  <p class="card">Couldn’t load steps and sleep. <button class="textlink" onclick={() => attempt++}>Try again</button></p>
{/await}
{#await data then h}
  <div class="sectionhead"><h2>Workouts</h2><span class="muted small">Last {h.days.length} days</span></div>
  <Table headers={['Workout', 'Time', 'Distance', 'When']} numeric={[1, 2]} empty={h.workouts.length ? '' : 'No workouts recorded.'}>
    {#each h.workouts as w (w.startMs + w.name)}
      <tr><td>{w.name}</td><td class="num">{w.minutes === null ? 'Unknown' : `${w.minutes} min`}</td>
        <td class="num">{w.distanceKm ? `${w.distanceKm} km` : ''}</td><td class="muted">{localStamp(w.startMs)}</td></tr>
    {/each}
  </Table>
{:catch}{/await}
