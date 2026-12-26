<script lang="ts">
  import { untrack } from 'svelte';
  import { action } from '../lib/api';
  import { app, refresh } from '../lib/store.svelte';
  import type { Action, Fact } from '../lib/types';
  let { fact }: { fact: Fact } = $props();
  let pending = $state<Action | null>(null);
  let problem = $state('');
  let reason = $state('');
  let statement = $state('');
  let value = $state('');
  $effect(() => { if (pending || problem) { untrack(() => app.editing++); return () => { untrack(() => app.editing--); }; } });
  function startEdit() {
    statement = fact.statement;
    value = fact.value ?? '';
    pending = 'edit';
  }
  async function submit(act: Action) {
    if (app.saving || app.busy || app.factsError || problem) return;
    if (Date.now() - app.lastRead > 900000) { app.now = Date.now(); pending = null; return; }
    app.saving = true;
    app.notice = '';
    try {
      const edit = act === 'edit' ? { statement, value: fact.attribute ? value : undefined } : undefined;
      await action(fact.id, act, reason.trim() || undefined, edit);
      app.notice = `Fact ${{ edit: 'edited and approved', approve: 'approved', reject: 'rejected', retract: 'removed' }[act]}.`;
      if (app.expanded === fact.id) app.expanded = '';
      await refresh();
      // The row has gone, so keep keyboard users at the top of what's left.
      document.getElementById('page-heading')?.focus({ preventScroll: true });
    } catch { problem = 'Change not confirmed. Refresh and check the fact before trying again.'; }
    finally { app.saving = false; }
  }
</script>
{#if fact.status === 'active' || fact.status === 'proposed'}
  <fieldset class="controls" class:editing={pending === 'edit'} disabled={app.saving || app.busy}>
    {#if problem}
      <p class="bad" role="alert">{problem}</p>
      <button onclick={async () => { await refresh(); problem = ''; pending = null; reason = '';  }}>Refresh fact</button>
    {:else if app.now - app.lastRead > 900000}
      <button onclick={async () => { pending = null; await refresh(); }}>Refresh before changing this fact</button>
    {:else if pending === 'edit'}
      <label>Statement<textarea rows="4" maxlength="1000" required bind:value={statement}></textarea></label>
      {#if fact.attribute}
        <label>{fact.subject} / {fact.attribute}<textarea rows="2" maxlength="300" required bind:value></textarea></label>
      {/if}
      <button onclick={() => pending = null}>Cancel</button>
      <button class="primary" disabled={!statement.trim() || statement.length > 1000 || (!!fact.attribute && (!value.trim() || value.length > 300))}
        onclick={() => submit('edit')}>Save and approve</button>
    {:else if pending}
      <span>{pending === 'reject' ? 'Reject it? It stays in the history.' : 'Remove it? Apps stop seeing it, and its history stays.'}</span>
      <input bind:value={reason} aria-label="Reason, optional" placeholder="Reason, optional" />
      <button onclick={() => { pending = null; reason = ''; }}>Cancel</button>
      <button class="danger" onclick={() => pending && submit(pending)}>{pending === 'reject' ? 'Reject' : 'Remove'}</button>
    {:else if fact.status === 'proposed'}
      <button onclick={() => pending = 'reject'}>Reject</button>
      <button onclick={startEdit}>Edit</button>
      <button class="primary" onclick={() => submit('approve')}>Approve</button>
    {:else}
      <button onclick={() => pending = 'retract'}>Remove</button>
    {/if}
  </fieldset>
{/if}
