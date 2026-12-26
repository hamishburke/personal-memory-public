// Films the real dashboard with made-up data: node film/record.mjs <ffmpeg> <out folder> [fps] [from] [to] [stills]
// Needs `npm run dashboard` to have built dashboard/dist once, and Chrome.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as SHOTS from './shots.mjs';
import { start } from './server.mjs';

const [ffmpeg, out, fps = '60', stills] = process.argv.slice(2);
const FPS = Number(fps), PORT = 8940, W = 1600, HEIGHT = 1000;
const HERE = import.meta.dirname;
mkdirSync(out, { recursive: true });
// The stage uses the dashboard's own font files.
const dist = join(HERE, '../dashboard/dist/assets');
const css = readFileSync(join(dist, readdirSync(dist).find((f) => f.endsWith('.css'))), 'utf8');
const fonts = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0].replaceAll(/url\(\.?\/?(?:assets\/)?/g, 'url(/assets/')).join('\n');
const server = await start(PORT);
const profile = mkdtempSync(join(tmpdir(), 'pm-film-'));
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--blink-settings=preferredColorScheme=1', `--window-size=${W},${HEIGHT}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const browser = await new Promise((done) => { let log = ''; chrome.stderr.on('data', (d) => { log += d; const m = log.match(/ws:\/\/\S+/); if (m) done(m[0]); }); });
const host = new URL(browser).host;
const target = (await (await fetch(`http://${host}/json`)).json()).find((t) => t.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((done) => socket.addEventListener('open', done, { once: true }));
let id = 0;
const calls = new Map();
socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); const call = calls.get(m.id); if (call) { calls.delete(m.id); m.error ? call[1](Error(m.error.message)) : call[0](m.result); } });
const send = (method, params = {}) => new Promise((ok, no) => { calls.set(++id, [ok, no]); socket.send(JSON.stringify({ id, method, params })); });
const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
try {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await send('Animation.enable');
  await send('Animation.setPlaybackRate', { playbackRate: 0 });
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/stage` });
  await new Promise((r) => setTimeout(r, 1500));
  await run(`{ const s = document.createElement('style'); s.textContent = ${JSON.stringify(fonts)}; document.head.append(s); }`);
  await run(`window.SHOTS = ${JSON.stringify({ ...SHOTS })}; ${readFileSync(join(HERE, 'stage.js'), 'utf8')}; document.fonts.load('700 50px "Schibsted Grotesk"').then(() => true)`);
  const encoder = stills ? null : spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', fps, '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(out, 'reel.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const wanted = stills?.split(',').map(Number);
  const frames = Math.round(SHOTS.LENGTH * FPS);
  for (let i = 0; i < frames; i++) {
    await run(`film.at(${i / FPS})`);
    const still = wanted?.length && i / FPS >= wanted[0];
    if (!encoder && !still && i) continue;
    const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 96 });
    const image = Buffer.from(data, 'base64');
    if (i === 0) await run(`{ const first = new Image(); first.id = 'first'; first.src = 'data:image/jpeg;base64,${data}'; first.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;opacity:0;z-index:99'; document.body.append(first); first.decode().then(() => true); }`);
    if (still) writeFileSync(join(out, `still-${String(wanted.shift()).padStart(4, '0')}.jpg`), image);
    else if (encoder && !encoder.stdin.write(image)) await new Promise((r) => encoder.stdin.once('drain', r));
  }
  console.log('Missing:', await run('JSON.stringify(film.missing)'));
  if (encoder) { encoder.stdin.end(); await new Promise((r) => encoder.on('close', r)); }
} finally {
  chrome.kill(); server.close(); server.closeAllConnections();
  await new Promise((r) => setTimeout(r, 300));
  rmSync(profile, { recursive: true, force: true });
}
process.exit(0);
