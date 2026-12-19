import { afterEach, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/local/config.ts';

afterEach(() => vi.unstubAllEnvs());
const read = () => loadConfig('/nonexistent/deploy.config.json');

it('the hosted dashboard uses its own region, stack and time zone, not the Auckland defaults', () => {
  for (const [k, v] of [['PM_HOSTED', '1'], ['PM_REGION', 'eu-west-1'], ['PM_STACK', 'Mine'], ['PM_TIME_ZONE', 'Europe/London']] as const) vi.stubEnv(k, v);
  expect(read()).toMatchObject({ region: 'eu-west-1', stackName: 'Mine', timeZone: 'Europe/London' });
});

it('those variables change nothing anywhere else', () => {
  vi.stubEnv('PM_REGION', 'eu-west-1');
  expect(read().region).toBe('ap-southeast-6');
});
