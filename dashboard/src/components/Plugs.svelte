<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { late, sinceHours } from '../lib/operations';
  import { appName, sourceName } from '../../../src/core/words';
  import Icon from './Icon.svelte';
  const icons: Record<string, 'heart' | 'steps' | 'moon' | 'term'> = { 'shortcuts-push': 'heart', steps: 'steps', sleep: 'moon', transcripts: 'term' };
  const apps = $derived.by(() => {
    const from = new Map<string, number>();
    for (const t of app.summary?.tokens ?? []) if (t.scope === 'mcp') from.set(appName(t.label), 0);
    for (const f of app.facts) if (f.assertedBy.startsWith('agent:')) {
      const name = appName(f.assertedBy.slice(6));
      from.set(name, (from.get(name) ?? 0) + 1);
    }
    return [...from].sort((a, b) => b[1] - a[1]);
  });
</script>
<ul class="plugs">
  {#each apps as [name, count] (name)}
    <li><span class="dot"><Icon name={name === 'Claude Code' ? 'term' : 'chat'} /></span>
      <span><strong>{name}</strong><span class="muted">{count ? `Suggested ${count} ${count === 1 ? 'fact' : 'facts'}` : 'Nothing suggested yet'}</span></span></li>
  {/each}
  {#each app.sources?.results ?? [] as row (row.name)}
    {@const overdue = late(row, app.now)}
    <li><span class="dot" class:late={overdue}><Icon name={icons[row.name] ?? 'plug'} /></span>
      <span><strong>{sourceName(row.name)}</strong><span class={overdue ? 'late' : 'muted'}>{overdue ? `Overdue, ${sinceHours(row, app.now)}` : `Arrived ${sinceHours(row, app.now)}`}</span></span></li>
  {/each}
</ul>
