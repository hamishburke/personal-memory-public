import {it,expect} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {buildServer} from '../src/mcp/server.ts';
import {FactService} from '../src/core/fact-service.ts';
import {FactLog} from '../src/storage/fact-log.ts';
import {MemoryFactIndex} from '../src/storage/fact-index.ts';
import {FsBlobStore} from '../src/storage/fs-blob.ts';
import {tempDir} from './helpers.ts';
import {gateway, type RecordData, type Store} from '../src/web/access.ts';

async function fixture(){
  const facts=new FactService(new FactLog(new FsBlobStore(tempDir())),new MemoryFactIndex());
  const rows=new Map<string,RecordData>();
  const db:Store={
    async put(k,v){if(rows.has(k))throw Error('duplicate');rows.set(k,v)},
    async read(k,take){const v=rows.get(k); if(take)rows.delete(k);return v},
    async remove(k){rows.delete(k)},
  };
  const base='https://example.test';
  const propose=async(statement:string,source:string)=>(await facts.propose({statement,category:'preferences',source:'test',evidence:'private raw evidence'},`agent:${source}`)).fact.id;
  const own=await propose('Prefers tea','claude-web');
  const other=await propose('Enjoys the piano','chatgpt-web');
  await propose('Legacy local draft','desktop');
  async function connect(binding='one',label='claude-web'){
    const server=buildServer({facts,series:null!,captures:null!,raw:null!,allowRawHealth:false,timeZone:'Pacific/Auckland',
      review:binding ? {db,base,binding} : undefined},label);
    const client=new Client({name:'test',version:'1'});
    const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
    async function call(name:string,args={}){
      const r=await client.callTool({name,arguments:args});
      const text=(r.content as {text:string}[])[0]!.text;
      if(r.isError)throw Error(text);
      return JSON.parse(text);
    }
    return {call,client};
  }
  return {db,base,rows,facts,own,other,propose,connect,...await connect()};
}

it('limits ordinary review to own records and only stages owner decisions',async()=>{
  const {call,own,other,facts,connect,client}=await fixture();
  const tools=(await client.listTools()).tools.map(t=>t.name);
  expect(tools).toContain('review_backlog');
  expect(tools).not.toContain('approve_fact');
  expect((await (await connect('')).client.listTools()).tools).toHaveLength(9);
  const page=await call('review_backlog');
  expect(page.items.map((i:{id:string})=>i.id)).toEqual([own]);
  await expect(call('prepare_review_batch',{approve:[other]})).rejects.toThrow();
  await expect(call('prepare_review_batch',{approve:[own],reject:[own]})).rejects.toThrow();
  const batch=await call('prepare_review_batch',{approve:[own]});
  expect(batch.review_url).toMatch(/^https:\/\/example.test\/\?review=/);
  expect((await facts.get(own))?.status).toBe('proposed');
});
async function ownerSession(ctx:Awaited<ReturnType<typeof fixture>>, key:string){
  const {db,base}=ctx;
  const app=gateway({base,db,googleId:'123-example.apps.googleusercontent.com',verify:async()=>true,owner:async()=>new Response('dashboard'),mcp:async()=>new Response('mcp')});
  const cookie=(r:Response)=>r.headers.get('set-cookie')!.split(';')[0]!;
  const page=await app(new Request(base+'/?review='+key));
  const session=await app(new Request(base+'/login',{method:'POST',headers:{cookie:cookie(page),origin:base},body:new URLSearchParams({credential:'test'})}));
  expect(session.headers.get('location')).toBe('/?review='+key);
  return (id:string,op?:string,origin=base,auth=true)=>app(new Request(base+'/api/review?id='+id,{
    method:op?'POST':'GET',headers:{cookie:auth?cookie(session):'',origin,'content-type':'application/json'},body:op?JSON.stringify({op}):undefined,
  }));
}

