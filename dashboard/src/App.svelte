<script lang="ts">
  import { onMount } from 'svelte';
  import { app, loadBucket, refresh, tabs } from './lib/store.svelte';
  import { localStamp } from './lib/operations';
  import FactSearch from './components/FactSearch.svelte';
  import Skeleton from './components/Skeleton.svelte';
  import Waiting from './components/Waiting.svelte';
  import Welcome from './components/Welcome.svelte';
  import Overview from './views/Overview.svelte';
  import Connections from './views/Connections.svelte';
  import Lambdas from './views/Lambdas.svelte';
  import Storage from './views/Storage.svelte';
  import Facts from './views/Facts.svelte';
  import Athena from './views/Athena.svelte';
  import Security from './views/Security.svelte';

  const summary = $derived(app.summary);
  const waiting = $derived(app.facts.filter(f => f.status === 'proposed').length);
  const errors = $derived(summary?.lambdas.map(f => f.errors) ?? []);
  // In the same order as `tabs`. Emails link to #overview, so these never change.
  const routes = ['overview','lambda','storage','facts','query','security','connections'] as const;
  const current = $derived(tabs.indexOf(app.tab));
  const system = [[1,'Functions'],[2,'Stored files'],[4,'Query'],[5,'Security']] as const;
  const inSystem = $derived(system.some(([i]) => i === current));
  const main = [['overview','Home',0],['facts','Facts',3],['connections','Connections',6],['lambda','System',1]] as const;
  const loaded = $derived(app.revision > 0);
  const empty = $derived(loaded && !app.factsError && !app.facts.length);
  const heading = $derived.by(() => {
    if (current === 3) return 'Facts';
    if (current === 6) return 'Connections';
    if (current === 1) return errors.some(e => e) ? 'Something went wrong' : errors.length && !errors.includes(null) ? 'Running normally' : 'Functions';
    if (inSystem) return system.find(([i]) => i === current)![1];
    if (!loaded) return 'Checking…';
    if (app.factsError) return 'Couldn’t load your facts';
    if (empty) return 'It’s running. Now give it something to keep.';
    return waiting ? `${waiting} ${waiting === 1 ? 'fact' : 'facts'} waiting for you` : 'Nothing waiting for you';
  });
  const detail: Record<number, string> = {
    1: 'What each part does in AWS, over the last 24 hours.',
    2: 'Everything in your bucket, including the originals.',
    4: 'Ask questions of your health records with Athena.',
    5: 'Known problems in the code this runs on.',
    6: 'Apps read your facts and suggest new ones. Sources send records in, and can’t read anything.',
  };
  const stale = $derived(app.now - app.lastRead > 900000);

  let visited = $state(false);
  let ready = $state(false);
  function wake() {
    app.now = Date.now();
    if (!document.hidden && app.now-app.lastRead > 900000 && !app.busy && !app.saving && !app.expanded) void refresh();
  }
  let noticeTimer: ReturnType<typeof setTimeout>;
  $effect(() => {
    clearTimeout(noticeTimer);
    if (app.notice) noticeTimer = setTimeout(() => app.notice = '', 8000);
  });
  $effect(() => { if (app.tab === 'Athena') visited = true; });
  function readLocation() {
    const index = routes.findIndex(x => '#' + x === location.hash);
    app.tab = tabs[index] ?? 'Overview';
    window.scrollTo(0,0);
  }
  onMount(() => {
    readLocation(); ready = true;
    if (!location.hash) history.replaceState(null, '', '#overview');
    window.addEventListener('hashchange', readLocation);
    document.addEventListener('visibilitychange',wake);
    const timer = setInterval(() => app.now = Date.now(), 30000);
    void refresh();
    return () => { clearInterval(timer); clearTimeout(noticeTimer); document.removeEventListener('visibilitychange',wake); window.removeEventListener('hashchange',readLocation); };
  });
  $effect(() => {
    if (!ready) return;
    const hash = '#' + routes[current];
    if (location.hash !== hash) { history.pushState(null, '', hash); window.scrollTo(0,0); }
  });
  $effect(() => { if (app.tab === 'Storage & uploads' && !app.bucket && !app.busy) void loadBucket(); });
</script>
<svelte:head><title>{current === 0 && waiting ? `(${waiting}) ` : ''}{main.find(([,, i]) => i === current)?.[1] ?? heading} · Personal Memory</title></svelte:head>
<a class="skip" href="#content" onclick={(event) => {event.preventDefault(); document.getElementById('content')?.focus();}}>Skip to content</a>
<header class="slab"><div class="inner">
  <div class="top">
    <a class="brand" href="#overview"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="4" width="28" height="14" rx="5" fill="#fff"/><circle cx="6.5" cy="25" r="3.6" fill="#fff"/><circle cx="16" cy="25" r="3.6" fill="#fff"/><circle cx="25.5" cy="25" r="3.6" fill={waiting || !loaded ? '#ffc2d4' : '#fff'}/></svg>Personal Memory</a>
    <nav class="tabs" aria-label="Main">
      {#each main as [route, label, index]}
        <a href={'#'+route} aria-current={current === index || (index === 1 && inSystem) ? 'page' : undefined}>{label}</a>
      {/each}
    </nav>
    <button class="quiet" onclick={() => refresh()} disabled={app.busy || app.saving || app.checking || app.checkingBackup}
      title={app.lastRead ? `Last refreshed ${localStamp(app.lastRead)}` : undefined}>
      {app.busy || app.checking || app.checkingBackup ? 'Refreshing…' : stale && app.lastRead ? 'Refresh, this is old' : 'Refresh'}
    </button>
    {#if location.protocol === 'https:'}<form action="/logout" method="post"><button class="quiet">Sign out</button></form>{/if}
  </div>
  <div class="lead">
    <h1 id="page-heading" tabindex="-1" role={current === 0 ? 'status' : undefined}>{heading}</h1>
    {#if detail[current]}<p>{detail[current]}</p>{/if}
  </div>
  {#if inSystem}
    <nav class="tabs sub" aria-label="System">
      {#each system as [index, label]}<a href={'#'+routes[index]} aria-current={current === index ? 'page' : undefined}>{label}</a>{/each}
    </nav>
  {/if}
  {#if current === 0}
    {#if empty}<Welcome />{:else}<Waiting />{/if}
  {:else if current === 3 && !app.factsError}<FactSearch />{/if}
</div></header>
<main id="content" tabindex="-1" class="wrap">
  {#if app.error}<p class="bad alert" role="alert">{app.error}</p>{/if}
  <div class="notice" role="status">{app.saving ? 'Saving…' : app.notice}</div>
  {#if app.tab === 'Security'}<Security />
  {:else if app.tab === 'Athena'}<!-- Keep drafts mounted. -->
  {:else if app.tab === 'Overview'}<Overview />
  {:else if app.tab === 'Connections'}<Connections {summary} />
  {:else if app.busy && !app.revision}<Skeleton />
  {:else if app.tab === 'Facts & graph'}
    {#if !app.factsError}<Facts />{:else}<button onclick={() => refresh()}>Try again</button>{/if}
  {:else if app.tab === 'Storage & uploads'}<Storage {summary} />
  {:else if !summary}<p>Stack data unavailable. Refresh or choose another section.</p>
  {:else if app.tab === 'Lambdas'}<Lambdas {summary} />
  {/if}
  {#if visited}<div hidden={app.tab !== 'Athena'}><Athena /></div>{/if}
</main>
