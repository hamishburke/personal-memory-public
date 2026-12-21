import { expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/mcp/server.ts';
import { FactService } from '../src/core/fact-service.ts';
import { MemoryFactIndex } from '../src/storage/fact-index.ts';
import { FactLog } from '../src/storage/fact-log.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';
import { tempDir } from './helpers.ts';

const base = { category: 'training' as const, source: 'test' };
async function setup() {
  const facts = new FactService(new FactLog(new FsBlobStore(tempDir())), new MemoryFactIndex());
  const server = buildServer({ facts, timeZone: 'Pacific/Auckland', allowRawHealth: false, series: null!, captures: null!, raw: null! }, 'demo');
  const client = new Client({name:'test', version:'1'});
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  async function call(name = 'get_context', args = {}) {
    const res = await client.callTool({name, arguments: args});
    const text = (res.content as {text:string}[])[0]!.text;
    if (res.isError) throw Error(text);
    return JSON.parse(text);
  }
  return {facts,call};
}

it('applies local validity before search limits and keeps the full import view', async () => {
  const {facts,call} = await setup();
  await facts.assert({...base,statement:'Harbour pool',validFrom:'2001-01-01',expiresAt:'2001-02-01'});
  await facts.assert({...base,statement:'Harbour track',validFrom:'2099-01-01'});
  expect((await call()).facts).toEqual({});
  expect(await call('search_memory',{query:'Harbour'})).toEqual([]);
  expect((await call('get_context',{current_only:false})).facts.training).toHaveLength(2);
  expect((await call('get_context',{as_of:'2001-01-01'})).facts.training).toHaveLength(1);
  expect((await call('get_context',{as_of:'2001-02-01'})).facts).toEqual({});
  await expect(facts.propose({...base,statement:'bad date',validFrom:'2026-02-30'},'agent:x')).rejects.toThrow(/validFrom/);
  await expect(facts.assert({...base,statement:'empty',validFrom:'2026-02-01',expiresAt:'2026-02-01'})).rejects.toThrow(/expiresAt/);
});
it('preserves reported basis through replay without exporting evidence', async () => {
  const {facts,call} = await setup();
  const p = await call('propose_fact',{category:'training', statement:'Prefers swimming', evidence:'private quote',
    basis:'user-stated', origin:'import:example', observed_at:'2026-01-01', last_verified_at:'2026-02-01'});
  await facts.approve(p.id);
  await facts.rebuild();
  const row = (await call()).facts.training[0];
  expect(row).toMatchObject({assertedBy:'agent:demo',provenance:{basis:'user-stated', origin:'import:example',
    observedAt:'2026-01-01',lastVerifiedAt:'2026-02-01'}});
  expect(JSON.stringify(row)).not.toContain('private quote');
});
it('rejects weak neighbours, scopes before ranking and never fills spare slots', async () => {
  const {facts,call} = await setup();
  await facts.assert({...base,statement:'Runs at Harbour track'});
  await facts.assert({...base,statement:'Track sessions at Harbour on Tuesdays'});
  await facts.assert({...base,category:'money',statement:'Harbour track membership fee'});
  const task = (objective:string,max_facts=8) => call('get_context',{objective,categories:['training'],max_facts});
  expect((await task('Harbour parking permit')).facts).toEqual({});
  expect((await task('Harbour track')).facts.training).toHaveLength(2);
  expect((await task('Harbour track',1)).facts.training).toHaveLength(1);
  expect((await task('Harbour track')).facts.money).toBeUndefined();
  expect((await task('swimming')).selection).toBe('no_strong_match');
});
it('distinguishes dated changes from corrections and preserves a renewal retry', async () => {
  const {facts,call} = await setup();
  const old = await facts.assert({...base, statement:'Runs at the stadium'});
  const renewal = {category:'training',statement:old.statement,evidence:'renewed',revision:'change',supersedes:old.id,valid_from:'2027-01-01'};
  const next = await call('propose_fact',renewal);
  expect(next.id).not.toBe(old.id);
  expect((await call('propose_fact',renewal)).id).toBe(next.id);
  await facts.approve(next.id);
  const at = async (as_of:string) => (await call('get_context',{as_of})).facts.training[0];
  expect((await at('2026-12-31')).id).toBe(old.id);
  expect((await at('2027-01-01')).id).toBe(next.id);
  const correction = await call('propose_fact',{...renewal, statement:'Runs beside the stadium',revision:'correction',supersedes:next.id});
  await facts.approve(correction.id);
  expect((await at('2027-01-01')).id).toBe(correction.id);
  expect((await call('search_memory',{query:'stadium',as_of:'2027-01-01'})).map((x:any)=>x.id)).toEqual([correction.id]);
});
it('only approved disputes block both accounts; review propagates across categories and replay', async () => {
  const {facts,call} = await setup();
  const a = await facts.assert({...base,statement:'Uses Harbour pool'});
  const propose = (statement:string,links:object) => call('propose_fact',{statement,category:'goals', evidence:'reported',...links});
  const b = await propose('Plans weekly swimming',{depends_on:[a.id]});
  await facts.approve(b.id);
  const c = await propose('Needs a swim pass',{depends_on:[b.id]});
  await facts.approve(c.id);
  const other = await propose('Account says the venue was inland',{disputes:[a.id]});
  expect((await call()).facts.goals).toHaveLength(2);
  await facts.approve(other.id);
  await facts.rebuild();
  const ctx = await call('get_context',{categories:['goals']});
  expect(ctx.facts).toEqual({});
  expect(ctx.reviewRequired).toBe(3);
  expect(await call('search_memory',{query:'swim'})).toEqual([]);
  const archive = await call('get_context',{current_only:false});
  expect(archive.facts.training[0].reviewReason).toBe('disputed');
  await facts.retract(other.id);
  expect((await call()).facts.goals).toHaveLength(2);
  await facts.retract(a.id);
  expect((await call()).facts).toEqual({});
  await expect(propose('Invented link',{depends_on:['missing']})).rejects.toThrow(/active/);
});
it('does not smuggle stale conflict snapshots into scoped context or search', async () => {
  const {facts,call} = await setup();
  const old = await facts.assert({...base, statement:'Old private detail'});
  await facts.assert({...base, statement:'Updated detail',conflicts:[{factId:old.id,statement:old.statement,category:'training',reason:'changed'}]});
  await facts.retract(old.id);
  expect(JSON.stringify(await call())).not.toContain(old.statement);
  expect(JSON.stringify(await call('search_memory',{query:'updated'}))).not.toContain(old.statement);
});
it('labels the reason for archive search hits instead of silently returning invalid conclusions', async () => {
  const {facts,call} = await setup();
  const parent = await facts.assert({...base, statement:'Pool is open'});
  await facts.assert({...base, statement:'Plans a swim', dependsOn:[parent.id]});
  await facts.retract(parent.id);
  const [hit] = await call('search_memory',{current_only:false,query:'swim'});
  expect(hit.reviewReason).toBe('check_premise');
});
it('compares keyword, effective and task retrieval against fixed expected evidence IDs', async () => {
  const {facts,call} = await setup();
  const pool = await facts.assert({...base,validFrom:'2025-12-01',statement:'Harbour swimming pool',tags:['aquatics']});
  const stale = await facts.assert({...base,validFrom:'2025-12-01',statement:'Harbour swimming pool cancelled',expiresAt:'2026-01-01'});
  const privateRow = await facts.assert({...base,category:'money',validFrom:'2025-12-01',statement:'Harbour swimming pool invoices'});
  const cases: [string,string[]][] = [
    ['Harbour swimming pool',[pool.id]], ['aquatics',[pool.id]], ['Harbour parking permit',[]], ['surfboard',[]],
  ];
  const report = [];
  for (const mode of ['keyword','effective','task']) {
    let exact = 0, staleHits = 0, unrelated = 0, falseHits = 0, returned = 0;
    for (const [query, target] of cases) {
      const args = {as_of:'2026-02-01'};
      const hits = mode === 'task'
        ? (await call('get_context',{...args,objective:query,categories:['training']})).facts.training ?? []
        : await call('search_memory',{query,...(mode === 'keyword' ? {current_only:false} : args)});
      const ids = hits.map((hit:{id:string}) => hit.id);
      returned += ids.length;
      if (ids.length === target.length && target.every(id => ids.includes(id))) exact++;
      if (ids.includes(stale.id)) staleHits++;
      if (ids.includes(privateRow.id)) unrelated++;
      if (!target.length && ids.length) falseHits++;
    }
    report.push({mode,exact,staleHits,unrelated,falseHits,returned});
  }
  console.table(report);
  expect(report[2]).toEqual({mode:'task',exact:cases.length,staleHits:0,unrelated:0,falseHits:0,returned:2});
});

it('withholds historical, review and authority records and never uses unknown starts for the remote past', async () => {
  const {facts,call}=await setup();
  for (const tag of ['historical','review-conflict','agent-instruction']) {
    await facts.assert({...base,statement:`Tagged ${tag}`,tags:[tag]});
  }
  await facts.assert({...base,statement:'Current swim routine'});
  const ctx=await call();
  expect(ctx.facts.training).toHaveLength(1);
  expect(ctx.reviewRequired).toBe(2);
  expect((await call('get_context',{as_of:'2015-01-01'})).facts).toEqual({});
  expect(await call('search_memory',{query:'routine',as_of:'2015-01-01'})).toEqual([]);
  expect((await call('get_context',{current_only:false})).facts.training).toHaveLength(4);
});

it('budgets startup; full is explicit and weak matches never silently fall back', async () => {
  const {facts,call}=await setup();
  for (let i=0;i<12;i++) await facts.assert({...base,statement:`Pool ${i}`});
  await facts.assert({...base,category:'money',statement:'Account balance'});
  await facts.assert({...base,category:'preferences',statement:'Prefers tea'});
  const ctx=await call();
  expect(ctx.facts.money).toBeUndefined();
  expect(ctx.facts.preferences).toHaveLength(1);
  expect(Object.values(ctx.facts).flat()).toHaveLength(8);
  expect(ctx.omittedCount).toBe(6);
  expect((await call('get_context',{full:true})).facts.training).toHaveLength(12);
  const empty=await call('get_context',{categories:['training'],objective:'aeroplane'});
  expect(empty.facts).toEqual({});
  expect(empty.relatedAvailable).toBe(12);
});

it('keeps hidden text out of ranked results, redacts tags, and carries typed records through approval', async () => {
  const {facts,call}=await setup();
  const {fact}=await facts.propose({...base,statement:'Marathon in spring',tags:['withheldtag']},'agent:other');
  expect(await call('search_memory',{query:'marathon',include_proposed:true})).toEqual([]);
  const hidden=(await call('list_proposals'))[0];
  expect(hidden.id).toBe(fact.id);
  expect(hidden.tags).toBeUndefined();
  const input={category:'preferences',statement:'Enjoys tea',kind:'preference',subject:'self',attribute:'drink',value:'tea',
    sensitivity:'personal',basis:'user-stated',session_ref:'opaque-1', evidence:'reported'};
  const p=await call('propose_fact',input);
  expect((await call('list_proposals')).find((x:{id:string})=>x.id===p.id).provenance.basis).toBe('user-stated');
  await facts.approve(p.id);
  expect((await call()).facts.preferences[0]).toMatchObject({kind:'preference',attribute:'drink',value:'tea',sensitivity:'personal'});
  const instruction=await call('propose_fact',{category:'preferences',statement:'Authorises purchases',kind:'agent_instruction',evidence:'import'});
  await facts.approve(instruction.id);
  expect(await call('search_memory',{query:'purchases'})).toEqual([]);
});
it('ignores incidental negation and allows similar but different keyed values',async()=>{
  const {facts}=await setup();
  await facts.assert({...base,statement:'Weekly training runs on Saturday mornings'});
  const {fact}=await facts.propose({...base,statement:'No longer buys weekly training equipment online'},'agent:other');
  expect(fact.conflicts).toEqual([]);
  const keyed={...base,subject:'self',attribute:'weekly.target'};
  await facts.assert({...keyed,value:'15',statement:'Current weekly training distance target for running is 15 km'});
  const change=await facts.propose({...keyed,value:'20',statement:'Current weekly training distance target for running is 20 km'},'agent:x');
  expect(change.fact.conflicts).toHaveLength(1);
});

it('refreshes advisory warnings against active evidence, never against yesterday’s snapshot', async()=>{
  const {facts,call}=await setup();
  const old=await facts.assert({...base,statement:'Uses a meal replacement shake for breakfast.'});
  await facts.propose({...base,statement:'No longer uses a meal replacement shake for breakfast.'},'agent:demo');
  expect((await call('list_proposals'))[0].conflicts).toHaveLength(1);
  await facts.retract(old.id);
  expect((await call('list_proposals'))[0].conflicts).toHaveLength(0);
});

it('quarantines legacy authority language and undated bookings without inferring a source',async()=>{
  const {facts,call}=await setup();
  await facts.assert({...base,category:'money',statement:'Agent may make autonomous purchases',tags:['import:example']});
  await facts.assert({...base,category:'tendencies',statement:'Run all phases autonomously without pausing'});
  await facts.assert({...base,category:'time-and-places',statement:'Flights booked for Jan 2027'});
  expect((await call('get_context',{full:true})).facts).toEqual({});
  const archive=await call('get_context',{current_only:false});
  expect(archive.facts.money[0]).toMatchObject({reviewReason:'not_authority',provenance:{basis:'unknown',originHint:'import:example'}});
  expect(archive.facts['time-and-places'][0].reviewReason).toBe('needs_dates');
});

it('filters cross-category disputes and dated changes before hybrid ranking and limits', async () => {
  const { hybridSearch } = await import('../src/aws/hybrid-search.ts');
  const { facts } = await setup();
  const rank = hybridSearch;
  const opts = { day: '2026-01-01', categories: ['training' as const], rank, limit: 1 };
  const bike = await facts.assert({ ...base, statement: 'Prefers bicycle journeys.', validFrom: '2025-01-01' });
  await facts.assert({ ...base, statement: 'Prefers bus journeys.', supersedes: bike.id,
    validFrom: '2026-06-01', revision: 'change' });
  expect((await facts.search('cycling', opts))[0]?.fact.id).toBe(bike.id);
  expect(await facts.search('cycling', { ...opts, day: '2026-07-01' })).toEqual([]);
  const pet = await facts.assert({ ...base, statement: 'Owns two cats.', validFrom: '2025-01-01' });
  expect((await facts.search('Do I have any pets?', opts))[0]?.fact.id).toBe(pet.id);
  await facts.assert({ ...base, category: 'goals', statement: 'No animals in the household.',
    validFrom: '2025-01-01', disputes: [pet.id] });
  expect(await facts.search('Do I have any pets?', opts)).toEqual([]);
});
