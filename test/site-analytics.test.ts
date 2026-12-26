import { tempDir } from './helpers.ts';
import { daily, discovery } from '../scripts/discovery.ts';
import { mergeGithub } from '../scripts/site-extras.ts';
import { expect, test } from 'vitest';
import { day, ingest, report } from '../scripts/site-metrics.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('separates browser referrals, crawlers and actions without exposing logged data', () => {
  const d = day();
  const days = new Map([['2026-01-01', day()], ['2026-01-02', d]]);
  const log = ['#Fields: date cs-method cs-uri-stem sc-status cs(User-Agent) cs(Referer) cs-uri-query',
    '/ 200 Mozilla https://www.google.com/search?q=private -',
    '/docs/set-up.html 304 Mozilla https%3A%2F%2Fgemini.google.com%2Fprivate -',
    '/ 200 Mozilla https://chatgpt.com/ -',
    '/ 200 Mozilla https://chatgpt.com.example.org/ -',
    '/ 200 Mozilla%20GPTBot - -', '/ 200 Googlebot - -', '/ 200 OtherBot - -',
    '/ 404 Mozilla - -', '/action.txt 200 Mozilla - event=copy',
    '/action.txt 200 Mozilla%20OtherBot - event=copy', '/action.txt 200 Mozilla%20HeadlessChrome - event=setup',
    '/action.txt 200 Mozilla%20Claude-User - event=github', '/action.txt 200 curl - event=github',
    '/action.txt 200 Mozilla - event=private', '/logo.svg 200 Mozilla - event=setup',
  ].map((line, i) => i ? '2026-01-02\tGET\t' + line.replaceAll(' ', '\t') : line).join('\n');
  ingest(days, log);
  expect(d).toMatchObject({ views: 4, docs: 1, home: 3, ai: 2, search: 1, searchBots: 1, aiBots: 1, copy: 1, setup: 0, github: 0 });
  const html = report(days);
  expect(html).toContain('AI referrals</th><td>0</td><td>2</td><td>+2');
  expect(html).not.toMatch(/private|example.org/);
  expect(html).toContain('no logged requests');
});

test('only a successful copy emits an anonymous copy event and privacy signals suppress it', async () => {
  const events: unknown[] = [];
  let copy!: () => Promise<void>;
  const navigator = { globalPrivacyControl: false, clipboard: { writeText: async () => {} } };
  const button = {
    dataset: { copy: 'setup-prompt' }, querySelector: () => ({ textContent: 'Copy prompt' }),
    addEventListener: (_: string, handler: typeof copy) => { copy = handler; },
  };
  const form = { querySelectorAll: () => [], addEventListener() {} };
  const document = {
    querySelectorAll: (selector: string) => selector === '[data-copy]' ? [button] : [],
    querySelector: () => null,
    getElementById: (id: string) => id === 'worksheet' ? form : id === 'setup-prompt' ? { textContent: 'private' } : null,
  };
  runInNewContext(readFileSync('site/site.js', 'utf8'), {
    document, navigator, setTimeout() {}, clearTimeout() {},
    window: { addEventListener() {}, getSelection: () => ({ selectAllChildren() {} }) },
    fetch: async (...args: unknown[]) => { events.push(args); },
  });
  await copy();
  navigator.globalPrivacyControl = true;
  await copy();
  navigator.globalPrivacyControl = false;
  navigator.clipboard.writeText = async () => { throw new Error(); };
  await copy();
  expect(events).toEqual([['/action.txt?event=copy', {
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
  }]]);
});

test('compares search and AI visits by canonical sitemap path without disclosing arbitrary URLs', () => {
  const days = new Map([['2026-01-01', day()], ['2026-01-02', day()]]);
  const header = '#Fields: date cs-method cs-uri-stem sc-status cs(User-Agent) cs(Referer) cs-uri-query';
  ingest(days, [header, ...[
    '2026-01-01 GET /docs/set-up 200 Mozilla https://www.google.com/ -',
    '2026-01-02 GET /docs/set-up.html 200 Mozilla - utm_source=chatgpt.com',
    '2026-01-02 GET /docs/set-up 200 Mozilla https://www.bing.com/ utm_source=chatgpt.com',
    '2026-01-02 GET /docs/set-up.html 200 GPTBot - utm_source=chatgpt.com',
    '2026-01-02 GET /docs/private-example.html 200 Mozilla - -',
  ].map(line => line.replaceAll(' ', '\t'))].join('\n'));
  const html = report(days);
  expect(html).toContain('/docs/set-up.html</th><td>1</td><td><b>1</b></td><td>0</td><td><b>1</b></td><td>1</td><td><b>2</b></td>');
  expect(html).not.toContain('private-example');
});


