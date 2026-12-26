// Serves the real built dashboard with made-up data, for filming the website's reel. It never touches AWS.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const H = 3600e3;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png' };
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid(ms, n) {
  let id = '';
  for (let i = 0; i < 10; i++) { id = ALPHABET[ms % 32] + id; ms = Math.floor(ms / 32); }
  return id + String(n).padStart(16, '0');
}
// Made up. Each is [statement, evidence].
const KNOWN = {
  preferences: [['Prefers aisle seats on long flights', 'Asked for an aisle seat on two bookings'], ['Likes recipes in metric', 'Asked for grams instead of cups'], ['Prefers short answers with the result first', 'Said so while fixing a script'], ['Uses UK spelling', 'Asked for “colour” in a guide'], ['Wants prices with tax included', 'Asked while comparing laptops'], ['Prefers window blinds to curtains', 'Choosing for the spare room'], ['Reads on paper before bed', 'Asked for book ideas'], ['Likes strong coffee, no sugar', 'Asked how to dial in a grinder'], ['Prefers a list to a long paragraph', 'Asked for bullet points'], ['Books hotels with a kitchen', 'Planning two trips'], ['Dislikes coriander', 'Swapped it out of a recipe'], ['Prefers trains with a table seat', 'Asked for a table twice'], ['Uses dark mode in the evening', 'Setting up a new phone']],
  work: [['Writes TypeScript most days', 'Mentioned while choosing a library'], ['Keeps mornings free of meetings', 'Asked to move a call to the afternoon'], ['Shares notes with the team on Mondays', 'Asked for a Monday reminder'], ['Runs the tests before every commit', 'Said so in a coding session'], ['Reviews pull requests after lunch', 'Planning a day'], ['Uses two-space indentation', 'Corrected a file'], ['Writes the summary before the detail', 'Editing a report'], ['Presents once a month', 'Asked for slides'], ['Prefers plain CSS', 'Turned down a framework'], ['Works in a team of six', 'Planning a workshop'], ['Takes notes in Markdown', 'Asked to convert a document']],
  health: [['Trying to sleep before eleven', 'Asked for a wind-down routine'], ['Has a pollen allergy', 'Asked about spring walks'], ['Stretches after sitting all day', 'Asked for a short routine'], ['Walks at lunchtime', 'Asked for a route'], ['Drinks tea after three, not coffee', 'Asked about sleep'], ['Wears a watch at night', 'Asked about sleep stages'], ['Wants eight thousand steps a day', 'Set a target'], ['Sleeps better in a cool room', 'Asked about fans']],
  training: [['Training for a 10 km run', 'Asked for an eight-week plan'], ['Runs three times a week', 'Said so while planning a week'], ['Lifts on Tuesdays', 'Moved a session'], ['Prefers trail to road', 'Asked for shoes'], ['Rests on Sundays', 'Planning a week'], ['Warms up for ten minutes', 'Asked for drills'], ['Tracks distance in kilometres', 'Asked to convert miles']],
  people: [['Has a sister who lives in Leeds', 'Planning a visit'], ['Plays five-a-side with old workmates', 'Looking for a new pitch'], ['Cooks for four on Sundays', 'Asked to double a recipe'], ['Has a friend who is vegan', 'Planning a dinner'], ['Calls home on Wednesdays', 'Asked for a reminder'], ['Shares a car with a neighbour', 'Asked about insurance']],
  projects: [['Building a bookshelf for the spare room', 'Asked how to hide the screws'], ['Learning the ukulele', 'Asked for easy songs'], ['Growing tomatoes on the balcony', 'Asked about pots'], ['Digitising old photos', 'Asked for scanner settings'], ['Restoring a bicycle', 'Asked about brake cables']],
  goals: [['Saving for a trip to Japan', 'Asked for a monthly budget'], ['Wants to read twenty books this year', 'Asked for a list'], ['Learning basic Japanese', 'Asked for flashcards'], ['Wants to run a half marathon', 'Asked what comes after 10 km']],
  money: [['Budgets by the month', 'Asked for a monthly table'], ['Pays bills on the first', 'Asked for a reminder'], ['Compares prices per kilogram', 'Asked while shopping']],
};
const APPS = ['agent:claude', 'agent:chatgpt', 'agent:Cursor', 'agent:chatgpt', 'agent:claude', 'agent:claude-code', 'agent:claude', 'agent:chatgpt'];