it('requires owner sign-in, scopes sharing to one connection and snapshot, and supports revocation',async()=>{
  const ctx=await fixture();const {call,other,connect,propose}=ctx;
  const {review_id:key}=await call('review_backlog',{scope:'both'});
  const view=()=>call('review_backlog',{review_id:key});
  await expect(view()).rejects.toThrow();
  const owner=await ownerSession(ctx,key);
  expect((await owner(key,'share',ctx.base,false)).status).toBe(401);
  expect((await owner(key,'share','https://other.invalid')).status).toBe(403);
  expect((await owner(key,'confirm')).ok).toBe(false);
  expect((await owner(key,'share')).ok).toBe(true);
  await propose('Bakes on Fridays','chatgpt-web');
  const page=await view();expect(page.total).toBe(2);
  expect(JSON.stringify(page)).not.toContain('private raw evidence');
  const foreign=await connect('two');
  await expect(foreign.call('review_backlog',{review_id:key})).rejects.toThrow();
  expect((await call('list_proposals')).find((r:{id:string})=>r.id===other).statement).toBeNull();
  const batch=await call('prepare_review_batch',{approve:[other],review_id:key});
  expect((await owner(batch.review_id)).ok).toBe(true);
  expect((await owner(key,'revoke')).ok).toBe(true);
  await expect(view()).rejects.toThrow();
  expect((await owner(batch.review_id,'confirm')).ok).toBe(false);
  expect((await owner(key,'share')).ok).toBe(false);
});

it('ensures an owner-only one-use batch cannot be changed by the browser or replayed',async()=>{
  const ctx=await fixture();const {call,own}=ctx;
  const {review_id:key}=await call('prepare_review_batch',{approve:[own]});
  const owner=await ownerSession(ctx,key);
  expect((await owner(key,undefined,ctx.base,false)).status).toBe(401);
  const preview=await (await owner(key)).json() as Record<string,unknown>;expect(preview.approve).toEqual([own]);
  expect(preview.binding).toBeUndefined();
  const res=await Promise.all([owner(key,'confirm'),owner(key,'confirm')]);
  expect(res.filter(r=>r.ok)).toHaveLength(1);
  expect(await res.find(r=>r.ok)!.json()).toMatchObject({approve:[own],reject:[]});
});
it('forwards a clean root to the private dashboard and refuses expired access',async()=>{
  const ctx=await fixture();const {db,base,call,rows}=ctx;
  const {review_id:key}=await call('review_backlog',{scope:'both'});
  const owner=await ownerSession(ctx,key);
  expect((await owner(key,'share')).ok).toBe(true);
  rows.get('review-grant:'+key)!.exp=1;
  await expect(call('review_backlog',{review_id:key})).rejects.toThrow();
  const app=gateway({base,db,googleId:'123-example.apps.googleusercontent.com',verify:async()=>true,
    owner:async req=>new Response(new URL(req.url).search || 'clean'),mcp:async()=>new Response('mcp')});
  const cookie=(r:Response)=>r.headers.get('set-cookie')!.split(';')[0]!;
  const page=await app(new Request(base+'/?review='+key));
  const session=await app(new Request(base+'/login',{method:'POST',headers:{cookie:cookie(page),origin:base},body:new URLSearchParams({credential:'test'})}));
  const response=await app(new Request(base+'/?review='+key,{headers:{cookie:cookie(session)}}));
  expect(await response.text()).toBe('clean');
});
it('offers a hosted triage prompt with exception handling, not automatic decisions',async()=>{
  const {client,call}=await fixture();
  const p=await client.getPrompt({name:'triage_backlog'});
  expect(JSON.stringify(p.messages)).toContain('exceptions');
  expect(client.getInstructions()).toContain('review_backlog');
  const {items}=await call('review_backlog');
  expect(items[0].checks).toContain('unknown_basis');
  expect(items[0].checks).not.toContain('sensitive');
});
it('keeps identity out of the default profile and prioritises preferences',async()=>{
  const {facts,call}=await fixture();
  for (const category of ['identity','goals','training','preferences','preferences','preferences'] as const){
    await facts.assert({category,statement:'Example '+category,source:'test'});
  }
  expect((await call('get_context')).facts.identity).toBeUndefined();
  expect((await call('get_context',{max_facts:3})).facts.preferences).toHaveLength(3);
  expect((await call('get_context',{categories:['identity']})).facts.identity).toHaveLength(1);
});
