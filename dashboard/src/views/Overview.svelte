<script lang="ts">
  import type { Summary } from '../lib/types';
  import { app, copyText, showFacts } from '../lib/store.svelte';
  import { fmt, bytes } from '../lib/format';
  import { clientGuidance } from '../../../src/mcp/guidance';
  import { importPrompt } from '../../../src/mcp/import';
  import { aws } from '../lib/links';
  import { age, backupUrl, backupStatus, errorSummary, localStamp } from '../lib/operations';
  import { checkSources, checkBackup } from '../lib/store.svelte';

  import Table from '../components/Table.svelte';
  import Icon from '../components/Icon.svelte';
  let { summary }: { summary: Summary | null } = $props();
  const endpoints = {
    McpUrl: 'MCP', ReviewUrl: 'Review page', HealthIngestUrl: 'Health ingest',
    ShortcutsIngestUrl: 'Shortcuts ingest', ShortcutsUploadUrl: 'Presigned upload',
    FactsTableName: 'Facts table', BucketName: 'Bucket', AthenaWorkgroup: 'Athena workgroup'
  };
  const scopes = $derived([...new Set((summary?.tokens ?? []).map(t => t.scope))]);
  const outputs = $derived(Object.entries(endpoints).filter(([key]) => summary?.outputs[key]));
  const names: Record<string,string> = { 'shortcuts-push':'Shortcut upload', steps:'Steps', sleep:'Sleep', transcripts:'Claude Code transcripts' };
  const errors = $derived(summary?.lambdas.map(f => f.errors) ?? []);
  const backup = $derived(backupStatus(app.backup, app.now));
  const active = $derived(app.facts.filter(f => f.status === 'active').length);
  const proposed = $derived(app.facts.some(f => f.status === 'proposed'));
  const sources = $derived((app.sources?.results ?? []).map(row => ({...row,
    late: !row.ok || row.newestMs === null || app.now-row.newestMs > row.maxAgeHours * 3600000
  })).sort((a,b) => Number(b.late)-Number(a.late)));
