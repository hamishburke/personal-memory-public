import { readFileSync } from 'node:fs';

// Only publish paths from our own sitemap. Never copy arbitrary request paths into HTML.
const sitemap = readFileSync(new URL('../site/sitemap.xml', import.meta.url), 'utf8');
const pages = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]!).pathname));
type PageCounts = { views: number; search: number; ai: number };

const sources = {
  Google: ['google.com', 'google.co.nz', 'google.com.au', 'google.co.uk', 'google.ca', 'google.de', 'google.fr'],
  Bing: ['bing.com'], DuckDuckGo: ['duckduckgo.com'], Yahoo: ['search.yahoo.com'],
  ChatGPT: ['chatgpt.com', 'chat.openai.com'], Claude: ['claude.ai'],
  Perplexity: ['perplexity.ai'], Gemini: ['gemini.google.com'], Copilot: ['copilot.microsoft.com'],
  Grok: ['grok.com'],
};
const ai = new Set(['ChatGPT', 'Claude', 'Perplexity', 'Gemini', 'Copilot', 'Grok']);

function source(referrer: string) {
  if (!referrer || referrer === '-') return 'Unknown / direct';
  try {
    const host = new URL(decodeURIComponent(referrer)).hostname;
    // Match specific hosts (Gemini) before their parent domains.
    for (const [name, domains] of Object.entries(sources).reverse()) {
      if (domains.some(domain => host === domain || host.endsWith('.' + domain))) return name;
    }
  } catch { /* Discard malformed URLs. */ }
  return 'Other';
}

export function day() {
  return { requests: 0, views: 0, home: 0, docs: 0, setupViews: 0, search: 0, ai: 0, setup: 0, copy: 0, github: 0,
    aiBots: 0, searchBots: 0, referrals: new Map<string, number>(), pages: new Map<string, PageCounts>() };
}
export type Day = ReturnType<typeof day>;
export type Days = Map<string, Day>;

export function ingest(days: Days, log: string) {
  let fields: string[] = [];
  for (const line of log.split(/\r?\n/)) {
    if (line.startsWith('#Fields: ')) {
      fields = line.slice(9).trim().split(/\s+/);
      for (const key of ['date', 'cs-method', 'cs-uri-stem', 'sc-status', 'cs(User-Agent)', 'cs(Referer)', 'cs-uri-query']) {
        if (!fields.includes(key)) throw new Error('Missing CloudFront field ' + key);
      }
      continue;
    }
    if (!line || line.startsWith('#')) continue;
    if (!fields.length) throw new Error('Missing CloudFront log header');
    const values = line.split('\t');
    const get = (key: string) => values[fields.indexOf(key)] ?? '';
    const d = days.get(get('date'));
    if (!d) continue;
    d.requests++;
    if (get('cs-method') !== 'GET' || !['200', '304'].includes(get('sc-status'))) continue;
    const path = get('cs-uri-stem');
    const ua = get('cs(User-Agent)');
    const aiBot = /GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|Amazonbot/i.test(ua);
    const searchBot = /Googlebot|bingbot|DuckDuckBot|Applebot/i.test(ua);
    const browser = !aiBot && !searchBot && /mozilla|opera/i.test(ua) && !/bot|crawl|spider|headless|preview|lighthouse|slurp/i.test(ua);
    const home = path === '/' || path === '/index.html';
    const docs = /^\/docs\/[a-z0-9-]+(?:\.html)?$/.test(path);
    const setup = path === '/setup.html' || path === '/setup';
    if (home || docs || setup || path === '/build.html' || path === '/build') {
      if (aiBot) d.aiBots++;
      else if (searchBot) d.searchBots++;
      else if (browser) {
        d.views++;
        if (home) d.home++;
        if (docs) d.docs++;
        if (setup) d.setupViews++;
        const referrer = get('cs(Referer)');
        const tag = new URLSearchParams(get('cs-uri-query')).get('utm_source');
        const name = (!referrer || referrer === '-') && tag === 'chatgpt.com' ? 'ChatGPT' : source(referrer);
        const canonical = home ? '/' : path.endsWith('.html') ? path : path + '.html';
        if (pages.has(canonical)) {
          const counts = d.pages.get(canonical) ?? { views: 0, search: 0, ai: 0 };
          counts.views++;
          if (ai.has(name)) counts.ai++;
          else if (Object.hasOwn(sources, name)) counts.search++;
          d.pages.set(canonical, counts);
        }
        d.referrals.set(name, (d.referrals.get(name) ?? 0) + 1);
        if (ai.has(name)) d.ai++;
        else if (Object.hasOwn(sources, name)) d.search++;
      }
    } else if (path === '/action.txt' && browser) {
      const event = new URLSearchParams(get('cs-uri-query')).get('event');
      if (event === 'setup' || event === 'copy' || event === 'github') d[event]++;
    }
  }
}

