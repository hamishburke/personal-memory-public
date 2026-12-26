import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { GithubHistory, Interested } from './site-extras.ts';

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
  return { visits: new Map<string, number>(), seen: new Map<string, Set<string>>(), download: 0, loaded: new Set<string>(), from: new Map<string, Set<string>>(), phones: new Set<string>(), places: new Map<string, Set<string>>(), film: 0, demo: 0, interest: 0, requests: 0, views: 0, home: 0, docs: 0, setupViews: 0, search: 0, ai: 0, setup: 0, copy: 0, github: 0,
    aiBots: 0, searchBots: 0, referrals: new Map<string, number>(), pages: new Map<string, PageCounts>() };
}
export type Day = ReturnType<typeof day>;
export type Days = Map<string, Day>;

// Counts people without keeping who they are: a fresh random key each run, held in memory only.
const key = randomBytes(32);
const person = (ip: string, ua: string) => createHmac('sha256', key).update(ip + ' ' + ua).digest('base64');
// CloudFront names the edge location by its nearest airport. Close to the visitor, but not where they are.
const PLACES: Record<string, string> = Object.fromEntries(Object.entries({
  'New Zealand': 'AKL CHC WLG', Australia: 'SYD MEL PER BNE ADL', 'United States': 'IAD ATL BOS ORD DFW DEN HIO LAX MIA MSP EWR JFK PHL PHX SFO SEA IAH CMH MCI SLC TPA BNA DTW LAS',
  Canada: 'YTO YUL YVR', 'United Kingdom': 'LHR MAN EDI', Ireland: 'DUB', Germany: 'FRA MUC DUS TXL HAM BER', France: 'CDG MRS', Netherlands: 'AMS', Spain: 'MAD BCN',
  Italy: 'MXP FCO PMO', Sweden: 'ARN', Denmark: 'CPH', Finland: 'HEL', Norway: 'OSL', Poland: 'WAW', Austria: 'VIE', Switzerland: 'ZRH', Portugal: 'LIS', Belgium: 'BRU',
  Czechia: 'PRG', Hungary: 'BUD', Romania: 'OTP', Bulgaria: 'SOF', Greece: 'ATH', Croatia: 'ZAG', Turkey: 'IST', Israel: 'TLV', India: 'BOM DEL MAA BLR HYD CCU PNQ',
  Singapore: 'SIN', Japan: 'NRT KIX HND', 'South Korea': 'ICN', 'Hong Kong': 'HKG', Taiwan: 'TPE', Indonesia: 'CGK', Malaysia: 'KUL', Thailand: 'BKK', Philippines: 'MNL', Vietnam: 'SGN HAN',
  Brazil: 'GRU GIG FOR', Argentina: 'EZE', Chile: 'SCL', Colombia: 'BOG', Peru: 'LIM', Mexico: 'QRO', 'South Africa': 'JNB CPT', Kenya: 'NBO', Nigeria: 'LOS', Egypt: 'CAI', 'United Arab Emirates': 'DXB FJR', Bahrain: 'BAH', Qatar: 'DOH',
}).flatMap(([place, codes]) => codes.split(' ').map(code => [code, place])));

const OWN = /^https?(?::|%3A)(?:\/|%2F){2}(?:memory\.hamishburke\.com|[a-z0-9]+\.cloudfront\.net)/i;

/** `ignore` holds your own addresses, so your visits don't count. */
export function ingest(days: Days, log: string, ignore: ReadonlySet<string> = new Set()) {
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
    if (ignore.has(get('c-ip'))) continue;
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
        const who = person(get('c-ip'), ua), place = PLACES[get('x-edge-location').slice(0, 3)] ?? 'Somewhere else';
        d.seen.set(who, (d.seen.get(who) ?? new Set()).add(home ? '/' : path.replace(/\.html$/, '')));
        d.visits.set(who, (d.visits.get(who) ?? 0) + 1);
        if (/Mobi|Android|iPhone/i.test(ua)) d.phones.add(who);
        d.places.set(place, (d.places.get(place) ?? new Set()).add(who));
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
        if (!OWN.test(referrer)) d.from.set(name, (d.from.get(name) ?? new Set()).add(who));
        d.referrals.set(name, (d.referrals.get(name) ?? 0) + 1);
        if (ai.has(name)) d.ai++;
        else if (Object.hasOwn(sources, name)) d.search++;
      }
    } else if (path === '/site.js' && browser) {
      d.loaded.add(person(get('c-ip'), ua));
    } else if (path === '/action.txt' && browser) {
      const event = new URLSearchParams(get('cs-uri-query')).get('event');
      if (event === 'setup' || event === 'copy' || event === 'github' || event === 'film' || event === 'demo' || event === 'interest' || event === 'download') d[event]++;
    }
  }
}


