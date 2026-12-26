<script lang="ts">
  import { app, checkSources, colourOf, showFacts } from '../lib/store.svelte';
  import { ago, appActivity, late, lastSeen } from '../lib/operations';
  import { sourceName } from '../../../src/core/words';
  import { local } from '../lib/settings';
  import { recall, remember } from '../lib/shape';
  import Bones from './Bones.svelte';
  import Hold from './Hold.svelte';
  import Dot from './Dot.svelte';
  import Icon from './Icon.svelte';
  const apps = $derived(appActivity(app.summary?.tokens ?? [], app.facts));
  const finding = $derived(!app.sources && (!app.settled || app.checking));
  $effect(() => { if (app.sources) remember('sources', app.sources.results.length); if (app.revision) remember('apps', apps.length); });
  const about: Record<string, string> = {
    'shortcuts-push': 'Daily push from your iPhone', steps: 'Counted by your phone and watch', sleep: 'Tracked by your watch',
    transcripts: 'Saved when a session ends', 'health-connect-push': 'Pushed from your Android phone',
  };
</script>
<div class="sectionhead"><h2>What feeds your memory</h2><a href="#connections">Manage connections</a></div>
<div class:inputs={!local}>
  {#if !local}<section class="card">
    <h3>Data sources</h3>
    <p class="muted">Send records in on their own. They can’t read anything.</p>
    <Hold name="sources" loading={finding}>{#snippet shape()}<Bones kind="feed" status rows={recall('sources', 3)} />{/snippet}
    {#if app.sources?.results.length}
      <ul class="feed">
        {#each app.sources.results as row (row.name)}
          {@const overdue = late(row, app.now)}
          <li><a href={['steps', 'sleep'].includes(row.name) ? '#health' : '#connections'}>
            <Dot name={sourceName(row.name)} late={overdue} small />
            <span class="who"><strong>{sourceName(row.name)}</strong><span class="muted">{about[row.name] ?? 'Your own source'}</span></span>
            <span class="status">{#if overdue}<strong class="warn">Overdue</strong>{:else}<strong>{#if row.newestMs !== null && app.now - row.newestMs < 3600000}<span class="live"></span>{:else}<Icon name="check" />{/if}Arriving</strong>{/if}<span class="muted">{lastSeen(row, app.now)}</span></span>
          </a></li>
        {/each}
      </ul>
    {:else if app.sources}<p>No sources are being checked. <a href="#connections">Add one</a></p>
    {:else}<p>Couldn’t check your sources. <button class="textlink" onclick={checkSources}>Try again</button></p>{/if}
    </Hold>
  </section>{/if}
  <section class="card">
    <h3>AI apps</h3>
    <p class="muted">Read approved facts and suggest new ones for you to check.</p>
    <Hold name="apps" loading={!app.revision}>{#snippet shape()}<Bones kind="feed" status rows={recall('apps', 3)} />{/snippet}
    {#if apps.length}
      <ul class="feed">
        {#each apps as a (a.name)}
          <li><button disabled={!a.suggested} onpointerenter={() => app.lit = a.name} onpointerleave={() => app.lit = ''} onfocus={() => app.lit = a.name} onblur={() => app.lit = ''} onclick={() => showFacts('', '', '', a.name)}>
            <Dot name={a.name} small />
            <span class="who"><strong>{a.name}</strong><span class="muted">{a.last ? `Last suggested ${ago(app.now - a.last)}` : a.suggested ? 'Suggests facts' : 'Connected'}</span></span>
            <span class="status"><strong>{a.suggested ? `${a.suggested} suggested` : 'No suggestions yet'}</strong>{#if a.suggested}<span class="muted">{a.approved} approved</span><span class="kept" aria-hidden="true"><span style:width={`${a.approved / a.suggested * 100}%`} style:background={colourOf(a.name)}></span></span>{/if}</span>
          </button></li>
        {/each}
      </ul>
    {:else if app.factsError}<p>Couldn’t load your apps. Refresh to try again.</p>
    {:else}<p>No apps connected yet. <a href="#connections">Connect one</a></p>{/if}
    </Hold>
  </section>
</div>
