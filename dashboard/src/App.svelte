<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { app, refresh } from './lib/store.svelte';
  import { resolve, routes, tabs } from './lib/routes';
  import { homeHeading, localStamp, problems } from './lib/operations';
  import FactSearch from './components/FactSearch.svelte';
  import Memory from './components/Memory.svelte';
  import Problems from './components/Problems.svelte';
  import Skeleton from './components/Skeleton.svelte';
  import Vitals from './components/Vitals.svelte';
  import Waiting from './components/Waiting.svelte';
  import Welcome from './components/Welcome.svelte';
  import Overview from './views/Overview.svelte';
  import Connections from './views/Connections.svelte';
  import Health from './views/Health.svelte';
  import Facts from './views/Facts.svelte';
  import Athena from './views/Athena.svelte';
  import System from './views/System.svelte';

  const summary = $derived(app.summary);
  const approved = $derived(app.facts.filter(f => f.status === 'active'));
  const waiting = $derived(app.facts.filter(f => f.status === 'proposed').length);
  const errors = $derived(summary?.lambdas.map(f => f.errors) ?? []);
  const broken = $derived(problems({ sources: app.sources?.results ?? [], backup: app.backup, errors, now: app.now }));
  const checked = $derived(!!app.sources && errors.length > 0 && !errors.includes(null));
  const loaded = $derived(app.revision > 0);
  const empty = $derived(loaded && !app.factsError && !app.facts.length);
  const heading = $derived.by(() => {
    if (app.tab === 'System') return errors.some(e => e) ? 'Something went wrong' : errors.length && !errors.includes(null) ? 'Running normally' : 'System';
    if (app.tab !== 'Home') return app.tab;
    if (!loaded) return 'Checking…';
    if (app.factsError) return 'Couldn’t load your facts';
    if (empty) return 'It’s running. Now give it something to keep.';
    if (!waiting && !broken.length && app.checking && !app.sources) return 'Checking…';
    return homeHeading(waiting, broken.length, checked);
  });
  const detail: Partial<Record<typeof app.tab, string>> = {
    Health: 'What your phone and watch recorded over the last two weeks.',
    Connections: 'Apps read your facts and suggest new ones. Sources send records in, and can’t read anything.',
    System: 'The parts this runs on, in your own AWS account.',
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
  $effect(() => { if (app.tab === 'Health') visited = true; });
  // Sections above the one you asked for fill in later, so hold it in place until they have, or until you move.
  let release = () => {};
  function settle(section?: string) {
    release();
    if (!section) return;
    const hold = () => document.getElementById(section)?.scrollIntoView();
    const watch = new ResizeObserver(hold), moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const timer = setTimeout(() => release(), 15000);
    release = () => { watch.disconnect(); clearTimeout(timer); for (const m of moves) window.removeEventListener(m, release); release = () => {}; };
    for (const m of moves) window.addEventListener(m, release, { passive: true });
    void tick().then(() => { hold(); watch.observe(document.getElementById('content')!); });
  }
  function readLocation() {
    const { tab, section } = resolve(location.hash);
    app.tab = tab;
    if (section) history.replaceState(null, '', '#' + routes[tab]);
    window.scrollTo(0,0);
    settle(section);
  }
  onMount(() => {
    readLocation(); ready = true;
    if (!location.hash) history.replaceState(null, '', '#overview');
    window.addEventListener('hashchange', readLocation);
    document.addEventListener('visibilitychange',wake);
    const timer = setInterval(() => app.now = Date.now(), 30000);
    void refresh();
    return () => { release(); clearInterval(timer); clearTimeout(noticeTimer); document.removeEventListener('visibilitychange',wake); window.removeEventListener('hashchange',readLocation); };
  });
  $effect(() => {
    if (!ready) return;
    const hash = '#' + routes[app.tab];
    if (location.hash !== hash) { history.pushState(null, '', hash); window.scrollTo(0,0); }
  });
</script>
<svelte:head><title>{app.tab === 'Home' && waiting ? `(${waiting}) ` : ''}{app.tab} · Personal Memory</title></svelte:head>
<a class="skip" href="#content" onclick={(event) => {event.preventDefault(); document.getElementById('content')?.focus();}}>Skip to content</a>
<header class="slab"><div class="inner">
  <div class="top">
    <a class="brand" href="#overview"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="4" width="28" height="14" rx="5" fill="#fff"/><circle cx="6.5" cy="25" r="3.6" fill="#fff"/><circle cx="16" cy="25" r="3.6" fill="#fff"/><circle cx="25.5" cy="25" r="3.6" fill={waiting || broken.length || !loaded ? '#ffdcd4' : '#fff'}/></svg>Personal Memory</a>
    <nav class="tabs" aria-label="Main">
      {#each tabs as tab}
        <a href={'#'+routes[tab]} aria-current={app.tab === tab ? 'page' : undefined}>{tab}{#if tab === 'Home' && waiting}<span class="count" aria-label={`${waiting} waiting`}>{waiting}</span>{/if}</a>
      {/each}
    </nav>
    <button class="quiet" onclick={() => refresh()} disabled={app.busy || app.saving || app.checking || app.checkingBackup}
      title={app.lastRead ? `Last refreshed ${localStamp(app.lastRead)}` : undefined}>
      {app.busy || app.checking || app.checkingBackup ? 'Refreshing…' : stale && app.lastRead ? 'Refresh, this is old' : 'Refresh'}
    </button>
    {#if location.protocol === 'https:'}<form action="/logout" method="post"><button class="quiet">Sign out</button></form>{/if}
  </div>
  <div class="lead">
    <h1 id="page-heading" tabindex="-1" role={app.tab === 'Home' ? 'status' : undefined}>{heading}</h1>
    {#if detail[app.tab]}<p>{detail[app.tab]}</p>{/if}
    {#if app.tab === 'Home' && loaded && !empty}<Vitals {errors} />{/if}
  </div>
  {#if app.tab === 'Home'}
    {#if empty}<Welcome />{:else}<Waiting /><Problems list={broken} />{#if approved.length}<Memory facts={approved} />{/if}{/if}
  {:else if app.tab === 'Facts' && !app.factsError}<FactSearch />{/if}
</div></header>
<main id="content" tabindex="-1" class="wrap">
  {#if app.error}<p class="bad alert" role="alert">{app.error}</p>{/if}
  <div class="notice" role="status">{app.saving ? 'Saving…' : app.notice}</div>
  {#if app.tab === 'Home'}<Overview />
  {:else if app.tab === 'Connections'}<Connections {summary} />
  {:else if app.tab === 'System'}<System {summary} />
  {:else if app.busy && !app.revision}<Skeleton />
  {:else if app.tab === 'Facts'}
    {#if !app.factsError}<Facts />{:else}<button onclick={() => refresh()}>Try again</button>{/if}
  {:else}<Health />{/if}
  <!-- Stays mounted, so a query you're writing survives a look at another page. -->
  {#if visited}<div id="ask" hidden={app.tab !== 'Health'}><h2>Ask something else</h2><Athena /></div>{/if}
</main>