export interface Extras { github?: GithubHistory | null; people?: Interested[] | null }
const n = (value: number) => value.toLocaleString('en-NZ');
const shortDate = (date: string) => new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(date));

export function report(days: Days, visibility = '', exportsOnly = false, { github, people }: Extras = {}) {
  const dates = [...days.keys()];
  const previous = dates.slice(0, dates.length / 2);
  const current = dates.slice(previous.length);
  const range = (period: string[]) => shortDate(period[0]!) + ' – ' + shortDate(period.at(-1)!);
  const total = (period: string[], metric: (d: Day) => number) => period.reduce((sum, date) => sum + metric(days.get(date)!), 0);
  // Most bots call themselves a browser but fetch only the page. A real browser also loads the script.
  const real = new Set([...days.values()].flatMap(d => [...d.loaded]));
  const distinct = (period: string[], pick: (d: Day) => Iterable<string>) => new Set(period.flatMap(date => [...pick(days.get(date)!)]).filter(who => real.has(who))).size;
  const peopleOn = (d: Day) => [...d.visits.keys()].filter(who => real.has(who)).length;
  const realViews = (d: Day) => [...d.visits].reduce((value, [who, views]) => value + (real.has(who) ? views : 0), 0);
  const bots = new Set(dates.slice(dates.length / 2).flatMap(date => [...days.get(date)!.visits.keys()]).filter(who => !real.has(who))).size;
  const covered = previous.every(date => days.get(date)!.requests);
  function cells(before: number, now: number) {
    const delta = now - before;
    return `<td>${before}</td><td>${now}</td><td>${delta > 0 ? '+' : ''}${delta}</td>`;
  }
  const row = (label: string, metric: (d: Day) => number) => `<tr><th>${label}</th>${cells(total(previous, metric), total(current, metric))}</tr>`;
  function pageRow(path: string) {
    const counts = (['search', 'ai', 'views'] as const).map(key => {
      const value = (d: Day) => d.pages.get(path)?.[key] ?? 0;
      return `<td>${total(previous, value)}</td><td><b>${total(current, value)}</b></td>`;
    });
    return `<tr><th scope="row">${path}</th>${counts.join('')}</tr>`;
  }
  const ranked = [...pages].map(path => ({ path, views: total(current, d => d.pages.get(path)?.views ?? 0) }))
    .sort((a, b) => b.views - a.views || a.path.localeCompare(b.path));
  const labels = { views: 'Page requests, with hidden bots', home: 'Homepage requests', docs: 'Guide requests', setupViews: 'Setup page requests', search: 'Search referrals', ai: 'AI referrals',
    film: 'Film played', demo: 'Example tried', setup: 'Set up clicks', copy: 'Prompt copies', github: 'GitHub clicks', download: 'Desktop bundle downloads', interest: 'Asked about hosted accounts',
    searchBots: 'Search crawler requests', aiBots: 'AI crawler / fetch requests' } as const;
  const metrics = Object.keys(labels) as (keyof typeof labels)[];
  const missing = dates.filter(date => !days.get(date)!.requests).length;
  const visitors = distinct(current, d => d.visits.keys()), before = distinct(previous, d => d.visits.keys());
  const peak = Math.max(1, ...dates.map(date => peopleOn(days.get(date)!)));
  const seen = new Map<string, Set<string>>();
  for (const date of current) for (const [who, paths] of days.get(date)!.seen) if (real.has(who)) seen.set(who, new Set([...seen.get(who) ?? [], ...paths]));
  const looked = (test: (paths: Set<string>) => boolean) => [...seen.values()].filter(test).length;
  const further = looked(paths => paths.size > 1);
  const steps: [string, number, string][] = [
    ['Visited', visitors, 'people'], ['Looked at a second page', further, 'people'],
    ['Opened a setup guide', looked(paths => ['/setup', '/docs/set-up', '/docs/try-it-locally'].some(path => paths.has(path))), 'people'], ['Played the film', total(current, d => d.film), 'times'], ['Tried the example', total(current, d => d.demo), 'times'],
    ['Clicked Set up', total(current, d => d.setup), 'times'], ['Copied the setup prompt', total(current, d => d.copy), 'times'],
    ['Went to GitHub', total(current, d => d.github), 'times'], ['Downloaded the desktop bundle', total(current, d => d.download), 'times'], ['Asked about hosted', total(current, d => d.interest), 'times'],
  ];
  const most = Math.max(1, ...steps.map(([, value]) => value));
  const bars = (rows: [string, number][]) => {
    const top = Math.max(1, ...rows.map(([, value]) => value));
    return `<ul class="bars">${rows.map(([label, value]) => `<li><span>${label}</span><i style="width:${100 * value / top}%"></i><b>${n(value)}</b></li>`).join('')}</ul>`;
  };
  const places = [...new Set(current.flatMap(date => [...days.get(date)!.places.keys()]))]
    .map((place): [string, number] => [place, distinct(current, d => d.places.get(place) ?? [])]).filter(([, value]) => value).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const cameFrom = [...Object.keys(sources), 'Other', 'Unknown / direct'].map((name): [string, number] => [name, distinct(current, d => d.from.get(name) ?? [])])
    .filter(([, value]) => value).sort((a, b) => b[1] - a[1]);
  const latest = <T>(rows: Record<string, T>) => rows[Object.keys(rows).sort().at(-1) ?? ''];
  const sum = (rows: GithubHistory['views'], part: 'count' | 'uniques') => current.reduce((value, date) => value + (rows[date]?.[part] ?? 0), 0);
  const downloads = Object.entries(github ? latest(github.downloads) ?? {} : {}).filter(([name]) => !/SHA256SUMS|server\.json/.test(name)).sort((a, b) => b[1] - a[1]);
  const phone = visitors ? Math.round(100 * distinct(current, d => d.phones) / visitors) : 0;

  const header = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Personal Memory · Website analytics</title>
<style>
:root{--bg:#edf2ee;--card:#fff;--soft:#e1ebe4;--line:#cfdbd3;--fg:#10261d;--muted:#4a6056;--bar:#143b31;--old:#9db3a7;color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{--bg:#07140f;--card:#14302a;--soft:#20463c;--line:#2d5146;--fg:#eaf2ed;--muted:#a9bfb4;--bar:#a9dcc5;--old:#4d6b5e}}
*{box-sizing:border-box}body{margin:0;padding:12px 12px 72px;background:var(--bg);color:var(--fg);font:17px/1.5 'Schibsted Grotesk','Helvetica Neue',Arial,sans-serif}
header{padding:clamp(24px,4vw,48px);border-radius:32px;background:#143b31;color:#fff}header>div,main{max-width:1240px;margin:auto}main{padding:0 clamp(0px,4vw,48px)}
h1{margin:0;font-size:clamp(36px,5vw,64px);line-height:1.02;letter-spacing:-.032em}h2{margin:52px 0 12px;font-size:28px;letter-spacing:-.02em}h3{margin:0 0 12px;font-size:20px}
p{max-width:72ch;margin:8px 0;color:var(--muted)}header p{color:#c3d8ce}header strong{color:#fff}
figure{display:flex;align-items:end;gap:3px;height:180px;margin:36px 0 8px}figure i{flex:1;min-height:2px;border-radius:5px 5px 0 0;background:#45705f}figure i.now{background:#c3ee62}
small{display:flex;justify-content:space-between;color:#c3d8ce;font-size:15px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:16px;margin-top:16px}.card{padding:24px;border-radius:20px;background:var(--card)}.card>:last-child{margin-bottom:0}
.bars{margin:0;padding:0;list-style:none}.bars li{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr) auto;gap:14px;align-items:center;padding:7px 0}.bars i{height:12px;min-width:2px;border-radius:6px;background:var(--bar)}.bars b{min-width:2.5em;text-align:right;font-variant-numeric:tabular-nums}
section.scroll{overflow:auto;border-radius:20px;background:var(--card)}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:10px 16px;border-bottom:1px solid var(--line);text-align:right;font-weight:400}th:first-child{text-align:left}thead th{color:var(--muted);font-size:15px}
.warn{width:fit-content;padding:10px 16px;border-radius:12px;background:#ffdcd4;color:#10261d}summary{margin-top:24px;cursor:pointer;font-weight:600}
</style>`;
  if (exportsOnly) return `${header}<header><div><h1>Search visibility</h1><p>${range(previous)}, then ${range(current)}</p></div></header><main>${visibility}</main></html>`;
  return `${header}<header><div><h1>About ${n(visitors)} ${visitors === 1 ? 'person' : 'people'} visited</h1>
<p><strong>${range(current)}</strong>. ${n(further)} looked at a second page. ${n(total(current, realViews))} page views, ${phone}% of people on a phone.${covered ? ` The ${current.length} days before had ${n(before)} ${before === 1 ? 'person' : 'people'}.` : ''}</p>
<figure>${dates.map(date => {
    const d = days.get(date)!;
    return `<i class="${current.includes(date) ? 'now' : ''}" title="${shortDate(date)}: ${d.requests ? peopleOn(d) + ' people, ' + realViews(d) + ' views' : 'no logs'}" style="height:${100 * peopleOn(d) / peak}%"></i>`;
  }).join('')}</figure><small><span>${range(previous)}</span><span>People a day, ${peak} at most</span><span>${range(current)}</span></small></div></header><main>
${missing ? `<p class="warn">${missing} days have no logged requests, so totals are lower bounds.</p>` : ''}
<p>Another ${n(bots)} ${bots === 1 ? 'visitor' : 'visitors'} called themselves browsers but never loaded the whole page. They’re almost certainly bots, so they aren’t counted as people. Your own visits are counted unless you list your address in <code>.data/my-addresses.txt</code>.</p>
<h2>How far people get</h2>
<div class="card">${bars(steps.map(([label, value]) => [label, value]))}</div>
<p>The first three lines count people. The rest count clicks from browsers that allow it, so they run low. The film starts by itself when someone scrolls to it.</p>
<h2>Interested in a hosted account</h2>
<div class="card"><h3>${people ? `${n(people.length)} on the list` : 'Couldn’t read the list'}</h3><p>${people?.length ? `The newest asked on ${shortDate(people.at(-1)!.asked.slice(0, 10))}. ` : ''}See the addresses with <code>npm run site:interest</code>, or add <code>-- --csv</code> to save them.</p></div>
<h2>Where people come from</h2>
<div class="grid"><div class="card"><h3>What sent them</h3>${cameFrom.length ? bars(cameFrom) : '<p>No visits yet.</p>'}</div>
<div class="card"><h3>Where they are, roughly</h3>${places.length ? bars(places) : '<p>No visits yet.</p>'}</div></div>
<h2>On GitHub</h2>
${github ? `<div class="grid"><div class="card">${bars([['People who looked', sum(github.views, 'uniques')], ['Page views', sum(github.views, 'count')], ['Stars', latest(github.stars) ?? 0], ['Forks', latest(github.forks) ?? 0]])}</div>
<div class="card"><h3>Downloads so far</h3>${downloads.length ? bars(downloads.map(([name, value]) => [name.replace(/[<>&"]/g, ''), value])) : '<p>No releases yet.</p>'}</div></div>
<p>${n(sum(github.clones, 'count'))} clones, but most are this project’s own automated checks. People are added up day by day, so someone who came back counts again. GitHub keeps two weeks, and each run saves what it sees.</p>`
    : '<div class="card"><p>Couldn’t read GitHub. Run <code>gh auth login</code>.</p></div>'}
<p>Personal Memory never reports back, so nobody can count the stores people run. Downloads and prompt copies are the closest signs.</p>
${visibility}
<h2>Every count</h2>
<section class="scroll"><table><thead><tr><th>Count</th><th>${range(previous)}</th><th>${range(current)}</th><th>Change</th></tr></thead><tbody>
<tr><th>People</th>${cells(before, visitors)}</tr>
${metrics.map(key => row(labels[key], d => d[key])).join('')}
<tr><th colspan="4">Page views by referrer</th></tr>
${[...Object.keys(sources), 'Other', 'Unknown / direct'].map(name => row(name, d => d.referrals.get(name) ?? 0)).join('')}
</tbody></table></section>
<h2>Pages</h2>
<section class="scroll"><table><thead><tr><th rowspan="2" scope="col">Page</th><th colspan="2">From search</th><th colspan="2">From AI</th><th colspan="2">All views</th></tr>
<tr>${'<th>Before</th><th>Latest</th>'.repeat(3)}</tr></thead><tbody>
${ranked.map(({ path }) => pageRow(path)).join('')}
</tbody></table></section>
<p>Days are UTC and the newest logs can be an hour or more late. People are browsers told apart by address and type, so one person on two devices counts twice, and an office can count once. The page counts here include bots that pretend to be browsers.</p>
<details><summary>Day by day</summary><section class="scroll"><table><thead><tr><th>UTC date</th><th>People</th>${Object.values(labels).map(label => '<th>' + label + '</th>').join('')}</tr></thead>
<tbody>${dates.map(date => {
    const d = days.get(date)!;
    return '<tr><th>' + date + '</th><td>' + (d.requests ? peopleOn(d) : '—') + '</td>' + metrics.map(key => '<td>' + (d.requests ? d[key] : '—') + '</td>').join('') + '</tr>';
  }).join('')}</tbody></table></section></details></main></html>`;
}
