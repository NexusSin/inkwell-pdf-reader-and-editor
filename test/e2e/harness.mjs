// A small end-to-end harness: serves src/ (plus test fixtures) over HTTP, starts headless Chrome and drives it
// through the DevTools protocol. Tests call ev() to run code in the page and waitFor() to wait on a condition.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { MODEL_CACHE, readManifest, unzstd } from '../../scripts/translation.mjs';
const installedFonts = createRequire(import.meta.url)('../../electron/fonts.js');   // the desktop app's font lookup

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, '..', '..');
export const OUT = join(here, 'out');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
export const sleep = ms => new Promise(r => setTimeout(r, ms));
// The desktop app's Content-Security-Policy (docs/ARCHITECTURE.md), sent with everything under /app/.
export const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";
// ...and its cross-origin isolation headers (electron/protocol.js), which let the voice model use several threads.
export const ISOLATION = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };
// Every page the tests open counts as having answered the first-run name question, and records CSP violations.
const WATCH_CSP = "try { localStorage.setItem('inkwell.askedName', 'true'); } catch {} window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || '') + ' ' + (e.sourceFile || '') + ':' + (e.lineNumber || '')));";

// A translation model's file as the desktop app keeps it, unpacked, from the copy Mozilla serves in the model cache
// (scripts/translation.mjs, fetchModelPair). null when the cache does not hold it.
const unpacked = new Map();
function modelFile(pair, type) {
  const f = readManifest().pairs[pair]?.files.find(x => x.type === type);
  const file = f && join(MODEL_CACHE, f.sha256);
  if (!file || !existsSync(file)) return null;
  if (!unpacked.has(file)) unpacked.set(file, unzstd(readFileSync(file)));
  return unpacked.get(file);
}

// A spelling dictionary's .aff or .dic, from its package in the model cache (scripts/translation.mjs, fetchDictionary),
// checked as the desktop app checks it (electron/spell-files.js). null when the cache does not hold it.
const spellFiles = createRequire(import.meta.url)('../../electron/spell-files.js');
const DICTS = JSON.parse(readFileSync(join(here, '..', '..', 'electron', 'spell-dictionaries.json'), 'utf8'));
function dictFile(lang, kind) {
  const d = DICTS.langs[lang], file = d && join(MODEL_CACHE, d.sha256);
  if (!file || !existsSync(file)) return null;
  try { return spellFiles.dictionaryFiles(readFileSync(file), d)[kind]; } catch { return null; }
}

// /app/* is src/, /fixtures/* is test/e2e/fixtures/, /models/<pair>/<type> a translation model's file (modelFile),
// /sysfonts/<PostScript name> an installed font, as the desktop app finds it (electron/fonts.js). Requests cannot leave
// those folders.
function serve(port) {
  const roots = { app: join(ROOT, 'src'), fixtures: join(here, 'fixtures') };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const [, top, ...rest] = url.pathname.split('/');
    if (top === 'sysfonts') {
      let name = ''; try { name = decodeURIComponent(rest.join('/')); } catch { /* a malformed escape: no such font */ }
      installedFonts.find(name, { truetype: url.searchParams.get('tt') === '1' }).then(f => { res.writeHead(f ? 200 : 404, f ? { 'content-type': 'font/otf', 'x-font-name': f.name, 'cache-control': 'no-store' } : {}); res.end(f ? Buffer.from(f.bytes) : undefined); }, () => { res.writeHead(404); res.end(); });
      return;
    }
    // /dicts/<lang>/aff and /dicts/<lang>/dic: a spelling dictionary's files, from its package in the model cache
    if (top === 'dicts') {
      const body = rest.length === 2 && /^(aff|dic)$/.test(rest[1]) ? dictFile(decodeURIComponent(rest[0]), rest[1]) : null;
      res.writeHead(body ? 200 : 404, body ? { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } : {});
      res.end(body || undefined);
      return;
    }
    if (top === 'models') {
      const body = rest.length === 2 ? modelFile(decodeURIComponent(rest[0]), rest[1]) : null;
      res.writeHead(body ? 200 : 404, body ? { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } : {});
      res.end(body || undefined);
      return;
    }
    const base = roots[top];
    const file = base && normalize(join(base, ...rest.map(decodeURIComponent)));
    if (!file || !file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store', ...(top === 'app' ? { 'content-security-policy': CSP, ...ISOLATION } : {}) });
    res.end(readFileSync(file));
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const b of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) if (spawnSync('which', [b]).status === 0) return b;
  throw new Error('No Chrome or Chromium found. Set CHROME to the browser binary.');
}

// INKWELL_E2E_PORT / INKWELL_E2E_CDP_PORT move the test server and Chrome's debugging port, so two checkouts can test at once.
export async function launch({ port = +process.env.INKWELL_E2E_PORT || 8766, cdpPort = +process.env.INKWELL_E2E_CDP_PORT || 9336 } = {}) {
  mkdirSync(OUT, { recursive: true });
  const server = await serve(port);
  const chrome = spawn(findChrome(), ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${join(OUT, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let list;
  for (let i = 0; i < 80 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json(); } catch { await sleep(250); } }
  if (!list) { chrome.kill(); server.close(); throw new Error('Chrome did not start.'); }
  const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' '));
  };
  await new Promise(r => { ws.onopen = r; });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, ms = 30000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { try { if (await ev(expr)) return Date.now() - t0; } catch (e) { last = e; } await sleep(100); }
    throw new Error('timeout waiting for: ' + expr + (last ? ` (last error: ${last.message})` : ''));
  };
  let initScript = null;
  const open = async (page, { before } = {}) => {
    errors.length = 0;
    if (initScript) { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: initScript }); initScript = null; }
    initScript = (await send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_CSP + '\n' + (before || '') })).identifier;
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/${page}` });
    await sleep(300);
  };
  const screenshot = async (name, clip) => { const r = await send('Page.captureScreenshot', clip ? { clip: { ...clip, scale: 1 } } : {}); writeFileSync(join(OUT, name + '.png'), Buffer.from(r.data, 'base64')); };
  const printToPdf = async (name, opts = {}) => { const r = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, paperWidth: 8.27, paperHeight: 11.69, ...opts }); writeFileSync(join(OUT, name + '.pdf'), Buffer.from(r.data, 'base64')); };
  const close = () => { try { ws.close(); } catch {} chrome.kill(); server.close(); };
  return { send, ev, waitFor, open, screenshot, printToPdf, errors, close, port };
}

// Collects results; each suite exports `async function run(b, t)` and calls t.ok(name, cond, detail).
export function reporter() {
  const rows = [];
  return {
    rows,
    ok(name, cond, detail = '') { rows.push({ name, pass: !!cond, detail }); },
    print() {
      for (const r of rows) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  ' + r.detail : ''}`);
      const failed = rows.filter(r => !r.pass).length;
      console.log(`\n${rows.length - failed} passed, ${failed} failed`);
      return failed;
    },
  };
}
