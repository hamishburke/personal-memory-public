<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { ago, backupUrl, backupStatus, errorSummary } from '../lib/operations';
  import Icon from './Icon.svelte';
  // Only what's fine or couldn't be checked. Anything broken is in the list below the heading.
  let { errors }: { errors: (number | null)[] } = $props();
  const total = $derived(errorSummary(errors));
</script>
<ul class="vitals">
  {#if !errors.some(e => e)}
    <li><a href="#system" onclick={() => { app.errorsOnly = false; app.lambdaState = ''; }}>{#if total === '0'}<Icon name="check" />No errors in 24 hours{:else}Couldn’t check for errors{/if}</a></li>
  {/if}
  {#if !backupUrl}<!-- Backups are optional, so say nothing until there is a repository for them. -->
  {:else if app.checkingBackup && !app.backup}<li>Checking the backup…</li>
  {:else if app.backup && backupStatus(app.backup, app.now) === 'On schedule'}
    <li><a href={backupUrl + '/releases/tag/' + app.backup.tag} target="_blank" rel="noreferrer"><Icon name="check" />Backed up {ago(app.now - app.backup.published)}</a></li>
    <li><a href={backupUrl + '#restore-offline'} target="_blank" rel="noreferrer">How to restore</a></li>
  {:else if !app.backup}<li><a href={backupUrl + '/releases'} target="_blank" rel="noreferrer">See backups on GitHub</a></li>{/if}
</ul>
