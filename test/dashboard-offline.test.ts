import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';

it('serves an honest overview with an empty home and no AWS session', async () => {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  if (!address || typeof address === 'string') throw Error('no port');
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const home = await mkdtemp(join(tmpdir(), 'pm-offline-'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'dashboard/server.ts'], {
    env: { HOME: home, PATH: process.env.PATH, PM_DASHBOARD_PORT: String(address.port),
      AWS_EC2_METADATA_DISABLED: 'true', AWS_ENDPOINT_URL: 'http://127.0.0.1:1', PM_CONFIG: join(home,'missing.json') },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    const res = await fetch(`http://127.0.0.1:${address.port}/api/summary`, {signal: AbortSignal.timeout(15000)});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ facts: null, outputs: {}, availability: {
      facts: false, outputs: false, lambdas: false, metrics: false,
    }});
  } finally {
    if (child.exitCode === null && child.signalCode === null) { const stopped = once(child, 'exit'); child.kill(); await stopped; }
    await rm(home, { recursive: true, force: true });
  }
}, 25000);
