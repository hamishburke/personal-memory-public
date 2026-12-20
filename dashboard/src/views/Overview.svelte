<script lang="ts">
  import { app, checkSources, checkBackup, showFacts } from '../lib/store.svelte';
  import { age, backupStatus, backupUrl, errorSummary, late, localStamp } from '../lib/operations';
  import { from, sourceName } from '../../../src/core/words';
  import Plugs from '../components/Plugs.svelte';
  import Table from '../components/Table.svelte';
  const errors = $derived(app.summary?.lambdas.map(f => f.errors) ?? []);
  const failing = $derived(errors.some(e => e));
  const overdue = $derived((app.sources?.results ?? []).filter(row => late(row, app.now)));
  const backup = $derived(backupStatus(app.backup, app.now));
  const approved = $derived(app.facts.filter(f => f.status === 'active').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
</script>
<h2 class="sr">What’s connected</h2>
<Plugs />
<div class="columns">
  <section>
    <div class="sectionhead"><h2>Approved facts</h2>{#if approved.length}<button class="textlink" onclick={() => showFacts('active')}>See all {approved.length}</button>{/if}</div>
    <Table headers={['Fact','From','Last changed']} optional={[2]} loading={!app.revision} empty={approved.length ? '' : app.factsError ? 'Facts unavailable.' : 'Nothing approved yet.'}>
      {#each approved.slice(0, 6) as f (f.id)}
        <tr>
          <td><button data-row class="plain" onclick={() => showFacts('active', '', f.id)}>{f.statement}</button></td>
          <td class="muted">{from(f.assertedBy)}</td><td class="muted date optional">{localStamp(Date.parse(f.updatedAt))}</td>
        </tr>
      {/each}
    </Table>
  </section>
  <section>
    <div class="sectionhead"><h2>How it’s running</h2></div>
    <div class="card rows">
      {#if app.checking}<p role="status">Checking sources…</p>
      {:else if !app.sources}<div><strong>Couldn’t check your sources</strong><button class="textlink" onclick={checkSources}>Try again</button></div>
      {:else}
        {#each overdue as row (row.name)}<div><strong><span class="warn">{sourceName(row.name)} stopped arriving</span></strong><p>{row.hint}</p></div>
        {:else}<div><strong>Every source is up to date</strong><p>Checked {age(app.now - app.sources.checked).toLowerCase()}</p></div>{/each}
      {/if}
      {#if backupUrl}
        <div>
          {#if app.checkingBackup}<p role="status">Checking the backup…</p>
          {:else if app.backup}<strong><span class={backup === 'On schedule' ? '' : 'warn'}>Backup {backup.toLowerCase()}</span></strong>
            <p>Encrypted copy saved {age(app.now-app.backup.published).toLowerCase()}. <a href={backupUrl+'/releases/tag/'+app.backup.tag} target="_blank" rel="noreferrer">Open it</a> or <a href={backupUrl+'#restore-offline'} target="_blank" rel="noreferrer">how to restore</a></p>
          {:else}<strong>Couldn’t check the backup</strong><button class="textlink" onclick={checkBackup}>Try again</button>{/if}
        </div>
      {/if}
      <div>
        {#if !app.revision}<p role="status">Checking for errors…</p>
        {:else if failing}<strong><span class="warn">Errors in the last 24 hours: {errorSummary(errors)}</span></strong>
        {:else if errorSummary(errors) === '0'}<strong>No errors in the last 24 hours</strong>
        {:else}<strong>Errors: {errorSummary(errors).toLowerCase()}</strong>{/if}
        <p><a href="#lambda" onclick={() => { app.errorsOnly = failing; app.lambdaState = ''; }}>Open System</a></p>
      </div>
    </div>
  </section>
</div>
