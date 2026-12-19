import { fold } from '../core/facts.ts';
import type { Fact, FactEvent } from '../core/types.ts';
import type { FactIndex } from './fact-index.ts';
import type { FactLog } from './fact-log.ts';

/**
 * Local-mode index that re-folds the log on every read. Slow at scale, but
 * the CLI and a running dev server can never disagree, and it shows the
 * index really is just a function of the log.
 */
export class LogFoldIndex implements FactIndex {
  constructor(private readonly log: FactLog) {}

  private async state(): Promise<Map<string, Fact>> {
    const events: FactEvent[] = [];
    for await (const e of this.log.events()) events.push(e);
    return fold(events).state;
  }

  async get(id: string): Promise<Fact | null> {
    return (await this.state()).get(id) ?? null;
  }

  async put(): Promise<void> {
    // The log append already happened; nothing to materialise.
  }

  async all(): Promise<Fact[]> {
    return [...(await this.state()).values()];
  }

  async replaceAll(): Promise<void> {}
}