export function report(days: Days, visibility = '', exportsOnly = false) {
  const dates = [...days.keys()];
  const previous = dates.slice(0, dates.length / 2);
  const current = dates.slice(previous.length);
  const range = (period: string[]) => period[0] + ' – ' + period.at(-1);
  const total = (period: string[], metric: (d: Day) => number) =>
    period.reduce((n, date) => n + metric(days.get(date)!), 0);
  function row(label: string, metric: (d: Day) => number) {
    const before = total(previous, metric), now = total(current, metric);
    const delta = now - before;
    return `<tr><th>${label}</th><td>${before}</td><td>${now}</td><td>${delta > 0 ? '+' : ''}${delta}</td></tr>`;
  }
  function pageRow(path: string) {
    const cells = (['search', 'ai', 'views'] as const).map(key => {
      const value = (d: Day) => d.pages.get(path)?.[key] ?? 0;
      return `<td>${total(previous, value)}</td><td><b>${total(current, value)}</b></td>`;
    });
    return `<tr><th scope="row">${path}</th>${cells.join('')}</tr>`;
  }
  const ranked = [...pages].map(path => ({
    path, visits: total(current, d => (d.pages.get(path)?.search ?? 0) + (d.pages.get(path)?.ai ?? 0)),
  })).sort((a, b) => b.visits - a.visits || a.path.localeCompare(b.path));
  const labels = { views: 'Page views', home: 'Homepage views', docs: 'Guide views', setupViews: 'Setup page views', search: 'Search referrals', ai: 'AI referrals',
    setup: 'Set up clicks', copy: 'Prompt copies', github: 'GitHub clicks',
    searchBots: 'Search crawler requests', aiBots: 'AI crawler / fetch requests' } as const;
  const metrics = Object.keys(labels) as (keyof typeof labels)[];
  const missing = dates.filter(date => !days.get(date)!.requests).length;
  const peak = Math.max(0, ...[...days.values()].map(d => d.views));
  const header = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Personal Memory · Website analytics</title>
<style>
body{margin:40px auto;padding:0 18px;max-width:900px;background:#faf9f3;color:#193c33;font:16px/1.5 system-ui}
h1,h2{letter-spacing:-.035em;margin-bottom:8px}h2{margin-top:32px}p{max-width:76ch}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:8px;border-bottom:1px solid #ccd7d1}th:first-child{text-align:left}
section{overflow:auto}strong{color:#8a4115}figure{margin:18px 0;display:flex;align-items:end;gap:2px;height:160px;border-bottom:1px solid}
i{flex:1;background:#acc1b6}i:nth-child(n+${previous.length+1}){background:#136454}
small{display:flex;justify-content:space-between}
</style><h1>Personal Memory · Website analytics</h1>
<p>Previous period · ${range(previous)}<br>Latest period · ${range(current)}</p>${visibility}`;
  if (exportsOnly) return header + '</html>';
  return `${header}<h2>Website traffic</h2><p>CloudFront dates are in UTC. The latest logs can arrive late.</p>
${missing ? `<strong>${missing} days have no logged requests. Coverage may be incomplete. Treat totals as lower bounds.</strong>` : ''}
<h2>Daily page views</h2><small>Daily peak · ${peak} views</small>
<figure>${dates.map(date => {
    const d = days.get(date)!;
    return `<i title="${date} · ${d.requests ? d.views + ' views' : 'no logs'}" style="height:${100*d.views/(peak || 1)}%"></i>`;
  }).join('')}</figure><small><span>${range(previous)}</span><b>${range(current)}</b></small>
<section><table><thead><tr><th>Metric</th><th>Previous</th><th>Latest</th><th>Change</th></tr></thead><tbody>
${metrics.map(key => row(labels[key], d => d[key])).join('')}
<tr><th colspan="4">Page views by referrer</th></tr>
${[...Object.keys(sources), 'Other', 'Unknown / direct'].map(name => row(name, d => d.referrals.get(name) ?? 0)).join('')}
</tbody></table></section>
<h2>Which pages attract search and AI traffic?</h2>
<p>Published pages ranked by recent search and AI referrals. Each pair compares the previous period with the latest. Views include internal navigation.</p>
<section><table><thead><tr><th rowspan="2" scope="col">Page</th><th colspan="2">Search</th><th colspan="2">AI</th><th colspan="2">Views</th></tr>
<tr>${'<th>Previous</th><th>Latest</th>'.repeat(3)}</tr></thead><tbody>
${ranked.map(({ path }) => pageRow(path)).join('')}
</tbody></table></section>
<p>Views estimate browser requests, including reloads. Referrals use known domains or a chatgpt.com campaign tag when the referrer is missing. Crawler requests do not establish citations. Actions require the tracking script and count clicks or successful copies, never completed installs.</p>
<details><summary>Daily counts</summary><section><table><thead><tr><th>UTC date</th>${Object.values(labels).map(label => '<th>'+label+'</th>').join('')}</tr></thead>
<tbody>${dates.map(date => {
    const d = days.get(date)!;
    return '<tr><th>'+date+'</th>'+metrics.map(key => '<td>'+(d.requests ? d[key] : '—')+'</td>').join('')+'</tr>';
  }).join('')}</tbody></table></section></details></html>`;
}
