<script lang="ts">
  import { timeZone } from '../lib/settings';
  import { buildQuery } from '../lib/sql';
  import type { Schema } from '../lib/types';
  let { schema, edit, run, busy }: {
    schema: Schema; edit: (sql: string) => void; run: (sql: string) => void; busy: boolean;
  } = $props();
  let dataset = $state('health_metrics');
  let aggregate = $state('sum');
  let measure = $state('qty');
  let group = $state('day');
  let metric = $state('');
  let source = $state('');
  let order = $state('asc');
  let limit = $state(100);
  let range = $state(30);
  const metrics = $derived(dataset === 'health_metrics');
  const mixed = $derived(metrics && !metric && aggregate !== 'count' && group !== 'metric');
  const field = $derived(metrics ? 'metric' : 'name');
  const measures = $derived(metrics ? ['qty'] : ['duration_s','active_energy_kcal','distance_km','avg_heart_rate']);
  const build = () => buildQuery({ dataset, aggregate, measure, group, metric, source, order, limit, range }, Date.now(), timeZone);
  function changeDataset(next: string) {
    dataset = next;
    measure = next === 'health_metrics' ? 'qty' : 'duration_s';
    metric = '';
    source = '';
    group = 'day';
  }
</script>
<div class="controls">
  <label>Dataset<select class="mono" value={dataset} onchange={e => changeDataset(e.currentTarget.value)}>
    <option>health_metrics</option><option>health_workouts</option>
  </select></label>
  <label>Aggregate<select bind:value={aggregate}>
    {#each ['sum','avg','min','max','count'] as a}<option>{a}</option>{/each}
  </select></label>
  <label>Measure<select class="mono" bind:value={measure} disabled={aggregate === 'count'}>
    {#each measures as m}<option>{m}</option>{/each}
  </select></label>
  <label>Group by<select bind:value={group}>
    {#each ['day',field,'source','none'] as g}<option>{g}</option>{/each}
  </select></label>
  <label>{metrics ? 'Metric' : 'Workout'}<select class="mono" bind:value={metric}>
    <option value="">Any</option>
    {#each metrics ? schema.metrics : schema.workouts as name}<option>{name}</option>{/each}
  </select></label>
  <label>Source<select class="mono" bind:value={source}>
    <option value="">Any</option>{#each schema.sources as s}<option>{s}</option>{/each}
  </select></label>
  <label>Order<select bind:value={order} disabled={group === 'none'}><option>asc</option><option>desc</option></select></label>
  <label>Limit<select class="mono" bind:value={limit}>
    {#each [50,100,500,1000,5000] as n}<option value={n}>{n}</option>{/each}
  </select></label>
  <label>Days ending today<select class="mono" bind:value={range}>
    {#each [7,14,30,90,365,0] as n}<option value={n}>{n || 'All time'}</option>{/each}
  </select></label>
</div>
<button class="report mono" title="Edit SQL" onclick={() => edit(build())}>{build()}</button>
<div class="controls">
  {#if mixed}<span class="warn">Choose a metric, group by metric or use count to avoid combining different units.</span>{/if}
  <button onclick={() => edit(build())}>Edit SQL</button>
  <button class="primary" disabled={busy || mixed} onclick={() => run(build())}>{busy ? 'Running...' : 'Run query'}</button>
</div>
