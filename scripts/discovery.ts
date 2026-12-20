import { parse } from 'csv-parse/sync';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const sources = [
  ['google', 'Google Search', 'Clicks', 'Impressions'],
  ['google-ai', 'Google AI features', 'Clicks', 'Impressions'],
  ['bing-ai', 'Bing AI citations', 'Citations'],
] as const;

// Strictly aggregate daily exports. Never echo input rows, query terms or external URLs.
export function daily(csv: string, fields: readonly string[]) {
  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, trim: true });
  } catch { throw Error('Invalid daily CSV. Check the column count and quoting.'); }
  const header = rows.shift()?.map(h => h.toLowerCase()) ?? [];
  const columns = ['Date', ...fields].map(name => header.indexOf(name.toLowerCase()));
  if (columns.includes(-1)) throw Error('Expected daily columns Date, ' + fields.join(', '));
  const values = new Map<string, number[]>();
  for (const row of rows) {
    const date = row[columns[0]!]!;
    const ms = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== date || values.has(date))
      throw Error('Expected exactly one row per supplied date in YYYY-MM-DD format.');
    values.set(date, columns.slice(1).map(i => {
      const raw = row[i]!;
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw) || !Number.isSafeInteger(Number(raw.replaceAll(',', ''))))
        throw Error('Expected non-negative whole daily counts.');
      return Number(raw.replaceAll(',', ''));
    }));
  }
  return values;
}

export function discovery(dates: string[], directory = '.data/discovery') {
  const halfway = dates.length / 2;
  const periods = [dates.slice(0, halfway), dates.slice(halfway)];
  const sections = sources.map(([file, label, ...fields]) => {
    const path = join(directory, file + '.csv');
    if (!existsSync(path)) return '';
    const values = daily(readFileSync(path, 'utf8'), fields);
    const counts = periods.map(period => period.filter(date => values.has(date)).length);
    const totals = (i: number) => periods.map((period, p) => counts[p] ?
      period.reduce((n,date) => n + (values.get(date)?.[i] ?? 0), 0) : null);
    const line = (name: string, pair: (number|null)[], suffix = '') =>
      `<tr><th>${name}</th>${pair.map(x => '<td>' + (x === null ? '—' : x + suffix) + '</td>').join('')}</tr>`;
    const clicks = totals(0), impressions = totals(1);
    const ctr = fields.length === 2 ? line('Click-through rate', clicks.map((n, i) =>
      n !== null && impressions[i] ? Math.round(10000 * n / impressions[i]!) / 100 : null), '%') : '';
    return `<h3>${label}</h3><table><thead><tr><th>Metric</th><th>Previous</th><th>Latest</th></tr></thead><tbody>
      ${line('Days reported', counts, ' / ' + halfway)}
      ${fields.map((field, i) => line(field, totals(i))).join('')}${ctr}</tbody></table>
      ${counts.some(n => n !== halfway) ? '<strong>Partial coverage. Totals include only supplied days.</strong>' : ''}`;
  }).join('');
  return sections ? `<h2>Search visibility</h2><p>Daily exports use each provider’s dates. Google reports may overlap. Never add them together. Citations can occur without a visit.</p>${sections}` : '';
}
