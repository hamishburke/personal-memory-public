export interface Plan {
  type:'share'|'batch'; requester:string; exp:number; granted:boolean;
  approve:string[]; reject:string[]; shared:string[];
}
type Row = {id:string; status:string; statement:string; assertedBy:string; supersedes?:string};
export interface Result { verified:string[]; unconfirmed:string[] }

/** Release is owner-only and one-use. Existing owner actions are not a transaction. */
export async function applyBatch(
  plan:Plan, preview:Row[], read:()=>Promise<Row[]>, release:()=>Promise<Plan>,
  act:(id:string,op:'approve'|'reject')=>Promise<unknown>, progress?:(done:number)=>void,
):Promise<Result> {
  const ids = [...plan.approve,...plan.reject];
  const stale = () => Error('Review changed or expired. Request a new link before deciding.');
  if(plan.type!=='batch' || !ids.length || ids.length>20 || new Set(ids).size!==ids.length || Date.now()>=plan.exp*1000) throw stale();
  const current=await read();
  for(const id of ids){
    const before=preview.find(f=>f.id===id), after=current.find(f=>f.id===id);
    if(!before || !after || after.status!=='proposed' || before.status!=='proposed' ||
       before.statement!==after.statement || before.assertedBy!==after.assertedBy ||
       (after.supersedes && plan.approve.includes(id))) throw stale();
  }
  const released=await release();
  if(released.type!=='batch' || released.requester!==plan.requester ||
     JSON.stringify([released.approve,released.reject])!==JSON.stringify([plan.approve,plan.reject])) throw stale();
  let done=0;
  for(const id of ids){
    try {
      await act(id,plan.approve.includes(id)?'approve':'reject');
      progress?.(++done);
    } catch {break;}
  }
  const verified:string[]=[];
  try {
    const final=await read();
    for(const id of ids){
      const expected=plan.approve.includes(id)?'active':'rejected';
      if(final.some(f=>f.id===id && f.status===expected)) verified.push(id);
    }
  } catch { /* Never retry an ambiguous write. */ }
  return {verified,unconfirmed:ids.filter(id=>!verified.includes(id))};
}