test('keeps missing days distinct from zero and calculates CTR from totals', () => {
  const dir = tempDir();
  writeFileSync(dir + '/google.csv', '\uFEFFDate,Clicks,Impressions,CTR\r\n2026-01-04,2,"1,000",0.2%\r\n2026-01-03,1,200,0.5%\r\n2026-01-02,0,0,0%');
  writeFileSync(dir + '/bing-ai.csv', 'Date,Citations,URL\n2026-01-03,9,<private>');
  const html = discovery(['2026-01-01','2026-01-02','2026-01-03','2026-01-04'],dir);
  expect(html).toContain('0.25%');
  expect(html).toContain('Partial coverage');
  expect(html).toContain('Citations</th><td>—</td><td>9</td>');
  expect(html).not.toContain('<private>');
  for (const input of ['2026-02-30,1', '2026-01-01,-2', '2026-01-01,0\n2026-01-01,4'])
    expect(() => daily('Date,Clicks\n' + input, ['Clicks'])).toThrow();
});

test('counts people whose browser loaded the page, not bots posing as browsers, and never shows an address', () => {
  const days = new Map([['2026-01-01', day()], ['2026-01-02', day()]]);
  const fields = '#Fields: date cs-method cs-uri-stem sc-status cs(User-Agent) cs(Referer) cs-uri-query c-ip x-edge-location';
  ingest(days, [fields, ...[
    '2026-01-02 GET / 200 Mozilla%20iPhone - - 192.0.2.1 AKL50-P1', '2026-01-02 GET /site.js 200 Mozilla%20iPhone - - 192.0.2.1 AKL50-P1',
    '2026-01-02 GET /setup.html 200 Mozilla%20iPhone https://memory.hamishburke.com/ - 192.0.2.1 AKL50-P1',
    '2026-01-02 GET / 200 Mozilla%20Mac https://www.google.com/ - 192.0.2.2 FRA60-P2', '2026-01-02 GET /site.js 304 Mozilla%20Mac - - 192.0.2.2 FRA60-P2',
    '2026-01-02 GET / 200 Mozilla%20Mac - - 192.0.2.3 SIN2-P1',
    '2026-01-02 GET / 200 Mozilla%20Mac - - 192.0.2.4 SIN2-P1', '2026-01-02 GET /site.js 200 Mozilla%20Mac - - 192.0.2.4 SIN2-P1',
    '2026-01-02 GET /action.txt 200 Mozilla%20Mac - event=interest 192.0.2.2 FRA60-P2',
  ].map(line => line.replaceAll(' ', '\t'))].join('\n'), new Set(['192.0.2.4']));
  const html = report(days, '', false, { people: [{ email: 'someone@example.com', asked: '2026-01-02T00:00:00.000Z' }] });
  expect(html).toContain('About 2 people visited');
  expect(html).toContain('1 looked at a second page. 3 page views, 50% of people on a phone');
  expect(html).toContain('Another 1 visitor called themselves browsers');
  expect(html).toContain('New Zealand');
  expect(html).not.toContain('Singapore');
  expect(html).toContain('1 on the list');
  expect(html).toContain('Asked about hosted accounts</th><td>0</td><td>1</td>');
  expect(html).not.toMatch(/192\.0\.2|someone@/);
});

test('keeps GitHub days that GitHub has since forgotten', () => {
  const seen = (timestamp: string) => ({
    repo: { stargazers_count: 3, forks_count: 1 }, views: { views: [{ timestamp, count: 5, uniques: 2 }] }, clones: { clones: [] },
    releases: [{ tag_name: 'v1', assets: [{ name: 'a.zip', download_count: 4 }] }],
  });
  const first = mergeGithub({ views: {}, clones: {}, downloads: {}, stars: {}, forks: {} }, '2026-01-02', seen('2026-01-01T00:00:00Z'));
  const later = mergeGithub(first, '2026-02-02', seen('2026-02-01T00:00:00Z'));
  expect(Object.keys(later.views)).toEqual(['2026-01-01', '2026-02-01']);
  expect(later.downloads['2026-02-02']).toEqual({ 'v1/a.zip': 4 });
});
