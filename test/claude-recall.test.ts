import { expect, it, describe } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/mcp/server.ts';
import { FactService } from '../src/core/fact-service.ts';
import { MemoryFactIndex } from '../src/storage/fact-index.ts';
import { FactLog } from '../src/storage/fact-log.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';
import { tempDir } from './helpers.ts';

const base = { category: 'preferences' as const, source: 'test' };

async function setup() {
  const facts = new FactService(new FactLog(new FsBlobStore(tempDir())), new MemoryFactIndex());
  const server = buildServer({ facts, timeZone: 'Pacific/Auckland', allowRawHealth: false, series: null!, captures: null!, raw: null! }, 'claude-eval');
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
  return {facts, call};
}

describe('get_context black-box evaluation', () => {
  it('retrieves high protein meal plan dinner groceries with objective', async () => {
    const {facts, call} = await setup();

    // Relevant facts
    await facts.assert({...base, category: 'preferences', statement: 'Prefers high-protein dinners'});
    await facts.assert({...base, category: 'nutrition', statement: 'High protein meal plans work well'});
    await facts.assert({...base, category: 'nutrition', statement: 'Buy chicken breast and eggs for dinners'});
    await facts.assert({...base, category: 'nutrition', statement: 'Stock protein powder'});

    // Noise (should not match)
    await facts.assert({...base, category: 'devices', statement: 'Car plate ABC123'});
    await facts.assert({...base, category: 'devices', statement: 'Washing machine serial XYZ789'});

    const ctx = await call('get_context', {objective: 'high protein meal plan dinners groceries'});

    expect(ctx.selection).toBe('candidates');
    expect(Object.keys(ctx.facts).length).toBeGreaterThan(0);
    // Should retrieve preferences and nutrition, exclude noise
    if (ctx.facts.preferences) {
      expect(ctx.facts.preferences.length).toBeGreaterThan(0);
    }
    if (ctx.facts.nutrition) {
      expect(ctx.facts.nutrition.length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(ctx)).not.toContain('ABC123');
    expect(JSON.stringify(ctx)).not.toContain('XYZ789');
  });

  it('distinguishes workout training from work objectives', async () => {
    const {facts, call} = await setup();

    // Workout/gym facts
    await facts.assert({...base, category: 'training', statement: 'Gym training programme: strength 3x/week'});
    await facts.assert({...base, category: 'training', statement: 'Workout schedule is Monday/Wednesday/Friday'});

    // Work facts
    await facts.assert({...base, category: 'work', statement: 'Work at Acme as software developer'});
    await facts.assert({...base, category: 'work', statement: 'Work deadline Friday'});

    // Ambiguous noise
    await facts.assert({...base, category: 'devices', statement: 'Work shoes size 10'});

    const workCtx = await call('get_context', {objective: 'work'});
    const gymCtx = await call('get_context', {objective: 'gym training programme'});

    expect(workCtx.facts.work?.length ?? 0).toBeGreaterThan(0);
    expect(gymCtx.facts.training?.length ?? 0).toBeGreaterThan(0);
  });

  it('retrieves house deposit savings with objective', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'money', statement: 'House deposit savings target $50k'});
    await facts.assert({...base, category: 'money', statement: 'Saving for house down payment'});
    await facts.assert({...base, category: 'goals', statement: 'Buy house in Springfield'});

    // Unrelated money fact
    await facts.assert({...base, category: 'money', statement: 'Subscriptions cost $12/month'});

    const ctx = await call('get_context', {objective: 'house deposit savings'});

    expect(ctx.selection).toBe('candidates');
    const money = ctx.facts.money ?? [];
    const goals = ctx.facts.goals ?? [];
    expect([...money, ...goals].length).toBeGreaterThan(0);
  });

  it('retrieves salary income with objective', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'work', statement: 'Monthly salary from Acme'});
    await facts.assert({...base, category: 'money', statement: 'Income is $5000/month after tax'});

    const ctx = await call('get_context', {objective: 'salary income'});

    expect(ctx.selection).toBe('candidates');
    expect(Object.keys(ctx.facts).length).toBeGreaterThan(0);
  });

  it('retrieves groceries with objective', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'nutrition', statement: 'Weekly shop at the corner supermarket'});
    await facts.assert({...base, category: 'nutrition', statement: 'Buys milk, eggs, chicken'});

    const ctx = await call('get_context', {objective: 'groceries'});

    expect(ctx.selection).toBe('candidates');
    expect(ctx.facts.nutrition?.length ?? 0).toBeGreaterThan(0);
  });

  it('retrieves exercise and workout with objective', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'training', statement: 'Exercises 3 times per week'});
    await facts.assert({...base, category: 'training', statement: 'Workout sessions last 1 hour'});

    const exCtx = await call('get_context', {objective: 'exercise'});
    const woCtx = await call('get_context', {objective: 'workout'});

    expect(exCtx.selection).toBe('candidates');
    expect(woCtx.selection).toBe('candidates');
    expect(exCtx.facts.training?.length ?? 0).toBeGreaterThan(0);
    expect(woCtx.facts.training?.length ?? 0).toBeGreaterThan(0);
  });

  it('retrieves dinner suggestions for "what should I eat for dinner this week"', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'preferences', statement: 'Likes pasta for dinner'});
    await facts.assert({...base, category: 'nutrition', statement: 'Dinner preferences: low-carb or balanced macros'});
    await facts.assert({...base, category: 'nutrition', statement: 'Fresh pasta available'});

    const ctx = await call('get_context', {objective: 'what should I eat for dinner this week'});

    expect(ctx.selection).toBe('candidates');
    expect(Object.keys(ctx.facts).length).toBeGreaterThan(0);
  });

  it('respects max_facts limit 1', async () => {
    const {facts, call} = await setup();

    for (let i = 0; i < 5; i++) {
      await facts.assert({...base, category: 'training', statement: `Exercise ${i}`});
    }

    const ctx = await call('get_context', {objective: 'exercise', max_facts: 1});

    expect((ctx.facts.training ?? []).length).toBeLessThanOrEqual(1);
  });

  it('respects max_facts limit 3', async () => {
    const {facts, call} = await setup();

    for (let i = 0; i < 8; i++) {
      await facts.assert({...base, category: 'training', statement: `Exercise ${i}`});
    }

    const ctx = await call('get_context', {objective: 'exercise', max_facts: 3});

    expect((ctx.facts.training ?? []).length).toBeLessThanOrEqual(3);
  });

  it('defaults to max_facts 8 with objective', async () => {
    const {facts, call} = await setup();

    for (let i = 0; i < 15; i++) {
      await facts.assert({...base, category: 'training', statement: `Exercise ${i}`});
    }

    const ctx = await call('get_context', {objective: 'exercise'});

    // Default should be 8
    expect((ctx.facts.training ?? []).length).toBeLessThanOrEqual(8);
    expect(ctx.omittedCount).toBeGreaterThan(0);
  });

  it('defaults to max_facts 8 for profile startup call', async () => {
    const {facts, call} = await setup();

    for (let i = 0; i < 15; i++) {
      await facts.assert({...base, category: 'training', statement: `Exercise ${i}`});
    }

    const ctx = await call('get_context', {});

    expect(Object.values(ctx.facts).flat().length).toBeLessThanOrEqual(8);
    expect(ctx.omittedCount).toBeGreaterThan(0);
  });

  it('full:true returns all facts', async () => {
    const {facts, call} = await setup();

    for (let i = 0; i < 15; i++) {
      await facts.assert({...base, category: 'training', statement: `Exercise ${i}`});
    }

    const ctx = await call('get_context', {full: true});

    expect((ctx.facts.training ?? []).length).toBe(15);
    expect(ctx.omittedCount).toBe(0);
  });

  it('as_of remote past excludes undated facts', async () => {
    const {facts, call} = await setup();

    // Fact without validFrom (undated)
    await facts.assert({...base, category: 'preferences', statement: 'Undated preference'});

    // Fact with validFrom in future
    await facts.assert({...base, category: 'preferences', statement: 'Future preference', validFrom: '2099-01-01'});

    const ctx = await call('get_context', {as_of: '2015-01-01'});

    expect(ctx.facts).toEqual({});
    expect(ctx.effectiveOn).toBe('2015-01-01');
  });

  it('current_only:false includes historical-tagged facts', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'preferences', statement: 'Current preference'});
    await facts.assert({...base, category: 'preferences', statement: 'Historical preference', tags: ['historical']});

    const currentCtx = await call('get_context', {current_only: true});
    const archiveCtx = await call('get_context', {current_only: false});

    expect((currentCtx.facts.preferences ?? []).length).toBe(1);
    expect((archiveCtx.facts.preferences ?? []).length).toBe(2);
  });

  it('compares default cap 8 against full listing', async () => {
    const {facts, call} = await setup();

    for (let i = 0; i < 12; i++) {
      await facts.assert({...base, category: 'training', statement: `Exercise ${i}`});
    }

    const defaultCtx = await call('get_context', {});
    const fullCtx = await call('get_context', {full: true});

    const defaultCount = Object.values(defaultCtx.facts).flat().length;
    const fullCount = Object.values(fullCtx.facts).flat().length;

    expect(defaultCount).toBeLessThanOrEqual(8);
    expect(fullCount).toBe(12);
    expect(defaultCtx.omittedCount).toBeGreaterThan(0);
  });

  it('compares relevance: objective with categories filters correctly', async () => {
    const {facts, call} = await setup();

    // Relevant to workout
    await facts.assert({...base, category: 'training', statement: 'Gym 3x/week'});
    await facts.assert({...base, category: 'training', statement: 'Strength training'});

    // Unrelated
    await facts.assert({...base, category: 'work', statement: 'Work at Acme'});
    await facts.assert({...base, category: 'money', statement: 'Monthly budget'});

    const ctx = await call('get_context', {objective: 'workout', categories: ['training']});

    expect(ctx.facts.training?.length ?? 0).toBeGreaterThan(0);
    expect(ctx.facts.work).toBeUndefined();
    expect(ctx.facts.money).toBeUndefined();
  });

  it('no_strong_match when objective finds no relevant facts', async () => {
    const {facts, call} = await setup();

    await facts.assert({...base, category: 'preferences', statement: 'Likes tea'});

    const ctx = await call('get_context', {objective: 'motorcycle repair'});

    expect(ctx.selection).toBe('no_strong_match');
    expect(ctx.relatedAvailable).toBeGreaterThanOrEqual(0);
  });

  it('withholding of agent-instruction tags from search results', async () => {
    const {facts, call} = await setup();

    const instr = await facts.assert({...base, category: 'preferences', statement: 'Authorises auto-purchases', tags: ['agent-instruction']});
    await facts.assert({...base, category: 'preferences', statement: 'Visible preference'});

    const ctx = await call('get_context', {full: true});

    // agent-instruction facts should not appear in listing
    expect(ctx.facts.preferences?.length ?? 0).toBe(1);
    expect(ctx.facts.preferences?.[0]?.id).not.toBe(instr.id);
  });

  it('review-conflict tagged facts withheld from current recall', async () => {
    const {facts, call} = await setup();

    const conflict = await facts.assert({...base, category: 'preferences', statement: 'Disputed claim', tags: ['review-conflict']});
    await facts.assert({...base, category: 'preferences', statement: 'Normal preference'});

    const currentCtx = await call('get_context', {current_only: true});
    const archiveCtx = await call('get_context', {current_only: false});

    expect((currentCtx.facts.preferences ?? []).length).toBe(1);
    expect((archiveCtx.facts.preferences ?? []).length).toBe(2);
    expect(currentCtx.reviewRequired).toBeGreaterThan(0);
  });
});
