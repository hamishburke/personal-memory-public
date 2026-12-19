export const fmt = (n?: number) => n?.toLocaleString() ?? 'Unavailable';
export function bytes(n: number) {
  let i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
}
// Keep one unit for the whole column. Round cumulative amounts so the
// displayed rows add up to the independently rounded bucket estimate.
export function costs(sizes: number[]) {
  const usd = sizes.map(size => size / 1024 ** 3 * 0.0262);
  const smallest = usd.reduce((min, n) => n > 0 ? Math.min(min, n) : min, Infinity);
  const scale = smallest < 1e-8 ? 1e9 : smallest < .01 ? 1e6 : 1;
  const unit = scale === 1 ? 'USD' : scale === 1e6 ? 'µUSD' : 'nUSD';
  const display = (n: number) => (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let sum = 0;
  const rows = usd.map(value => {
    const previous = Math.round(sum);
    sum += value * scale * 100;
    return display(Math.round(sum) - previous);
  });
  return { rows, total: display(Math.round(sum)), unit, scale };
}
export const date = (iso: string) => iso.slice(0, 10);
export const clock = (iso: string) => iso.slice(11, 19);
export function relative(iso: string) {
  const seconds = (Date.parse(iso) - Date.now()) / 1000;
  if (!Number.isFinite(seconds)) return 'unknown';
  const r = new Intl.RelativeTimeFormat('en');
  if (Math.abs(seconds) < 60) return r.format(Math.round(seconds), 'second');
  if (Math.abs(seconds) < 3600) return r.format(Math.round(seconds / 60), 'minute');
  if (Math.abs(seconds) < 86400) return r.format(Math.round(seconds / 3600), 'hour');
  return r.format(Math.round(seconds / 86400), 'day');
}
