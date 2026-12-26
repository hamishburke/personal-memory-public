export interface Question {
  dataset: string; aggregate: string; measure: string; group: string; metric: string; source: string; order: string; limit: number; range: number;
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
/** Overlapping pushes store the same record again, so keep only the newest copy before adding anything up. */
export function buildQuery(q: Question, now: number, timeZone: string) {
  const metrics = q.dataset === 'health_metrics';
  const same = metrics ? 'metric, ts_ms' : 'workout_id';
  let days = '';
  if (q.range) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now);
    const start = new Date(Date.parse(`${today}T00:00:00Z`) - (q.range - 1) * 86400000).toISOString().slice(0, 10);
    days = ` WHERE day BETWEEN '${start}' AND '${today}'`;
  }
  const where = ['newest = 1'];
  if (q.metric) where.push(`${metrics ? 'metric' : 'name'} = ${quote(q.metric)}`);
  else if (metrics) where.push("substr(metric, 1, 3) <> 'pm_'");
  if (q.source) where.push(`source = ${quote(q.source)}`);
  const y = q.aggregate === 'count' ? 'count(*)' : `${q.aggregate}(${q.measure})`;
  return [
    `SELECT ${q.group === 'none' ? '1 AS x' : q.group}, ${y} AS y`,
    `FROM (SELECT *, row_number() OVER (PARTITION BY ${same} ORDER BY ingest_id DESC) AS newest\n  FROM ${q.dataset}${days})`,
    'WHERE ' + where.join(' AND '),
    ...(q.group === 'none' ? [] : [`GROUP BY ${q.group}`, `ORDER BY ${q.group} ${q.order.toUpperCase()}`]),
    `LIMIT ${q.limit}`,
  ].join('\n');
}
