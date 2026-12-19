export type DeadlineResult<T> = { ok: true; value: T } | { ok: false; reason: 'timeout' | 'error' };

export async function withDeadline<T>(run: () => Promise<T>, ms: number, label: string): Promise<DeadlineResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<DeadlineResult<T>>(resolve => {
      timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ms);
    });
    const result: Promise<DeadlineResult<T>> = run().then(
      value => ({ ok: true as const, value }),
      () => ({ ok: false as const, reason: 'error' as const }),
    );
    return await Promise.race([result, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function metricValue(response: { Datapoints?: Record<string, number>[] } | undefined, stat = 'Sum'): number | null {
  const value = response?.Datapoints?.[0]?.[stat];
  return value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);
}

export function cappedResult<T extends { total: number }>(result: T, partial: boolean): T & { partial: boolean } {
  return { ...result, partial };
}
