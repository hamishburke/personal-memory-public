<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { app, lookAgain, refresh } from './lib/store.svelte';
  import { resolve, routes, tabs } from './lib/routes';
  import { local } from './lib/settings';
  import { recall, recallAll, remember } from './lib/shape';
  import { homeHeading, localStamp, problems } from './lib/operations';
  import FactSearch from './components/FactSearch.svelte';
  import Memory from './components/Memory.svelte';
  import Problems from './components/Problems.svelte';
  import Bones from './components/Bones.svelte';
  import Hold from './components/Hold.svelte';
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
  const checked = $derived(local ? !app.factsError : !!app.sources && errors.length > 0 && !errors.includes(null));
  const loaded = $derived(app.revision > 0);
  const shown = $derived(tabs.filter(t => !local || (t !== 'System' && (t !== 'Health' || summary?.local?.health))));
  const empty = $derived(loaded && !app.factsError && !app.facts.length);
  const heading = $derived.by(() => {
    if (app.tab === 'System') return !loaded ? '' : errors.some(e => e) ? 'Something went wrong' : errors.length && !errors.includes(null) ? 'Running normally' : 'System';
    if (app.tab !== 'Home') return app.tab;
    if (!loaded) return '';
    if (app.factsError) return 'Couldn’t load your facts';
    if (empty) return local ? 'It’s running. Now ask your app to remember something.' : 'It’s running. Now give it something to keep.';
    if (!waiting && !broken.length && !app.settled) return '';
    return homeHeading(waiting, broken.length, checked);
  });
  const detail: Partial<Record<typeof app.tab, string>> = {
    Health: 'What your phone and watch recorded over the last two weeks.',
    Connections: local ? 'Apps read your approved facts and suggest new ones. Only you can approve them, here.' : 'Apps read your facts and suggest new ones. Sources send records in, and can’t read anything.',
    System: 'The parts this runs on, in your own AWS account.',
  };
  // The last heading's length, without its words, so the placeholder wraps the way it did.
  const guess = $derived(app.tab === 'System' ? 'Running normally' : homeHeading(recall('waiting', 0), recall('problems', 0), true));
  $effect(() => {
    if (!loaded || app.factsError) return;
    remember('waiting', Math.min(waiting, 5)); remember('topics', topicSizes(approved)); remember('empty', empty ? 1 : 0);
    if (app.settled) remember('problems', broken.length);
  });
  const topicSizes = (facts: typeof approved) => Object.values(facts.reduce<Record<string, number>>((n, f) => ({ ...n, [f.category]: (n[f.category] ?? 0) + 1 }), {})).sort((a, b) => b - a);
  let h1 = $state<HTMLElement>();
  const headingHeight = recallAll('heading', [0, 0]).at(Math.abs(recallAll('heading', [0, 0])[0]! - innerWidth) < 24 ? 1 : 2) ?? 0;
  $effect(() => { if (app.settled && loaded && app.tab === 'Home' && heading && h1) remember('heading', [innerWidth, h1.offsetHeight]); });
  const stale = $derived(app.now - app.lastRead > 900000);

  let visited = $state(false);
  let ready = $state(false);
  function wake() {
    app.now = Date.now();
    if (local) { if (!document.hidden) void lookAgain(); return; }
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
    app.tab = local && tab === 'System' ? 'Home' : tab;
    if (section) history.replaceState(null, '', '#' + routes[tab]);
    window.scrollTo(0,0);
    settle(section);
  }
  onMount(() => {
    readLocation(); ready = true;
    if (!location.hash) history.replaceState(null, '', '#overview');
    window.addEventListener('hashchange', readLocation);
    document.addEventListener('visibilitychange',wake);
    if (local) window.addEventListener('focus',wake);
    const timer = setInterval(() => { if (local) wake(); else app.now = Date.now(); }, local ? 5000 : 30000);
    void refresh();
    return () => { release(); clearInterval(timer); clearTimeout(noticeTimer); document.removeEventListener('visibilitychange',wake); window.removeEventListener('focus',wake); window.removeEventListener('hashchange',readLocation); };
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
      {#each shown as tab}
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
    <h1 bind:this={h1} id="page-heading" tabindex="-1" role={app.tab === 'Home' ? 'status' : undefined} style:min-height={app.tab === 'Home' && !app.settled ? `${headingHeight}px` : undefined}>{#if heading}{heading}{:else}<span class="sr">Loading</span><span class="bone" aria-hidden="true">{guess}</span>{/if}</h1>
    {#if detail[app.tab]}<p>{detail[app.tab]}</p>{/if}
    {#if app.tab === 'Home' && !empty && !local}<Vitals {errors} />{/if}
  </div>
  {#if app.tab === 'Home'}
    {#if empty || (!loaded && recall('empty', 0))}<Hold name="welcome" loading={!loaded}>{#snippet shape()}<Bones kind="waiting" rows={4} />{/snippet}<Welcome /></Hold>
    {:else}
      {#if loaded ? waiting : recall('waiting', 1)}<Hold name="waiting" loading={!loaded}>{#snippet shape()}<Bones kind="waiting" rows={recall('waiting', 1)} />{/snippet}<Waiting /></Hold>{/if}
      {#if app.settled && loaded ? broken.length : recall('problems', 0) || broken.length}<Hold name="problems" loading={!loaded || !app.settled}>{#snippet shape()}<Bones kind="waiting" rows={recall('problems', 1) || 1} />{/snippet}<Problems list={broken} /></Hold>{/if}
      {#if approved.length || !loaded}<Memory facts={approved} loading={!loaded} />{/if}
    {/if}
  {:else if app.tab === 'Facts' && !app.factsError}<FactSearch />{/if}
</div></header>
<main id="content" tabindex="-1" class="wrap">
  {#if app.error}<p class="bad alert" role="alert">{app.error}</p>{/if}
  <div class="notice" role="status">{app.saving ? 'Saving…' : app.notice}</div>
  {#if app.tab === 'Home'}<Overview />
  {:else if app.tab === 'Connections'}<Connections {summary} />
  {:else if app.tab === 'System'}<System {summary} />
  {:else if app.tab === 'Facts'}
    {#if !app.factsError}<Facts />{:else}<button onclick={() => refresh()}>Try again</button>{/if}
  {:else}<Health />{/if}
  <!-- Stays mounted, so a query you're writing survives a look at another page. -->
  {#if visited && !local}<div id="ask" hidden={app.tab !== 'Health'}><h2>Ask something else</h2><Athena /></div>{/if}
</main>
