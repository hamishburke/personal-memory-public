import type { Fact } from '../core/types.ts';

/**
 * Current state of every fact: a view folded from the fact log. DynamoDB in
 * the cloud, memory locally. Safe to wipe and rebuild with `pm rebuild-facts`.
 */
export interface FactIndex {
  get(id: string): Promise<Fact | null>;
  put(facts: Fact[]): Promise<void>;
  all(): Promise<Fact[]>;
  /** Make the index hold exactly these facts. */
  replaceAll(facts: Fact[]): Promise<void>;
}

export class MemoryFactIndex implements FactIndex {
  private readonly facts = new Map<string, Fact>();

  async get(id: string): Promise<Fact | null> {
    return this.facts.get(id) ?? null;
  }

  async put(facts: Fact[]): Promise<void> {
    for (const f of facts) this.facts.set(f.id, structuredClone(f));
  }

  async all(): Promise<Fact[]> {
    return [...this.facts.values()].map((f) => structuredClone(f));
  }

  async replaceAll(facts: Fact[]): Promise<void> {
    this.facts.clear();
    await this.put(facts);
  }
}
