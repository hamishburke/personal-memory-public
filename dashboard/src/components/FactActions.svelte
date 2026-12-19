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
      app.notice = `Fact ${{ approve: 'approved', reject: 'rejected', retract: 'retracted' }[act]}.`;
      if (app.expanded === fact.id) app.expanded = '';
      await refresh();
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
      <span>{pending === 'approve' ? 'Make this fact available to agents?' : pending === 'reject' ? 'Reject this proposal? It will stay in the history.' : 'Remove this fact from active memory? Its history will remain.'}</span>
      {#if pending !== 'approve'}<input bind:value={reason} aria-label="Optional reason" placeholder="Optional reason" />{/if}
      <button onclick={() => { pending = null; reason = ''; }}>Cancel</button>
      <button class={pending === 'approve' ? 'primary' : 'danger'} onclick={() => pending && submit(pending)}>Confirm {pending}</button>
    {:else if fact.status === 'proposed'}
      <button class="primary" onclick={() => pending = 'approve'}>Approve</button>
      <button onclick={() => pending = 'reject'}>Reject</button>
    {:else}
      <button onclick={() => pending = 'retract'}>Retract</button>
    {/if}
  </fieldset>
{/if}