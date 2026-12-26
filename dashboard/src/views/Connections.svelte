<script lang="ts">
  import { clientGuidance } from '../../../src/mcp/guidance';
  import { importPrompt } from '../../../src/mcp/import';
  import { app, checkSources, copyText } from '../lib/store.svelte';
  import { age, late, localStamp, lastSeen } from '../lib/operations';
  import type { Summary } from '../lib/types';
  import { appName, sourceName } from '../../../src/core/words';
  import { local } from '../lib/settings';
  import LocalConnect from '../components/LocalConnect.svelte';
  import { recall, remember } from '../lib/shape';
  import Bones from '../components/Bones.svelte';
  import Hold from '../components/Hold.svelte';
  import Dot from '../components/Dot.svelte';
  import Icon from '../components/Icon.svelte';
  import Table from '../components/Table.svelte';
  let { summary }: { summary: Summary | null } = $props();
  const address = $derived(summary?.outputs.HostedMcpUrl ?? summary?.outputs.McpUrl);
  // With Google sign-in, Claude and ChatGPT use the hosted address. Every other app uses the key address.
  const keyAddress = $derived(summary?.outputs.HostedMcpUrl ? summary?.outputs.McpUrl : undefined);
  const keys = $derived((summary?.tokens ?? []).filter(t => t.scope !== 'owner'));
  const loading = $derived(!app.revision);
  const finding = $derived(!app.sources && (!app.settled || app.checking));
  $effect(() => { if (summary) remember('keys', keys.length); if (app.sources) remember('sources', app.sources.results.length); });
  const copy = (value: string, label: string) => copyText(value, label).then(message => app.notice = message);
  const ADD = 'Use the add-source skill in my Personal Memory repo (.claude/skills/add-source/SKILL.md). Ask me what I want to keep, and show me a dry run before you save or deploy anything.';
</script>
<div class="sectionhead"><h2>Connect an app</h2></div>
<Hold name="connect" {loading}>{#snippet shape()}<div class="inputs"><Bones kind="card" rows={4} /><Bones kind="card" rows={4} /></div>{/snippet}
{#if local && summary}<LocalConnect />
{:else if address}
  <div class="inputs">
    <section class="card reach">
      <h3>{keyAddress || summary?.outputs.HostedMcpUrl ? 'Apps that sign in' : 'Apps with a key'}</h3>
      <p class="muted">{summary?.outputs.HostedMcpUrl ? 'Claude, ChatGPT, Claude Code, Codex, Cursor. They sign in with your Google account.' : 'Any app that supports MCP, with an app key. Claude and ChatGPT on the web need Google sign-in.'}</p>
      <p class="mono address">{address}</p>
      <button class="primary" onclick={() => copy(address!, 'Address')}>Copy address</button>
    </section>
    {#if keyAddress}
      <section class="card reach">
        <h3>Apps that use a key</h3>
        <p class="muted">Anything else that supports MCP. Make it a key with <code>npm run pm -- tokens new &lt;app&gt; --scope mcp --save</code>, then deploy.</p>
        <p class="mono address">{keyAddress}</p>
        <button onclick={() => copy(keyAddress!, 'Address')}>Copy key address</button>
      </section>
    {/if}
  </div>
{:else}<p class="card">{#if local}Couldn’t read your folder. Refresh to try again.{:else}Address unavailable. Check your AWS sign-in and refresh.{/if}</p>{/if}
</Hold>
  <p class="muted">Every app can suggest facts. None can approve them.</p>
  <div class="sectionhead"><h2>Tell it how to use your memory</h2></div>
  <div class="card rows prompts">
    <div><span><strong>Personal instructions</strong><p>Paste into the app’s settings, so it uses your facts without being asked.</p></span>
      <button onclick={() => copy(clientGuidance, 'Personal instructions')}>Copy personal instructions</button></div>
    <div><span><strong>Import prompt</strong><p>Asks an app for everything it knows about you, including sensitive history. Check its preview first, because even rejected suggestions stay in the history.</p></span>
      <button onclick={() => copy(importPrompt, 'Import prompt')}>Copy import prompt</button></div>
  </div>
{#if !local}
<div class="sectionhead"><h2>Sources</h2>
  {#if finding}<span class="muted small" aria-hidden="true"><span class="bone">Checked just now. Check again or copy the report</span></span>
  {:else if app.sources}<span class="muted small">Checked {age(app.now - app.sources.checked).toLowerCase()}. <button class="textlink" disabled={app.checking} onclick={checkSources}>Check again</button> or <button class="textlink" onclick={() => copy(app.sources?.report ?? '', 'Report')}>copy the report</button></span>{/if}
</div>
<Hold name="sourcetable" loading={finding}>{#snippet shape()}<Table headers={['Source','Last arrived','Expected within']} optional={[2]} loading rows={recall('sources', 3) || 1}>{''}</Table>{/snippet}
{#if !app.sources?.results.length}<p>Couldn’t check your sources. On this machine, sign in with <code>aws login</code>.</p><button onclick={checkSources}>Try again</button>
{:else}
  <Table headers={['Source','Last arrived','Expected within']} optional={[2]}>
    {#each app.sources.results as row (row.name)}
      {@const overdue = late(row, app.now)}
      <tr>
        <td><span class="named"><Dot name={sourceName(row.name)} late={overdue} small /><span>{sourceName(row.name)}{#if overdue}<br /><span class="muted small">{row.hint}</span>{/if}</span></span></td>
        <td><span class="date" class:warn={overdue}>{#if !overdue}<Icon name="check" /> {/if}{overdue ? 'Overdue, ' : ''}{lastSeen(row, app.now)}</span>{#if row.newestMs !== null}<br /><span class="muted small">{localStamp(row.newestMs)}</span>{/if}</td>
        <td class="muted optional">{row.maxAgeHours} hours</td>
      </tr>
    {/each}
  </Table>
{/if}
</Hold>
<div class="card" style="margin-top:12px">
  <div class="named"><span class="dot"><Icon name="plug" /></span><span><strong>Want something that isn’t here?</strong><br /><span class="muted">Paste this prompt to your coding assistant. A skill in the code shows it how to build, test and deploy the source.</span></span></div>
  <div class="controls"><button class="primary" onclick={() => copy(ADD, 'Prompt')}>Copy prompt</button></div>
</div>
<h2>Keys</h2>
<Hold name="keys" {loading}>{#snippet shape()}<Table headers={['Name','What it can do']} loading rows={recall('keys', 3) || 1}>{''}</Table>{/snippet}
<Table headers={['Name','What it can do']} empty={keys.length ? '' : summary ? 'No keys returned.' : 'Keys unavailable.'}>
  {#each keys as key}
    <tr><td><span class="named"><Dot name={appName(key.label)} small />{appName(key.label)}</span></td><td class="muted">{key.scope === 'mcp' ? 'Read facts, and suggest new ones' : key.scope === 'ingest' ? 'Send records in' : key.scope}</td></tr>
  {/each}
</Table></Hold>
{/if}
