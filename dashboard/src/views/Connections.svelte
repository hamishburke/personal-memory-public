<script lang="ts">
  import { clientGuidance } from '../../../src/mcp/guidance';
  import { importPrompt } from '../../../src/mcp/import';
  import { app, checkSources, copyText } from '../lib/store.svelte';
  import { age, late, localStamp, sinceHours } from '../lib/operations';
  import type { Summary } from '../lib/types';
  import { appName, sourceName } from '../../../src/core/words';
  import Dot from '../components/Dot.svelte';
  import Icon from '../components/Icon.svelte';
  import Table from '../components/Table.svelte';
  let { summary }: { summary: Summary | null } = $props();
  const address = $derived(summary?.outputs.HostedMcpUrl ?? summary?.outputs.McpUrl);
  // With Google sign-in, Claude and ChatGPT use the hosted address. Every other app uses the key address.
  const keyAddress = $derived(summary?.outputs.HostedMcpUrl ? summary?.outputs.McpUrl : undefined);
  const keys = $derived((summary?.tokens ?? []).filter(t => t.scope !== 'owner'));
  const copy = (value: string, label: string) => copyText(value, label).then(message => app.notice = message);
  const ADD = 'Use the add-source skill in my Personal Memory repo (.claude/skills/add-source/SKILL.md). Ask me what I want to keep, and show me a dry run before you save or deploy anything.';
</script>
<h2>Apps</h2>
<div class="card">
  {#if address}
    <p class="mono">{address}</p>
    <p>{summary?.outputs.HostedMcpUrl ? 'Add this address to Claude, ChatGPT or an app on your computer that signs in to MCP servers, such as Claude Code, Codex or Cursor. They sign in with your Google account.' : 'Add this address to any app that supports MCP, with an app key. Claude and ChatGPT on the web need Google sign-in.'} The app can suggest facts, not approve them.</p>
    <div class="controls">
      <button class="primary" onclick={() => copy(address!, 'Address')}>Copy address</button>
      <button onclick={() => copy(clientGuidance, 'Personal instructions')}>Copy personal instructions</button>
      <button onclick={() => copy(importPrompt, 'Import prompt')}>Copy import prompt</button>
    </div>
    {#if keyAddress}
      <p class="mono">{keyAddress}</p>
      <p>Any other app that supports MCP uses this address with an app key of its own. Make one with <code>npm run pm -- tokens new &lt;app&gt; --scope mcp --save</code>, then deploy.</p>
      <div class="controls"><button onclick={() => copy(keyAddress!, 'Address')}>Copy key address</button></div>
    {/if}
    <p class="muted small">Paste the personal instructions into the app’s settings, so that it uses your facts without being asked. The import prompt asks an app for everything it knows about you. That includes sensitive history, so check its preview first. Even rejected suggestions stay in the history.</p>
  {:else}<p>{app.busy ? 'Loading…' : 'Address unavailable. Check your AWS sign-in and refresh.'}</p>{/if}
</div>
<div class="sectionhead"><h2>Sources</h2>
  {#if app.sources && !app.checking}<span class="muted small">Checked {age(app.now - app.sources.checked).toLowerCase()}. <button class="textlink" onclick={checkSources}>Check again</button> or <button class="textlink" onclick={() => copy(app.sources?.report ?? '', 'Report')}>copy the report</button></span>{/if}
</div>
{#if app.checking}<p class="skeleton" role="status">Checking what’s arrived…</p>
{:else if !app.sources?.results.length}<p>Couldn’t check your sources. On this machine, sign in with <code>aws login</code>.</p><button onclick={checkSources}>Try again</button>
{:else}
  <Table headers={['Source','Last arrived','Expected within']} optional={[2]}>
    {#each app.sources.results as row (row.name)}
      {@const overdue = late(row, app.now)}
      <tr>
        <td><span class="named"><Dot name={sourceName(row.name)} small /><span>{sourceName(row.name)}{#if overdue}<br /><span class="muted small">{row.hint}</span>{/if}</span></span></td>
        <td><span class="date" class:warn={overdue}>{overdue ? 'Overdue, ' : ''}{sinceHours(row, app.now)}</span>{#if row.newestMs !== null}<br /><span class="muted small">{localStamp(row.newestMs)}</span>{/if}</td>
        <td class="muted optional">{row.maxAgeHours} hours</td>
      </tr>
    {/each}
  </Table>
{/if}
<div class="card" style="margin-top:12px">
  <div class="named"><span class="dot"><Icon name="plug" /></span><span><strong>Want something that isn’t here?</strong><br /><span class="muted">Paste this prompt to your coding assistant. A skill in the code shows it how to build, test and deploy the source.</span></span></div>
  <div class="controls"><button class="primary" onclick={() => copy(ADD, 'Prompt')}>Copy prompt</button></div>
</div>
<h2>Keys</h2>
<Table headers={['Name','What it can do']} empty={keys.length ? '' : summary ? 'No keys returned.' : 'Keys unavailable.'}>
  {#each keys as key}
    <tr><td><span class="named"><Dot name={appName(key.label)} small />{appName(key.label)}</span></td><td class="muted">{key.scope === 'mcp' ? 'Read facts, and suggest new ones' : key.scope === 'ingest' ? 'Send records in' : key.scope}</td></tr>
  {/each}
</Table>
