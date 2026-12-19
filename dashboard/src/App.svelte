<script lang="ts">
  import { onMount } from 'svelte';
  import { app, loadBucket, refresh, showFacts, tabs } from './lib/store.svelte';
  import { aws } from './lib/links';
  import { localStamp } from './lib/operations';
  import Icon from './components/Icon.svelte';
  import Skeleton from './components/Skeleton.svelte';
  import Overview from './views/Overview.svelte';
  import Lambdas from './views/Lambdas.svelte';
  import Storage from './views/Storage.svelte';
  import Facts from './views/Facts.svelte';
  import Athena from './views/Athena.svelte';
  import Security from './views/Security.svelte';

  const summary = $derived(app.summary);
  const pending = $derived(app.facts.filter(f => f.status === 'proposed').length);
  const routes = ['overview','lambda','storage','facts','query','security'] as const;
  const labels = ['Overview','Lambdas','Storage','Facts','Athena','Security'];
  const current = $derived(tabs.indexOf(app.tab));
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
<svelte:head><title>{app.tab} · Personal memory</title></svelte:head>
<a class="skip" href="#content" onclick={(event) => {event.preventDefault(); document.getElementById('content')?.focus();}}>Skip to content</a>
<header>
  <div class="wrap top">
    <a class="brand" href="#overview" aria-label="Personal memory overview"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>Personal memory</a>
    {#if summary}<a class="region" href={aws(summary.region).stack} target="_blank" rel="noreferrer" title={summary.stack}>{summary.region}<Icon name="link" /></a>{/if}
    <span class="grow"></span>
    {#if location.protocol === 'https:'}<form action="/logout" method="post"><button>Sign out</button></form>{/if}
    {#if pending}<button class="warn" onclick={() => showFacts('proposed')}>Review {pending} proposed</button>{/if}
    <button class="refresh" onclick={() => refresh()} disabled={app.busy || app.saving || app.checking || app.checkingBackup}>
      <Icon name="refresh" />{app.busy || app.checking || app.checkingBackup ? 'Refreshing…' : 'Refresh'}
    </button>
  </div>
  <nav class="wrap" aria-label="Dashboard sections">
    {#each [0,3,2,1,4,5] as i}
      <a href={'#'+routes[i]} aria-current={current === i ? 'page' : undefined}><Icon name={routes[i]!} />{labels[i]}</a>
    {/each}
  </nav>
</header>
<main id="content" tabindex="-1" class="wrap">
  <div class="pageheading">
    <h1>{current === 0 ? 'System overview' : app.tab}</h1>
    {#if app.lastRead}<span class="muted" class:warn={app.now-app.lastRead>900000}>{app.now-app.lastRead>900000 ? 'Refresh recommended · ' : ''}{app.busy ? 'Refreshing…' : `Last refresh ${localStamp(app.lastRead)}`}</span>{/if}
  </div>
  {#if app.error}<p class="bad alert" role="alert">{app.error}</p>{/if}
  <div class="notice" role="status">{app.saving ? 'Saving fact…' : app.notice}</div>
  {#if app.tab === 'Security'}<Security />
  {:else if app.tab === 'Athena'}<!-- Keep drafts mounted. -->
  {:else if app.tab === 'Overview'}<Overview {summary} />
  {:else if app.busy && !app.revision}<Skeleton />
  {:else if app.tab === 'Facts & graph'}
    {#if !app.factsError}<Facts />{:else}<button onclick={() => refresh()}>Retry facts</button>{/if}
  {:else if app.tab === 'Storage & uploads'}<Storage {summary} />
  {:else if !summary}<p>Stack data unavailable. Refresh or choose another section.</p>
  {:else if app.tab === 'Lambdas'}<Lambdas {summary} />
  {/if}
  {#if visited}<div hidden={app.tab !== 'Athena'}><Athena /></div>{/if}
</main>