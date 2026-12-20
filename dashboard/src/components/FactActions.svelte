<script lang="ts">
  import { action } from '../lib/api';
  import { app, refresh } from '../lib/store.svelte';
  import type { Action, Fact } from '../lib/types';
  let { fact }: { fact: Fact } = $props();
  let pending = $state<Action | null>(null);
  let problem = $state('');
  let reason = $state('');
  async function submit(act: Action) {
    if (app.saving || app.busy || app.factsError || problem) return;
    if (Date.now() - app.lastRead > 900000) { app.now = Date.now(); pending = null; return; }
    app.saving = true;
    app.notice = '';
    try {
      await action(fact.id, act, reason.trim() || undefined);
      app.notice = `Fact ${{ approve: 'approved', reject: 'rejected', retract: 'removed' }[act]}.`;
      if (app.expanded === fact.id) app.expanded = '';
      await refresh();
      // The row has gone, so keep keyboard users at the top of what's left.
      document.getElementById('page-heading')?.focus({ preventScroll: true });
    } catch { problem = 'Change not confirmed. Refresh and check the fact before trying again.'; }
    finally { app.saving = false; }
  }
</script>
{#if fact.status === 'active' || fact.status === 'proposed'}
  <fieldset class="controls" disabled={app.saving || app.busy}>
    {#if problem}
      <p class="bad" role="alert">{problem}</p>
      <button onclick={async () => { await refresh(); problem = ''; pending = null; reason = '';  }}>Refresh fact</button>
    {:else if app.now - app.lastRead > 900000}
      <button onclick={async () => { pending = null; await refresh(); }}>Refresh before changing this fact</button>
    {:else if pending}
      <span>{pending === 'reject' ? 'Reject it? It stays in the history.' : 'Remove it? Apps stop seeing it, and its history stays.'}</span>
      <input bind:value={reason} aria-label="Reason, optional" placeholder="Reason, optional" />
      <button onclick={() => { pending = null; reason = ''; }}>Cancel</button>
      <button class="danger" onclick={() => pending && submit(pending)}>{pending === 'reject' ? 'Reject' : 'Remove'}</button>
    {:else if fact.status === 'proposed'}
      <button onclick={() => pending = 'reject'}>Reject</button>
      <button class="primary" onclick={() => submit('approve')}>Approve</button>
    {:else}
      <button onclick={() => pending = 'retract'}>Remove</button>
    {/if}
  </fieldset>
{/if}
