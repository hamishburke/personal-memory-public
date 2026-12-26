// How big things were last time, so a placeholder can match. Counts and pixel sizes only, never anything from the store.
const KEY = 'pm-shape';
let saved: Record<string, unknown> = {};
try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); if (v && typeof v === 'object') saved = v; } catch {}

const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
export function recall(key: string, fallback: number, most = 60): number {
  const v = saved[key];
  return valid(v) ? Math.min(Math.floor(v), most) : fallback;
}
export function recallAll(key: string, fallback: number[], most = 20000): number[] {
  const v = saved[key];
  return Array.isArray(v) && v.every(valid) ? v.slice(0, 40).map(n => Math.min(Math.floor(n), most)) : fallback;
}
export function remember(key: string, value: number | number[]) {
  if (JSON.stringify(saved[key]) === JSON.stringify(value)) return;
  saved[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
}
