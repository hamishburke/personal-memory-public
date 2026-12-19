<script lang="ts">
  import { onMount } from 'svelte';
  import { facts, action, request } from '../lib/api';
  import { applyBatch, type Plan, type Result } from '../lib/batch';
  import type { Fact } from '../lib/types';
  import { localStamp } from '../lib/operations';

  let { id }: { id:string } = $props();
  let plan = $state<Plan>();
  let rows = $state<Fact[]>([]);
  let result = $state<Result>();
  let error = $state('');
  let busy = $state(false);
  let closed = $state(false);
  let processed = $state(0);
  const requester = $derived(plan?.requester === 'claude-web' ? 'Claude' : 'ChatGPT');
  const source = $derived(requester === 'Claude' ? 'ChatGPT' : 'Claude');
  const chosen = $derived(plan ? plan.type==='share' ? plan.shared : [...plan.approve,...plan.reject] : []);
  const review = (op?:string) => request<Plan>('review?id='+id,op ? {op} : undefined);
  async function load(){
    try {
      const data = await review();
      if(!data.granted) rows = await facts();
      plan=data;
    } catch(e) { error=e instanceof Error ? e.message : 'Could not load review.'; }
  }
  onMount(()=>{void load()});
  async function decide(){
    if(!plan || busy || result || closed || error) return;
    busy=true;
    try {
      if(plan.type==='share'){
        if(plan.granted){await review('revoke');closed=true;}
        else plan=await review('share');
      } else {
        result = await applyBatch(plan,rows,facts,()=>review('confirm'),
          (key,op)=>action(key,op,'Owner batch review · '+requester),n=>processed=n);
      }
    } catch(e) {
      error=(e instanceof Error ? e.message : 'Request interrupted.')+' Check the current state before trying again.';
    } finally {busy=false}
  }
</script>
<svelte:head><title>Owner review · Personal Memory</title></svelte:head>
<section class="review">
  <header><a href="/#facts">Personal Memory / Facts</a><span class="muted">Owner review</span></header>
  {#if error}
    <h1>Review unavailable</h1><p class="bad" role="alert">{error}</p>
  {:else if closed}
    <h1>Sharing stopped</h1><p>Previously read information may still be in the chat.</p>
  {:else if result}
    <h1>{result.verified.length} of {chosen.length} decisions verified</h1>
    {#if result.unconfirmed.length}
      <p class="warn">Check these records in Facts before making another decision. Nothing was retried.</p>
      {#each result.unconfirmed as key}<p class="mono">{key}</p>{/each}
    {:else}<p>Checked every record against the saved state.</p>{/if}
    <a href="/#facts">Return to pending proposals →</a>
  {:else if !plan}
    <p role="status">Loading review…</p>
  {:else}
    {#if plan.type==='share'}
      <h1>{plan.granted ? `${requester} can review this selection` : `Let ${requester} read ${source}’s pending imports?`}</h1>
      <p>{chosen.length} selected records · Access ends {localStamp(plan.exp*1000)}.</p>
      <p>This shares unapproved statements and metadata, possibly sensitive, with this {requester} connection. It does not share raw evidence, include later imports or approve anything.</p>
      {#if plan.granted}<p class="ok" role="status">Return to {requester} and ask it to continue the review. Keep this link to stop sharing early.</p>{/if}
    {:else}
      <h1>{requester} suggests {chosen.length} decisions</h1>
      <p>Approve {plan.approve.length} · Reject {plan.reject.length} · Expires {localStamp(plan.exp*1000)}</p>
      <p>Only the records below will change. Rejected proposals remain in history. Approval is not permission to act. For a different selection, ask {requester} for a new link.</p>
    {/if}
    {#if !plan.granted}
      {#each chosen as key (key)}
        {@const f=rows.find(row=>row.id===key)}
        {@const reject=plan.reject.includes(key)}
        <article>
          <div class="meta"><strong class:warn={reject}>{plan.type==='share'?'Share':reject?'Reject':'Approve'}</strong>
            <span>{f?.category} · {f?.assertedBy}</span></div>
          {#if f?.status==='proposed'}
            <p>{f.statement}</p>
            <div class="muted">{f.kind ?? 'Unclassified'} · {f.sensitivity ?? 'Sensitivity unknown'} · Basis: {f.provenance?.basis ?? 'unknown'}</div>
            {#if f.validFrom || f.expiresAt}<div>From {f.validFrom ?? 'unknown'} · Expires {f.expiresAt ?? 'unknown'}</div>{/if}
            {#if f.conflicts?.length || f.disputes?.length || f.dependsOn?.length}<p class="warn">Check linked records. Disputed claims can remove both accounts from current recall.</p>{/if}
            {#if f.provenance?.evidence}<details><summary>Evidence</summary><p>{f.provenance.evidence}</p></details>{/if}
          {:else}<p class="warn">No longer pending.</p>{/if}
          <small class="mono muted">{key}</small>
        </article>
      {/each}
    {/if}
    <footer>
      {#if plan.type==='share'}
        <button disabled={busy} onclick={decide}>{plan.granted?'Stop sharing':`Allow ${requester} to review`}</button>
      {:else}
        <button disabled={busy || chosen.some(key=>!rows.some(r=>r.id===key && r.status==='proposed'))} onclick={decide}>
          {busy ? `Applying ${processed} of ${chosen.length} · keep open` : `Confirm ${plan.approve.length} approvals and ${plan.reject.length} rejections`}
        </button>
      {/if}
      <a href="/#facts">{plan.granted?'Done':'Leave unchanged'}</a>
    </footer>
  {/if}
</section>
<style>
  .review{max-width:680px;margin:auto;padding:24px 18px 64px;overflow-wrap:anywhere}
  header,.meta,footer{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
  header{margin-bottom:32px}h1{font-size:24px}article{border-top:1px solid var(--line-strong);padding:18px 0}
  article p{font-size:16px;white-space:pre-wrap}strong,a{color:var(--accent)}small{display:block;margin-top:8px}
  summary{cursor:pointer}footer{margin-top:20px}button{white-space:normal;height:auto;padding:12px 16px}
</style>
