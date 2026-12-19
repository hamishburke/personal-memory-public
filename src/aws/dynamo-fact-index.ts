import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Fact } from '../core/types.ts';
import type { FactIndex } from '../storage/fact-index.ts';

/**
 * Table keyed on `id` alone. Reads of "all facts" use Scan: at personal
 * scale (thousands of small items) that is a fraction of a cent, and it
 * avoids designing access patterns before we know what agents ask for.
 */
export class DynamoFactIndex implements FactIndex {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    client: DynamoDBClient,
    private readonly table: string,
  ) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async get(id: string): Promise<Fact | null> {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { id }, ConsistentRead: true }));
    return (res.Item as Fact | undefined) ?? null;
  }

  async put(facts: Fact[]): Promise<void> {
    if (facts.length === 0) return;
    // A transition touches at most two facts (new + superseded): write them together.
    await this.doc.send(
      new TransactWriteCommand({
        TransactItems: facts.map((f) => ({ Put: { TableName: this.table, Item: f } })),
      }),
    );
  }

  async all(): Promise<Fact[]> {
    const out: Fact[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const res = await this.doc.send(
        new ScanCommand({ TableName: this.table, ExclusiveStartKey: start, ConsistentRead: true }),
      );
      out.push(...((res.Items ?? []) as Fact[]));
      start = res.LastEvaluatedKey;
    } while (start);
    return out;
  }

  async replaceAll(facts: Fact[]): Promise<void> {
    const keep = new Set(facts.map((f) => f.id));
    const stale = (await this.all()).filter((f) => !keep.has(f.id));
    const requests = [
      ...facts.map((f) => ({ PutRequest: { Item: f } })),
      ...stale.map((f) => ({ DeleteRequest: { Key: { id: f.id } } })),
    ];
    for (let i = 0; i < requests.length; i += 25) {
      let batch: typeof requests | undefined = requests.slice(i, i + 25);
      for (let attempt = 0; batch && batch.length > 0; attempt++) {
        if (attempt > 8) throw new Error('DynamoDB kept returning unprocessed items');
        const res = await this.doc.send(new BatchWriteCommand({ RequestItems: { [this.table]: batch } }));
        batch = res.UnprocessedItems?.[this.table] as typeof requests | undefined;
        if (batch?.length) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
      }
    }
  }
}