export function start(port) {
  const now = Date.now();
  const facts = [];
  for (const [category, known] of Object.entries(KNOWN)) {
    for (const [i, [statement, evidence]] of known.entries()) {
      const n = facts.length, at = now - (30 + n * 13) * H;
      facts.push({ id: ulid(at, n), category, status: 'active', statement, assertedBy: APPS[(i * 3 + category.length) % APPS.length], updatedAt: new Date(at).toISOString(), provenance: { source: 'chat', evidence, basis: 'stated' } });
    }
  }
  const waiting = (hours, category, assertedBy, statement, evidence) =>
    facts.unshift({ id: ulid(now - hours * H, 900 + facts.length), category, status: 'proposed', statement, assertedBy, updatedAt: new Date(now - hours * H).toISOString(), provenance: { source: 'chat', evidence, basis: 'inferred' } });
  waiting(5, 'preferences', 'agent:chatgpt', 'Always prefers trains to flights', 'Took the train once because it was half the price');
  waiting(2, 'work', 'agent:claude', 'Works from home on Fridays', 'Asked for a Friday delivery');
  let sleepBack = false;
  const day = (i) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Pacific/Auckland' }).format(now - i * 24 * H);
  const source = (name, hours, max, hint = '') => ({ name, newestMs: now - hours * H, ok: hours <= max, maxAgeHours: max, hint });
  const lambda = (name, invocations) => ({ name: 'PersonalMemory-' + name, runtime: 'nodejs24.x', state: 'Active', memory: 512, timeout: 30, codeSize: 9e5, lastModified: new Date(now - 90 * H).toISOString(), invocations, errors: 0, avgDuration: 120 });
  const routes = {
    summary: () => ({ region: 'example', stack: 'example', now: '', outputs: { HostedMcpUrl: 'https://memory.example.com/mcp', McpUrl: 'https://key.example.com/mcp', BucketName: 'example' }, tokens: [{ label: 'claude', scope: 'mcp' }, { label: 'phone', scope: 'ingest' }], lambdas: [lambda('McpFunction', 212), lambda('IngestFunction', 38), lambda('HostedDashboard', 96)], bucket: null, facts: null }),
    facts: () => facts,
    freshness: () => ({ checked: Date.now(), report: '', results: [source('shortcuts-push', 6, 28), source('steps', 6, 36), source('sleep', sleepBack ? 4 : 61, 48, 'No sleep for two nights. Either the watch was off, or the Sleep block in the Shortcut stopped working.'), source('transcripts', .3, 72)] }),
    health: () => ({ days: Array.from({ length: 14 }, (_, i) => ({ day: day(13 - i), steps: i === 4 ? null : 5200 + (i * 2711) % 6400, asleepHours: i === 8 ? null : 6.1 + ((i * 37) % 25) / 10 })), workouts: [{ name: 'Outdoor Run', startMs: now - 20 * H, minutes: 34, distanceKm: 6.12 }, { name: 'Strength Training', startMs: now - 70 * H, minutes: 52, distanceKm: null }] }),
  };
  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (path === '/film/sleep-arrives') { sleepBack = true; return json(200, {}); }
    if (path === '/api/action') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { id, action, statement } = JSON.parse(body);
      const fact = facts.find((f) => f.id === id);
      if (action === 'edit') fact.statement = statement;
      fact.status = action === 'reject' ? 'rejected' : 'active';
      fact.updatedAt = new Date().toISOString();
      return json(200, { ok: true });
    }
    if (path.startsWith('/api/')) { const route = routes[path.slice(5)]; return route ? json(200, route()) : json(503, { error: 'Not in this film' }); }
    const file = path === '/stage' ? join(ROOT, 'film/stage.html') : join(ROOT, 'dashboard/dist', normalize(path === '/' ? '/index.html' : path));
    try { const body = await readFile(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }); res.end(body); }
    catch { res.writeHead(404); res.end(); }
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
}
