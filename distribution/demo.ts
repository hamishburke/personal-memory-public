import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { localDeps } from '../src/local/deps.ts';
import { buildServer } from '../src/mcp/server.ts';
import { review } from './review.ts';

export async function demo() {
  const root = await mkdtemp(join(tmpdir(), 'pm-demo-'));
  const clients: Client[] = [];
  async function connect(name: string) {
    const client = new Client({ name, version: '1' });
    clients.push(client);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await buildServer({ ...localDeps(root), timeZone: 'UTC', allowRawHealth: false }, name).connect(a);
    await client.connect(b);
    return async (tool: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name: tool, arguments: args });
      if (result.isError) throw Error('Demo failed at ' + tool);
      return JSON.parse((result.content as { text: string }[])[0]!.text);
    };
  }
  try {
    console.log('Two MCP clients, a scripted owner and a temporary folder. All records are fictional.');
    const write = await connect('writer');
    const read = await connect('reader');
    const statement = 'Prefers window seats.';
    const correction = 'Prefers aisle seats.';
    const { id } = await write('propose_fact', {
      statement, category: 'preferences', evidence: 'Asked for a window seat on one trip.',
    });
    console.log('Client A suggests “' + statement + '”');
    const search = () => read('search_memory', { query: 'seats' });
    if ((await search()).length !== 0) throw Error('Pending proposal was visible');
    console.log('Client B searches for seats and finds nothing.');
    const answers = ['e', correction, 'yes'];
    const owner = localDeps(root).facts;
    await review(owner, async () => answers.shift() ?? '', () => {});
    console.log('The owner corrects the suggestion and approves “' + correction + '”');
    const hits = await search();
    if (!id || hits.length !== 1 || hits[0].id !== id || hits[0].statement !== correction) throw Error('Correction missing');
    console.log('Client B finds only “' + hits[0].statement + '” under the original fact ID.');
    await owner.retract(id);
    if ((await search()).length !== 0) throw Error('Retracted fact was returned');
    console.log('The owner retracts it. Client B finds nothing. The original is still in history.');
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    await rm(root, { recursive: true, force: true });
  }
}