</script>
<div class="overview">
  <section class="sources">
    <div class="sectionhead"><h2>Source freshness</h2>
      {#if app.sources && !app.checking}<button class="textlink" onclick={() => copyText(app.sources?.report ?? '', 'Report').then(message => app.notice = message)}>Copy report</button>{/if}
    </div>
    {#if app.checking}<p class="skeleton" role="status">Checking uploads and observations…</p>
    {:else if !sources.length}
      <p>Source check unavailable. Check your AWS session with <code>aws login</code>.</p>
      <button onclick={checkSources}>Retry source check</button>
    {:else}
      <div class="sourceHead muted"><span>Source</span><span>Latest</span><span>Age / limit</span><span>Status</span></div>
      {#each sources as row (row.name)}
        <details class="reading" open={row.late}>
          <summary>
            <span class="sourceName"><Icon name="right" />{names[row.name] ?? row.name}</span>
            <span class="when">{row.newestMs === null ? 'Not seen' : localStamp(row.newestMs)}</span>
            <span class="limit">{row.newestMs === null ? '—' : Math.max(0,(app.now-row.newestMs)/3600000).toFixed(1)+' h'} / {row.maxAgeHours} h</span>
            <span class={row.late ? 'warn' : 'ok'}>{row.late ? 'Overdue' : 'Current'}</span>
          </summary>
          <p>{row.late ? row.hint : row.name === 'shortcuts-push' || row.name === 'transcripts' ? 'Based on the last file received, not the time of its contents.' : 'Based on the newest recorded observation, not the time of the upload.'}</p>
        </details>
      {/each}
      <div class="checkfoot muted">Checked {age(app.now - (app.sources?.checked ?? app.now)).toLowerCase()}<button class="textlink" onclick={checkSources}>Check again</button></div>
    {/if}
  </section>
  {#if backupUrl}<section class="backups">
    <div class="sectionhead"><h2>Encrypted backup</h2><a href={backupUrl+'/actions/workflows/weekly.yml'} target="_blank" rel="noreferrer">Runs <Icon name="link" /></a></div>
    {#if app.checkingBackup}<p class="skeleton" role="status">Checking GitHub…</p>
    {:else if app.backup}
      <a class="release" target="_blank" rel="noreferrer" href={backupUrl+'/releases/tag/'+app.backup.tag}>
        <strong class={backup==='On schedule'?'ok':'warn'}>{backup}</strong>
        <span>Latest snapshot {age(app.now-app.backup.published).toLowerCase()}</span>
        <span class="muted">{localStamp(app.backup.published)} · {bytes(app.backup.size)}</span>
        <span class="muted">GitHub Releases <Icon name="link" /></span>
      </a>
      {#if app.backup.reportedAt}<p class="muted">Reported {localStamp(app.backup.reportedAt)}</p>{/if}
      <a href={backupUrl+'#restore-offline'} target="_blank" rel="noreferrer">Recovery instructions <Icon name="link" /></a>
    {:else}
      <p>Backup status unavailable. <a href={backupUrl+'/releases'} target="_blank" rel="noreferrer">Check private releases</a></p>
      <button onclick={checkBackup}>Retry backup check</button>
    {/if}
  </section>{/if}
</div>
<h2>Archive and services</h2>
<div class="opslinks">
  <button onclick={() => showFacts('active')}>Active facts <strong>{!app.revision ? 'Loading…' : app.factsError ? 'Unavailable' : fmt(active)}</strong><Icon name="right" /></button>
  <button onclick={() => showFacts('proposed')}>Review queue <strong class:warn={proposed}>{!app.revision ? 'Loading…' : app.factsError ? 'Unavailable' : proposed ? 'Review' : 'Clear'}</strong><Icon name="right" /></button>
  <button onclick={() => { app.errorsOnly = errors.some(e => e && e > 0); app.lambdaState = ''; app.tab = 'Lambdas'; }}>Lambda errors · 24 h <strong class:warn={errors.includes(null)} class:bad={errors.some(e => e && e > 0)}>{!app.revision ? 'Loading…' : errorSummary(errors)}</strong><Icon name="right" /></button>
  <button onclick={() => { app.prefix = ''; app.tab = 'Storage & uploads'; }}>Storage & uploads <strong>Browse</strong><Icon name="right" /></button>
</div>
{#if summary}
<details class="configuration">
<summary><Icon name="right" />Connections & stack endpoints</summary>
{#if summary.availability && !summary.availability.outputs}<p class="warn">Stack details unavailable. Check AWS sign-in and refresh.</p>{/if}
{#if summary.outputs.HostedMcpUrl}
  <h2>Claude and ChatGPT</h2>
  <code style="overflow-wrap:anywhere">{summary.outputs.HostedMcpUrl}</code>
  <p>Choose OAuth and automatic registration. The connector can propose facts, not approve them.</p>
  <div class="controls">
    <button onclick={() => copyText(summary?.outputs.HostedMcpUrl ?? '', 'MCP URL').then(message => app.notice = message)}>Copy MCP URL</button>
    <button onclick={() => copyText(clientGuidance, 'Personal instructions').then(message => app.notice = message)}>Copy personal instructions</button>
  </div>
  <p class="muted">Paste into Claude or ChatGPT personal instructions for everyday use. This does not import history.</p>
  <div class="controls">
    <button onclick={() => copyText(importPrompt, 'Import prompt').then(message => app.notice = message)}>Copy full personal import prompt</button>
  </div>
  <p class="muted">The import prompt includes sensitive personal history. Review the preview before submitting. Even rejected proposals remain in history.</p>
{/if}
<h2>Connections</h2>
{#each scopes as scope}
  <div class="connections">
    <span class="muted">{scope === 'mcp' ? 'MCP' : scope}</span>
    {#each summary.tokens.filter(t => t.scope === scope) as token}
      <button class="chip mono" title="Copy token label"
        onclick={() => copyText(token.label, 'Label').then(message => app.notice = message)}>{token.label}</button>
    {/each}
  </div>
{:else}
  <p class="muted">No connection labels returned.</p>
{/each}
<h2>Stack endpoints</h2>
<Table headers={['Endpoint','Value','AWS console']} empty={outputs.length ? '' : 'No endpoints returned.'}>
  {#each outputs as [key, label]}
    {@const value = summary.outputs[key]}
    {#if value}
      {@const consoleUrl = aws(summary.region).endpoint(key, value)}
      <tr>
        <td>{label}</td>
        <td><a class="mono" target="_blank" rel="noreferrer" href={key.endsWith('Url') ? value : consoleUrl}>{value}</a></td>
        <td><a data-row target="_blank" rel="noreferrer" href={consoleUrl} aria-label={`Open ${label} in AWS console`}>Open<Icon name="link" /></a></td>
      </tr>
    {/if}
  {/each}
</Table>
</details>
{/if}
