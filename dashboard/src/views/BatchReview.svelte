<script lang="ts">
  import { onMount } from 'svelte';
  import { facts, action, request } from '../lib/api';
  import { applyBatch, type Plan, type Result } from '../lib/batch';
  import type { Fact } from '../lib/types';
  import { localStamp } from '../lib/operations';
  import { basisWord, category, from } from '../../../src/core/words';

  import Bones from '../components/Bones.svelte';
  import Dot from '../components/Dot.svelte';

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
<header class="slab"><div class="inner">
  <div class="top"><a class="brand" href="/#facts"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="4" width="28" height="14" rx="5" fill="#fff"/><circle cx="6.5" cy="25" r="3.6" fill="#fff"/><circle cx="16" cy="25" r="3.6" fill="#fff"/><circle cx="25.5" cy="25" r="3.6" fill="#ffdcd4"/></svg>Personal Memory</a></div>
  <div class="lead">
    {#if error}<h1>Review unavailable</h1>
    {:else if closed}<h1>Sharing stopped</h1>
    {:else if result}<h1>{result.verified.length} of {chosen.length} decisions verified</h1>
    {:else if !plan}<h1 role="status"><span class="sr">Loading review</span><span class="bone" aria-hidden="true">ChatGPT suggests 5 decisions</span></h1>
    {:else if plan.type==='share'}<h1>{plan.granted ? `${requester} can review this selection` : `Let ${requester} read what ${source} suggested?`}</h1>
    {:else}<h1>{requester} suggests {chosen.length} decisions</h1>{/if}
  </div>
  {#if !plan && !error}<Bones kind="waiting" rows={3} />{/if}
  {#if plan && !plan.granted && !error && !closed && !result}
    <ul class="waiting">
      {#each chosen as key (key)}
        {@const f=rows.find(row=>row.id===key)}
        {@const reject=plan.reject.includes(key)}
        <li class="on-pink">
          {#if f && f.assertedBy !== 'user'}<Dot name={from(f.assertedBy)} />{/if}
          <div class="item">
            <strong>{plan.type==='share'?'Share':reject?'Reject':'Approve'}</strong>
            {#if f?.status==='proposed'}
              <p class="statement">{f.statement}</p>
              <p class="muted">{from(f.assertedBy)} · {category(f.category)} · {category(f.kind ?? 'unclassified')} · {f.sensitivity ? category(f.sensitivity) : 'Sensitivity unknown'} · Basis: {basisWord(f.provenance?.basis).toLowerCase()}</p>
              {#if f.validFrom || f.expiresAt}<p>From {f.validFrom ?? 'unknown'} · Expires {f.expiresAt ?? 'unknown'}</p>{/if}
              {#if f.conflicts?.length || f.disputes?.length || f.dependsOn?.length}<p><strong>Check linked records.</strong> Disputed claims can stop apps seeing both accounts.</p>{/if}
              {#if f.provenance?.evidence}<details><summary>Evidence</summary><p>{f.provenance.evidence}</p></details>{/if}
            {:else}<p><strong>No longer waiting.</strong></p>{/if}
            <small class="mono muted">{key}</small>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div></header>
<main class="wrap review">
  {#if error}<p class="bad" role="alert">{error}</p>
  {:else if closed}<p>Previously read information may still be in the chat.</p>
  {:else if result}
    {#if result.unconfirmed.length}
      <p class="warn">Check these records in Facts before making another decision. Nothing was retried.</p>
      {#each result.unconfirmed as key}<p class="mono">{key}</p>{/each}
    {:else}<p>Checked every record against the saved state.</p>{/if}
    <a href="/#facts">Back to Facts</a>
  {:else if plan}
    {#if plan.type==='share'}
      <p>{chosen.length} selected records · Access ends {localStamp(plan.exp*1000)}.</p>
      <p>This shares unapproved statements and metadata, possibly sensitive, with this {requester} connection. It does not share raw evidence, include later imports or approve anything.</p>
      {#if plan.granted}<p class="ok" role="status">Return to {requester} and ask it to continue the review. Keep this link to stop sharing early.</p>{/if}
    {:else}
      <p>Approve {plan.approve.length} · Reject {plan.reject.length} · Expires {localStamp(plan.exp*1000)}</p>
      <p>Only the records above will change. Rejected suggestions stay in the history. Approval is not permission to act. For a different selection, ask {requester} for a new link.</p>
    {/if}
    <div class="controls">
      {#if plan.type==='share'}
        <button class="primary" disabled={busy} onclick={decide}>{plan.granted?'Stop sharing':`Allow ${requester} to review`}</button>
      {:else}
        <button class="primary" disabled={busy || chosen.some(key=>!rows.some(r=>r.id===key && r.status==='proposed'))} onclick={decide}>
          {busy ? `Applying ${processed} of ${chosen.length} · keep open` : `Confirm ${plan.approve.length} approvals and ${plan.reject.length} rejections`}
        </button>
      {/if}
      <a class="leave" href="/#facts">{plan.granted?'Done':'Leave unchanged'}</a>
    </div>
  {/if}
</main>
<style>
  .review p{max-width:42em}
  .item{flex:1;min-width:0;overflow-wrap:anywhere}
  .item p{margin:4px 0;white-space:pre-wrap}
  .item small{display:block;margin-top:8px}
  summary{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;text-decoration:underline}
  .leave{display:inline-flex;align-items:center;min-height:44px;padding:0 12px}
</style>
