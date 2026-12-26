import { expect, it } from 'vitest';
import { appLogo } from '../src/core/logos.ts';
import { appName, basisWord, category, from, sourceName, stateWord } from '../src/core/words.ts';

it('names a fact’s state, source and basis in the words the owner sees', () => {
  expect(['proposed', 'active', 'superseded', 'rejected', 'retracted'].map(stateWord)).toEqual(['Waiting', 'Approved', 'Replaced', 'Rejected', 'Removed']);
  expect(['user', 'agent:claude', 'agent:claude-web', 'agent:claude-code', 'agent:chatgpt', 'agent:chatgpt-web'].map(from)).toEqual(['You', 'Claude', 'Claude', 'Claude Code', 'ChatGPT', 'ChatGPT']);
  expect(basisWord('inferred')).toBe('A guess');
  expect(category('time-and-places')).toBe('Time and places');
});

it('shows anything it doesn’t know as it is, never as something else', () => {
  expect(from('agent:my-script')).toBe('my-script');
  expect(appName('constructor')).toBe('constructor');
  expect(stateWord('toString')).toBe('toString');
  expect(basisWord(undefined)).toBe('Not given');
  expect(sourceName('reading')).toBe('reading');
});

it('has a logo only for apps it knows, with nothing in it that could run', () => {
  for (const name of ['Claude', 'ChatGPT', 'MCP']) {
    expect(appLogo(name)).toMatch(/^<svg /);
    expect(appLogo(name)).not.toMatch(/<script|\son\w+=|href/i);
  }
  expect(appLogo('my-script')).toBeUndefined();
  expect(appLogo('constructor')).toBeUndefined();
});
