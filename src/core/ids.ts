import { monotonicFactory } from 'ulid';

const next = monotonicFactory();

/** Time-sortable id. Monotonic within one process, so log keys replay in order. */
export function newId(now: number = Date.now()): string {
  return next(now);
}

export function isoNow(): string {
  return new Date().toISOString();
}
