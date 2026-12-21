/** Offset of `timeZone` from UTC at instant `ms`, in milliseconds. */
function offsetAt(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Reject dates that JavaScript would silently roll into another month. */
export function isCalendarDate(day: string): boolean {
  // Date.UTC in offsetAt treats years 00–99 as 1900–1999.
  if (!DATE.test(day) || day.startsWith('00')) return false;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

function calendarMs(day: string): number {
  if (!isCalendarDate(day)) throw new Error(`Invalid calendar date: ${day}`);
  return Date.parse(`${day}T00:00:00Z`);
}

/** Convert a wall-clock boundary to its first occurrence, including DST gaps. */
function localBoundary(wall: number, zone: string): number {
  const local = (ms: number) => ms + offsetAt(ms, zone);
  // Prefer the earlier offset if a fall-back repeats the boundary.
  const guess = wall - offsetAt(wall - DAY_MS, zone);
  const candidate = wall - offsetAt(guess, zone);
  if (local(candidate) === wall && local(candidate - 1) < wall) return candidate;

  // Midnight can be skipped entirely. Find the first instant on the new day.
  let lo = wall - DAY_MS, hi = wall + DAY_MS;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (local(mid) < wall) lo = mid;
    else hi = mid;
  }
  return hi;
}

export function startOfLocalDay(day: string, timeZone: string): number {
  return localBoundary(calendarMs(day), timeZone);
}

/** Shift the local clock before picking a date, even across an offset change. */
export function localDayAt(ms: number, zone: string, shiftHours = 0): string {
  return new Date(ms + offsetAt(ms, zone) + shiftHours * 3_600_000).toISOString().slice(0, 10);
}

/** Date bounds cover whole local days. A shift applies only to bare dates,
 * so sleep can start the evening before while explicit timestamps stay exact. */
export function parseBound(input: string, which: 'from' | 'to', timeZone: string, shiftHours = 0): number {
  const s = input.trim();
  if (DATE.test(s)) {
    const wall = calendarMs(s) + shiftHours * 3_600_000;
    return which === 'from' ? localBoundary(wall, timeZone) : localBoundary(wall + DAY_MS, timeZone) - 1;
  }
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) throw new Error(`Timestamp needs a UTC offset or Z: ${input}`);
  if (!isCalendarDate(s.slice(0, 10)) || !/^[Tt ]\d{2}:\d{2}/.test(s.slice(10))) {
    throw new Error(`Unparseable timestamp: ${input}`);
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) throw new Error(`Unparseable timestamp: ${input}`);
  return ms;
}

export const MAX_HEALTH_DAYS = 400;

/** Count inclusive calendar labels, independent of DST and UTC file boundaries.
 * A positive label shift assigns evening samples to the next wake date. */
export function healthRange(from: string, to: string, timeZone: string, labelShiftHours = 0) {
  const fromMs = parseBound(from, 'from', timeZone, -labelShiftHours);
  const toMs = parseBound(to, 'to', timeZone, -labelShiftHours);
  if (toMs < fromMs) throw new Error('"to" must not be before "from"');
  const label = (input: string, ms: number) =>
    calendarMs(DATE.test(input.trim()) ? input.trim() : localDayAt(ms, timeZone, labelShiftHours));
  const days = (label(to, toMs) - label(from, fromMs)) / DAY_MS + 1;
  if (days > MAX_HEALTH_DAYS) throw new Error(`Range covers ${days} local dates. The limit is ${MAX_HEALTH_DAYS}.`);
  return { fromMs, toMs };
}

export function formatLocal(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}:${g('second')}`;
}
