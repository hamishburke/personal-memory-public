<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { github } from '../lib/links';
  import { githubRepo } from '../lib/settings';
  import { security } from '../lib/store.svelte';
  import Bones from '../components/Bones.svelte';
  import Hold from '../components/Hold.svelte';
  import { fmt } from '../lib/format';
  import Figure from '../components/Figure.svelte';
  import Icon from '../components/Icon.svelte';
  import FilterChips from '../components/FilterChips.svelte';
  import Table from '../components/Table.svelte';
  import StateChip from '../components/StateChip.svelte';
  const again = () => security.load(app.revision, true);
  $effect(() => { void security.load(Math.max(1, app.revision)); });
  let source = $state('');
  let severity = $state('');
  const urgent = 'critical / high';
  const high = (level: string) => ['critical','high'].includes(level);
  function filter(name: string, level = '') {
    source = name;
    severity = level;
  }
</script>
<Hold name="security" loading={!security.value && (security.busy || !security.error)}>{#snippet shape()}<div class="figures"><Bones kind="card" rows={2} /><Bones kind="card" rows={2} /><Bones kind="card" rows={2} /></div>{/snippet}
{#if security.value}
  {@const result = security.value}
  {@const db = result.dependabot}
  {@const npm = result.npm}
  {@const alerts = [
    ...db.alerts.map(a => ({ ...a, source: 'Dependabot' })),
    ...npm.vulnerabilities.map(v => ({ source: 'npm', severity: v.severity, pkg: v.name,
      summary: v.via.join(', '), fixedIn: v.fixAvailable,
      url: v.url || 'https://www.npmjs.com/package/' + v.name }))
  ]}
  {@const rows = alerts.filter(a => (!source || a.source === source) &&
    (!severity || (severity === urgent ? high(a.severity) : severity === a.severity)))}
  {#if result.reportedAt}<p class="muted">Daily GitHub report · {new Date(result.reportedAt).toLocaleString('en-NZ')}</p>{/if}
  <div class="figures">
    {#if db.enabled}
      <Figure label="Dependabot alerts" value={fmt(db.alerts.length)} onclick={() => filter('Dependabot')} />
      <Figure label="Critical / high Dependabot alerts" value={fmt(db.alerts.filter(a => high(a.severity)).length)} alert={db.alerts.some(a => high(a.severity))}
        onclick={() => filter('Dependabot', urgent)} />
    {/if}
    <Figure label="npm audit" value={fmt(npm.summary?.total)} onclick={() => filter('npm')} />
  </div>
  {#if githubRepo}<div class="controls">
    <StateChip word={db.enabled ? 'Enabled' : 'Unavailable'} title="Dependabot settings"
      onclick={() => window.open(github('settings/security_analysis'), '_blank', 'noopener')} />
    <a href={github('security/dependabot')} target="_blank" rel="noreferrer">Dependabot</a>
    <a href={github('security')} target="_blank" rel="noreferrer">Security overview</a>
  </div>{/if}
  {#if !db.enabled}<p class="warn" role="alert">Dependabot unavailable. {db.error ?? 'Check GitHub access.'}</p>{/if}
  {#if !npm.summary}<p class="warn" role="alert">npm audit unavailable. Check network access.</p>{/if}
  {#if !db.enabled || !npm.summary}<button onclick={again}>Retry checks</button>{/if}
  <FilterChips filters={[
    ['source', source, () => source = ''], ['severity', severity, () => severity = '']
  ]} />
  {#if alerts.length || severity || source}
    <Table headers={['Source','Severity','Package','Advisory','Fix']} empty={rows.length ? '' : (source === 'npm' && !npm.summary) || (source === 'Dependabot' && !db.enabled) ? 'Check unavailable.' : 'No matching advisories.'}>
      {#each rows as a}
        <tr>
          <td><button class="chip" onclick={() => source = source === a.source ? '' : a.source}>{a.source}</button></td>
          <td><StateChip word={a.severity} onclick={() => severity = severity === a.severity ? '' : a.severity} /></td>
          <td><a data-row class="mono" href={a.url} target="_blank" rel="noreferrer">{a.pkg}</a></td>
          <td>{a.summary}</td><td class="mono">{a.fixedIn ?? 'Unknown'}
            {#if 'pr' in a && a.pr}<a href={a.pr} target="_blank" rel="noreferrer">PR #{a.prNumber}</a>{/if}
          </td>
        </tr>
      {/each}
    </Table>
  {:else if db.enabled && npm.summary}
    <p class="card calm" role="status"><Icon name="check" /> No open advisories.</p>
  {/if}
  {#if githubRepo}<h3 class="sub"><a href={github('pulls?q=is%3Apr+is%3Aopen+author%3Aapp%2Fdependabot')} target="_blank" rel="noreferrer">
    Open Dependabot pull requests
  </a></h3>
  <Table headers={['PR','Title']} numeric={[0]} empty={!result.prsAvailable ? 'Could not check pull requests. Open GitHub to verify.' : result.prs.length ? '' : 'No open Dependabot pull requests.'}>
    {#each result.prs as pr}
      <tr><td class="num"><a data-row href={pr.url} target="_blank" rel="noreferrer">#{pr.number}</a></td><td>{pr.title}</td></tr>
    {/each}
  </Table>{/if}
{:else}
  <p role="alert" class="bad">{security.error || 'Security checks unavailable.'}</p>
  {#if githubRepo}<a href={github('security/dependabot')} target="_blank" rel="noreferrer">Open Dependabot on GitHub</a>{/if}
  <button onclick={again}>Retry checks</button>
{/if}
</Hold>
