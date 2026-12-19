import {expect,it,vi} from 'vitest';
import {applyBatch, type Plan} from '../dashboard/src/lib/batch.ts';
const plan:Plan={type:'batch',approve:['a','b'],reject:['c'],shared:[],requester:'claude-web',exp:4102444800,granted:false};
const rows=['a','b','c'].map(id=>({id,status:'proposed',statement:id,assertedBy:'agent:claude-web'}));
it('refuses stale rows or a changed manifest before the first decision',async()=>{
  const action=vi.fn();const release=vi.fn(async()=>plan);
  await expect(applyBatch(plan,rows,async()=>rows.slice(1),release,action)).rejects.toThrow(/changed/);
  expect(release).not.toHaveBeenCalled();
  await expect(applyBatch(plan,rows,async()=>rows,async()=>({...plan,reject:[]}),action)).rejects.toThrow(/changed/);
  expect(action).not.toHaveBeenCalled();
});
it('stops on partial failure and checks persisted decision states after an ambiguous response',async()=>{
  const state=structuredClone(rows);
  const read=async()=>structuredClone(state);
  const action=vi.fn(async(id:string)=>{if(id==='a')state[0]!.status='active';else throw Error('offline')});
  const outcome=await applyBatch(plan,rows,read,async()=>plan,action);
  expect(action.mock.calls.map(c=>c[0])).toEqual(['a','b']);
  expect(outcome).toEqual({verified:['a'],unconfirmed:['b','c']});
});
it('applies the exact list once and verifies each decision',async()=>{
  const state=structuredClone(rows);
  const read=async()=>structuredClone(state);
  const action=async(id:string,op:string)=>{state.find(f=>f.id===id)!.status=op==='approve'?'active':'rejected'};
  expect(await applyBatch(plan,rows,read,async()=>plan,action)).toEqual({verified:['a','b','c'],unconfirmed:[]});
});
