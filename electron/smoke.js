'use strict';
// Smoke test for the desktop shell (INKWELL_SMOKE_TEST=1 or --smoke-test; `npm run smoke`). It never shows a
// window: it loads the page hidden, waits for the sample document to render, then checks the app:// protocol,
// the CSP, the read-aloud voice and text recognition, the bridge and the save path. main.js points userData at a temp folder first. Exit code 0 or 1.
const { app, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const appProtocol = require('./protocol');
const appMenu = require('./menu');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const CANVAS_JS = "document.querySelectorAll('#pages .page canvas').length > 0";

// A one-page PDF with a correct xref table, written by hand so the test needs no PDF library.
function tinyPdf(note = 'smoke') {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>`,
  ];
  const stream = `% ${note}\n0 0 1 rg 20 20 160 160 re f\n`;
  objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Runs before the first window: a PDF on disk, and a recent list holding it plus one file that doesn't exist.
function prepare(dir) {
  const docs = path.join(dir, 'docs');
  fs.mkdirSync(docs, { recursive: true });
  const pdf = path.join(docs, 'smoke test.pdf');
  fs.writeFileSync(pdf, tinyPdf());
  const gone = path.join(docs, 'deleted.pdf');
  fs.writeFileSync(path.join(dir, 'recent.json'), JSON.stringify({ files: [pdf, gone] }));
  return { docs, pdf, gone };
}

// Installed as soon as the DOM exists. The buffered ReportingObserver also returns violations from before then.
const INJECT = `(() => {
  if (window.__inkwellSmoke) return true;
  const s = window.__inkwellSmoke = { csp: [], closeRequested: 0 };
  document.addEventListener('securitypolicyviolation', e =>
    s.csp.push('event: ' + e.effectiveDirective + ' blocked ' + (e.blockedURI || 'inline') + ' at ' + e.sourceFile + ':' + e.lineNumber));
  try {
    new ReportingObserver(reports => { for (const r of reports) s.csp.push('report: ' + r.body.effectiveDirective + ' blocked ' + (r.body.blockedURL || 'inline') + ' at ' + r.body.sourceFile + ':' + r.body.lineNumber); },
      { types: ['csp-violation'], buffered: true }).observe();
  } catch (e) { s.csp.push('ReportingObserver unavailable: ' + e.message); }
  return true;
})()`;

const BRIDGE_FUNCTIONS = ['ready', 'onOpenFiles', 'openDialog', 'openInNewWindow', 'setHasDocument', 'fileIdForDrop', 'save', 'exportFile',
  'setDirty', 'onCloseRequested', 'close', 'print', 'onMenu', 'printers', 'printTo', 'menuModel', 'menuPick', 'titleBar'];

// Paths that must not get out of src/. Chromium folds plain "..", so these use encoded separators.
const ESCAPES = ['/..%2fpackage.json', '/vendor/..%2f..%2fpackage.json', '/%2e%2e%2fpackage.json', '/vendor%2f..%2f..%2fpackage.json',
  '/..%5cpackage.json', '/vendor%5c..%5c..%5cpackage.json', '/..%2felectron%2fmain.js', '/../electron/main.js', '/%2e%2e/package.json',
  '/C:%5cWindows%5cwin.ini', '/vendor/', '/.git/config', '/index.html%00.png'];

async function run({ win, fixtures, internals, timeoutMs = 180000 }) {
  const results = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { results.push({ name, pass: !!cond, detail }); };
  const wc = win.webContents;
  const consoleCsp = [];
  const consoleErrors = [];
  const loadFailures = [];

  wc.on('console-message', (details, ...legacy) => {
    const message = details?.message ?? legacy[1] ?? '';
    const level = details?.level ?? legacy[0];
    if (/Content Security Policy|Content-Security-Policy/i.test(message)) consoleCsp.push(message);
    else if (level === 'error' || level === 3) consoleErrors.push(message);
  });
  wc.on('did-fail-load', (_e, code, desc, url) => loadFailures.push(`${code} ${desc} ${url}`));
  wc.on('preload-error', (_e, p, err) => loadFailures.push(`preload ${p}: ${err?.message}`));
  wc.on('render-process-gone', (_e, d) => loadFailures.push(`renderer gone: ${d.reason}`));
  wc.on('dom-ready', () => { wc.executeJavaScript(INJECT).catch(err => loadFailures.push(`inject: ${err.message}`)); });

  const page = (code) => wc.executeJavaScript(`(async () => { ${code} })()`, true);
  const waitFor = async (fn, ms, step = 100) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await fn()) return Date.now() - t0; } catch {}
      await sleep(step);
    }
    return -1;
  };

  const work = (async () => {
    // 1. The page loads from app://inkwell and renders the sample document.
    const loaded = await waitFor(async () => !wc.isLoading() && wc.getURL().startsWith(appProtocol.ORIGIN), 30000);
    ok('page loads from app://inkwell/index.html', loaded >= 0 && !loadFailures.length, loadFailures.join('; '));
    await page('return true').then(() => wc.executeJavaScript(INJECT));
    // The desktop page opens on a home screen when it was given no file; its "Try the sample" button
    // generates the sample with pdf-lib and renders it with pdf.js, which is what this waits for.
    const CANVAS = CANVAS_JS;
    await waitFor(() => page(`if (${CANVAS}) return true;
      const b = [...document.querySelectorAll('button')].find(b => /sample/i.test(b.textContent));
      if (b) { b.click(); return true; } return false;`), 10000, 200);
    const rendered = await waitFor(() => page(`return ${CANVAS}`), 30000, 200);
    ok('sample document renders (#pages .page canvas)', rendered >= 0, rendered < 0 ? 'no canvas after 30 s' : `${rendered} ms`);

    // 2. The bridge: shape, no Node in the page.
    const shape = await page(`
      const n = window.inkwellNative;
      if (!n) return { exists: false };
      return { exists: true, ready: typeof n.ready, platform: n.platform, version: n.version,
        fns: ${JSON.stringify(BRIDGE_FUNCTIONS)}.filter(k => typeof n[k] !== 'function'),
        recent: ['list', 'open', 'clear'].filter(k => typeof n.recent?.[k] !== 'function'),
        node: [typeof require, typeof process, typeof module, typeof Buffer].filter(t => t !== 'undefined').length };`);
    ok("typeof window.inkwellNative.ready === 'function'", shape.exists && shape.ready === 'function', JSON.stringify(shape));
    ok('bridge has every contract method', shape.exists && !shape.fns.length && !shape.recent.length, `missing: ${[...(shape.fns || []), ...(shape.recent || [])].join(', ')}`);
    ok('bridge platform and version', shape.platform === process.platform && shape.version === app.getVersion(), `${shape.platform} ${shape.version}`);
    ok('page has no Node globals', shape.node === 0);

    // 2b. The page's title bar: the native menu reaches it as data, a made-up item is refused, and on Linux and
    // Windows the page draws the title bar, with the system's window buttons in its colours.
    const menu = await page(`
      const m = await window.inkwellNative.menuModel();
      let bad = ''; try { await window.inkwellNative.menuPick('99.99'); } catch (e) { bad = String(e.message || e); }
      let colours = false; try { colours = await window.inkwellNative.titleBar({ color: '#FAFBFD', symbolColor: '#161A24' }); } catch (e) { colours = String(e.message || e); }
      return { tops: m.map(x => x.label), file: (m[0]?.items || []).filter(x => x.id).map(x => x.label).slice(0, 3), bad, colours,
        own: document.documentElement.classList.contains('native-chrome'), bar: document.querySelectorAll('#menubar button').length };`);
    ok('title bar: the native menu reaches the page', process.platform === 'darwin' || (menu.tops.join('|') === 'File|Edit|View|Document|Window|Help' && menu.file.length === 3), JSON.stringify(menu));
    ok('title bar: a made-up menu item is refused', /not available|Bad menu/.test(menu.bad), menu.bad);
    ok('title bar: drawn by the page, the window buttons in its colours', process.platform === 'darwin' || (menu.own && menu.colours === true && menu.bar === menu.tops.length), JSON.stringify(menu));

    // 3. Forged fileIds are refused, without a dialog.
    const forged = await page(`
      const n = window.inkwellNative, bytes = new Uint8Array([37, 80, 68, 70, 45]);
      const save = await n.save({ bytes, fileId: 'forged-' + crypto.randomUUID(), suggestedName: 'x.pdf', saveAs: false });
      const saveAs = await n.save({ bytes, fileId: '../../etc/passwd', suggestedName: 'x.pdf', saveAs: true });
      const exp = await n.exportFile({ bytes, suggestedName: 'x.txt', fileId: 'forged' });
      const bad = await n.save({ bytes: 'not bytes', suggestedName: 'x.pdf', saveAs: false });
      let recentOpen; try { await n.recent.open('forged'); recentOpen = 'resolved'; } catch (e) { recentOpen = 'rejected: ' + e.message; }
      const drop = n.fileIdForDrop(new File([bytes], 'x.pdf', { type: 'application/pdf' }));
      return { save, saveAs, exp, bad, recentOpen, drop };`);
    ok('save() refuses a forged fileId', forged.save?.status === 'error', JSON.stringify(forged.save));
    ok('save({saveAs: true}) refuses a forged fileId', forged.saveAs?.status === 'error', JSON.stringify(forged.saveAs));
    ok('exportFile() refuses a fileId', forged.exp?.status === 'error', JSON.stringify(forged.exp));
    ok('save() refuses bytes that are not a Uint8Array', forged.bad?.status === 'error', JSON.stringify(forged.bad));
    ok('recent.open() rejects a forged fileId', String(forged.recentOpen).startsWith('rejected'), forged.recentOpen);
    ok('fileIdForDrop() gives null for a File not from disk', forged.drop === null, String(forged.drop));

    // 4. The protocol: types, CSP header, and nothing outside src/.
    const http = await page(`
      const get = async u => { try { const r = await fetch(u); return { s: r.status, t: r.headers.get('content-type'), c: r.headers.get('content-security-policy') }; } catch (e) { return { s: 'error ' + e.message }; } };
      const out = { index: await get('/index.html'), root: await get('/'), worker: await get('/vendor/pdfjs/pdf.worker.min.mjs'),
        css: await get('/styles.css'), missing: await get('/nope.js'), escapes: {} };
      for (const p of ${JSON.stringify(ESCAPES)}) out.escapes[p] = (await get(p)).s;
      return out;`);
    ok('index.html is text/html with the CSP header', http.index.s === 200 && /^text\/html/.test(http.index.t) && http.index.c === appProtocol.CSP, JSON.stringify(http.index));
    ok('/ serves index.html', http.root.s === 200 && /^text\/html/.test(http.root.t));
    ok('pdf.js worker is text/javascript', http.worker.s === 200 && /^text\/javascript/.test(http.worker.t), JSON.stringify(http.worker));
    ok('styles.css is text/css', http.css.s === 200 && /^text\/css/.test(http.css.t));
    ok('404 responses carry the CSP header too', http.missing.s === 404 && http.missing.c === appProtocol.CSP);
    const leaks = Object.entries(http.escapes).filter(([, s]) => s !== 404);
    ok(`paths outside src/ return 404 (${ESCAPES.length} tried)`, !leaks.length, JSON.stringify(leaks));
    let otherHost;
    try { otherHost = (await net.fetch('app://evil/index.html')).status; } catch (err) { otherHost = err.message; }
    ok('another app:// host is refused', otherHost === 404 || /ERR_BLOCKED_BY_CLIENT/.test(otherHost), String(otherHost));
    const unit = ['app://inkwell/a%2f..%2f..%2fpackage.json', 'app://inkwell/x%5c..%5c..%5cpackage.json', 'app://inkwell/a%00b', 'app://inkwell//etc/passwd',
      'app://user:pw@inkwell/index.html', 'file:///etc/passwd'].filter(u => appProtocol.resolveRequestPath(u) !== null);
    ok('resolveRequestPath() rejects crafted URLs', !unit.length, unit.join(' '));

    // 4b. The read-aloud voice and text recognition run from the files inside the app (app.asar when packaged), with
    // no network: the session refuses anything that is not app://, data: or blob:.
    const iso = await page(`const r = await fetch('/index.html'); return { isolated: crossOriginIsolated, coop: r.headers.get('cross-origin-opener-policy'), coep: r.headers.get('cross-origin-embedder-policy'),
      wasm: (await fetch('/vendor/kokoro/js/ort-wasm-simd-threaded.jsep.wasm', { method: 'HEAD' })).headers.get('content-type'), models: await (await fetch('/vendor/models.json')).json() };`);
    ok('the page is cross-origin isolated (COOP and COEP on app://)', iso.isolated === true && iso.coop === 'same-origin' && iso.coep === 'require-corp', JSON.stringify(iso));
    ok('the voice model and text recognition ship with the app', iso.wasm === 'application/wasm' && iso.models?.voice?.voices?.includes('af_heart') && iso.models?.ocr?.langs?.includes('eng'), JSON.stringify(iso));
    const voice = await page(`return await new Promise(res => {
      const w = new Worker('./voice-worker.js', { type: 'module' }), t0 = performance.now();
      const done = v => { w.terminate(); res(v); };
      w.onerror = e => done({ error: 'worker: ' + e.message });
      w.onmessage = ({ data }) => {
        if (data.type === 'ready') w.postMessage({ type: 'speak', id: 1, text: 'Hello from Inkwell.', voice: 'af_heart', speed: 1 });
        else if (data.type === 'audio') { let nz = 0; for (const v of data.samples) if (v !== 0) nz++; done({ seconds: data.samples.length / data.rate, nz: nz / data.samples.length, ms: Math.round(performance.now() - t0) }); }
        else done({ error: data.message });
      };
      w.postMessage({ type: 'load', threads: 2 });
      setTimeout(() => done({ error: 'no audio after 60 s' }), 60000);
    });`);
    ok('the natural voice speaks a sentence offline (Kokoro)', !voice.error && voice.seconds > 0.6 && voice.seconds < 4 && voice.nz > 0.9, JSON.stringify(voice));
    const ocr = await page(`const c = document.createElement('canvas'); c.width = 1200; c.height = 240; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#111'; g.font = '56px sans-serif'; g.fillText('Inkwell reads scanned pages', 40, 140);
      const T = (await import('./vendor/tesseract/tesseract.esm.min.js')).default, t0 = performance.now();
      const w = await T.createWorker(['eng'], 1, { workerPath: './vendor/tesseract/worker.min.js', corePath: './vendor/tesseract/core/', langPath: './vendor/tesseract/lang', workerBlobURL: false, cacheMethod: 'none' });
      try { const { data } = await w.recognize(await new Promise(r => c.toBlob(r, 'image/png'))); return { text: data.text.trim(), ms: Math.round(performance.now() - t0) }; }
      finally { await w.terminate(); }`).catch(err => ({ error: err.message }));
    ok('text recognition reads a line offline (tesseract.js)', ocr.text === 'Inkwell reads scanned pages', JSON.stringify(ocr));

    // 5. window.open never opens a window; http: and file: links aren't even offered to the browser.
    const before = internals.wins.size;
    const opened = await page(`return [window.open('http://example.com/'), window.open('file:///etc/passwd'), window.open('https://example.com/')].map(w => w === null);`);
    await sleep(300);
    ok('window.open() is denied', opened.every(Boolean) && internals.wins.size === before, JSON.stringify(opened));
    const perm = await page(`try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch (e) { return 'error ' + e.message; }`);
    ok('permissions other than fullscreen are denied', perm === 'denied', perm);

    // 6. Recent files, then saves over a file on disk. A file reopened from the recent list wasn't given to this
    // window, so the first in-place save asks; the smoke test answers for the person (no dialog is ever shown).
    const asks = [];
    let answer = false;
    internals.setConfirmOverwrite(async (_w, target) => { asks.push(path.basename(target)); return answer; });
    const recent = await page(`
      const n = window.inkwellNative, list = await n.recent.list();
      if (list.length !== 1) return { list };
      const f = await n.recent.open(list[0].fileId);
      window.__inkwellEdited = new Uint8Array(f.bytes.length + 12); window.__inkwellEdited.set(f.bytes);
      window.__inkwellEdited.set(new TextEncoder().encode('%inkwell-ok\\n'), f.bytes.length);
      return { list, name: f.name, isBytes: f.bytes instanceof Uint8Array, len: f.bytes.length };`);
    ok('recent.list() drops files that no longer exist', recent.list?.length === 1 && recent.list[0].name === path.basename(fixtures.pdf), JSON.stringify(recent.list));
    ok('recent.open() returns the bytes as a Uint8Array', recent.isBytes && recent.len === fs.statSync(fixtures.pdf).size, JSON.stringify({ name: recent.name, len: recent.len }));
    const id = recent.list?.[0]?.fileId;
    const saveOver = () => page(`return window.inkwellNative.save({ bytes: window.__inkwellEdited, fileId: ${JSON.stringify(id)}, suggestedName: 'ignored.pdf', saveAs: false });`);
    const before6 = fs.readFileSync(fixtures.pdf, 'latin1');
    const refused = await saveOver();
    ok('saving over a recent file asks first; Cancel leaves it untouched', refused?.status === 'canceled' && asks.length === 1
      && fs.readFileSync(fixtures.pdf, 'latin1') === before6, JSON.stringify({ refused, asks }));
    answer = true;
    const saved = await saveOver();
    const onDisk = fs.readFileSync(fixtures.pdf, 'latin1');
    ok('after Save in that box, save() overwrites the file', saved?.status === 'saved' && saved.fileId === id && asks.length === 2 && onDisk.endsWith('%inkwell-ok\n'), JSON.stringify(saved));
    const again = await saveOver();
    ok('later saves of that file in the same window don\'t ask again', again?.status === 'saved' && asks.length === 2, JSON.stringify({ again, asks }));
    answer = false;
    const leftovers = fs.readdirSync(fixtures.docs).filter(f => f.includes('inkwell-tmp'));
    ok('save leaves no temp files behind', !leftovers.length, leftovers.join(', '));
    const recentJson = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'recent.json'), 'utf8'));
    ok('recent.json is pruned', recentJson.files.length === 1 && recentJson.files[0] === fixtures.pdf, JSON.stringify(recentJson));

    // 7. The menu offers every command in the contract.
    const offered = appMenu.commandsIn({ ...internals.menuOptions(), recent: [{ fileId: 'f', name: 'a.pdf', folder: '/' }] });
    const missing = [...appMenu.COMMANDS, 'clear-recent', 'recent:f'].filter(c => !offered.has(c));
    ok('menu covers every command', !missing.length, missing.join(', '));
    const doc = path.join(__dirname, '..', 'docs', 'ARCHITECTURE.md');
    if (fs.existsSync(doc)) {
      const section = fs.readFileSync(doc, 'utf8').split('### Menu commands')[1]?.split('`recent:')[0] ?? '';
      const listed = [...section.matchAll(/`([a-z][a-z-]*)`/g)].map(m => m[1]);
      const drift = [...listed.filter(c => !appMenu.COMMANDS.includes(c)), ...appMenu.COMMANDS.filter(c => !listed.includes(c))];
      ok('menu command list matches docs/ARCHITECTURE.md', listed.length > 30 && !drift.length, drift.join(', '));
    }

    // 8. openInNewWindow: a second hidden window that gets the file from its ready().
    const fid = recent.list?.[0]?.fileId;
    if (fid) {
      await page(`window.inkwellNative.openInNewWindow(${JSON.stringify(fid)}); return true;`);
      const appeared = await waitFor(() => internals.wins.size === before + 1, 5000);
      ok('openInNewWindow() opens a window', appeared >= 0);
      const second = [...internals.wins.values()].find(s => s.win !== win);
      if (second) {
        const asked = await waitFor(() => second.readyCalled, 20000);
        ok('the new window asks for its file through ready()', asked >= 0 && second.pending.length === 0);
        const shown = await waitFor(() => second.win.webContents.executeJavaScript(CANVAS_JS), 30000, 200);
        ok('the new window renders the file it was given', shown >= 0);
        const asksBefore = asks.length;
        const own = await second.win.webContents.executeJavaScript(`window.inkwellNative.save({ bytes: new Uint8Array(${JSON.stringify([...fs.readFileSync(fixtures.pdf)])}), fileId: ${JSON.stringify(fid)}, suggestedName: 'x.pdf', saveAs: false })`, true);
        ok('a window saves the file it was given without asking', own?.status === 'saved' && asks.length === asksBefore, JSON.stringify(own));
        second.win.destroy();
      }
    }

    // 9. No CSP violations anywhere.
    await sleep(300);
    const pageCsp = await page('return window.__inkwellSmoke.csp');
    const csp = [...new Set([...pageCsp, ...consoleCsp])];
    ok('no CSP violations', !csp.length, csp.join('\n      '));
    // ...and the listener does see one: an inline style attribute, which style-src 'self' forbids.
    const caught = await page(`const n = window.__inkwellSmoke.csp.length; const d = document.createElement('div'); d.setAttribute('style', 'color: red'); document.body.append(d);
      await new Promise(r => setTimeout(r, 300)); d.remove(); return window.__inkwellSmoke.csp.length > n;`);
    ok('the CSP check catches a deliberate violation', caught);

    // 10. A dirty window doesn't close; the page is asked instead (and may then close it itself).
    const sent = [];
    const send = wc.send.bind(wc);
    wc.send = (channel, ...args) => { sent.push(channel); return send(channel, ...args); };
    await page('window.inkwellNative.setDirty(true); return true;');
    await sleep(200);
    win.close();
    const stayed = !win.isDestroyed();
    const asked = await waitFor(() => sent.includes('inkwell:close-requested'), 5000);
    ok('closing a dirty window sends close-requested instead', stayed && asked >= 0, JSON.stringify(sent));
    if (consoleErrors.length) notes.push(`console errors from the page:\n      ${consoleErrors.join('\n      ')}`);
  })();

  const timedOut = await Promise.race([work.then(() => false), sleep(timeoutMs).then(() => true)]).catch(err => {
    ok('smoke test ran to the end', false, err.stack || err.message);
    return false;
  });
  if (timedOut) ok('smoke test finished in time', false, `over ${timeoutMs / 1000} s`);

  for (const r of results) console.log(`${r.pass ? 'ok    ' : 'FAIL  '} ${r.name}${!r.pass && r.detail ? `\n      ${r.detail}` : ''}`);
  for (const n of notes) console.log(`note   ${n}`);
  const failed = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed (${app.isPackaged ? 'packaged' : 'unpackaged'}, Electron ${process.versions.electron})`);
  return failed ? 1 : 0;
}

module.exports = { prepare, run, tinyPdf };
