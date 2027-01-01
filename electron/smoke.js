'use strict';
// Smoke test for the desktop shell (MORAX_SMOKE_TEST=1 or --smoke-test; `npm run smoke`). It never shows a
// window: it loads the page hidden, waits for the sample document to render, then checks the app:// protocol,
// the CSP, text recognition and translation (with translated copies), the bridge, the save path and
// updates. main.js points userData at a temp folder first. Exit code 0 or 1.
const { app, net } = require('electron');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const appProtocol = require('./protocol');
const appMenu = require('./menu');
const updater = require('./updater');
const translation = require('./translation');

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
  'setDirty', 'onCloseRequested', 'close', 'print', 'onMenu', 'printers', 'notices', 'migrated', 'printTo', 'menuModel', 'menuPick', 'titleBar',
  'checkUpdate', 'downloadUpdate', 'cancelUpdate', 'installUpdate', 'onUpdateProgress', 'onCloseForUpdate', 'keepOpenForUpdate'];
const TRANSLATION_FUNCTIONS = ['list', 'download', 'cancel', 'onProgress', 'model', 'dictionary', 'remove', 'typeset'];

// Paths that must not get out of src/. Chromium folds plain "..", so these use encoded separators.
const ESCAPES = ['/..%2fpackage.json', '/vendor/..%2f..%2fpackage.json', '/%2e%2e%2fpackage.json', '/vendor%2f..%2f..%2fpackage.json',
  '/..%5cpackage.json', '/vendor%5c..%5c..%5cpackage.json', '/..%2felectron%2fmain.js', '/../electron/main.js', '/%2e%2e/package.json',
  '/C:%5cWindows%5cwin.ini', '/vendor/', '/.git/config', '/index.html%00.png'];

async function run({ win, fixtures, internals, timeoutMs = 360000 }) {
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
        translation: ${JSON.stringify(TRANSLATION_FUNCTIONS)}.filter(k => typeof n.translation?.[k] !== 'function'),
        node: [typeof require, typeof process, typeof module, typeof Buffer].filter(t => t !== 'undefined').length };`);
    ok("typeof window.inkwellNative.ready === 'function'", shape.exists && shape.ready === 'function', JSON.stringify(shape));
    ok('bridge has every contract method', shape.exists && !shape.fns.length && !shape.recent.length && !shape.translation.length,
      `missing: ${[...(shape.fns || []), ...(shape.recent || []), ...(shape.translation || []).map(k => `translation.${k}`)].join(', ')}`);
    // (the third-party notices the About box shows: the copy installed next to the program, or the repository's)
    const notices = await page(`try { const t = await window.inkwellNative.notices(); return { start: t.slice(0, 21), bergamot: /Bergamot/.test(t), gpl: /GNU General Public License/.test(t) }; } catch (e) { return { error: e.message }; }`);
    ok('the About box\'s open-source licences are read from the installed THIRD_PARTY_NOTICES.md', notices.start === '# Third-party notices' && notices.bergamot, JSON.stringify(notices));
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
    ok('title bar: the native menu reaches the page', process.platform === 'darwin' || (menu.tops.join('|') === 'File|Edit|View|Document|Tools|Window|Help' && menu.file.length === 3), JSON.stringify(menu));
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

    // 4b. Text recognition runs from the files inside the app (app.asar when packaged), with no network: the session
    // refuses anything that is not app://, data: or blob:. Read aloud is gone, its voice and worker with it.
    const iso = await page(`const r = await fetch('/index.html'), head = async u => (await fetch(u, { method: 'HEAD' })).status;
      return { isolated: crossOriginIsolated, coop: r.headers.get('cross-origin-opener-policy'), coep: r.headers.get('cross-origin-embedder-policy'), models: await (await fetch('/vendor/models.json')).json(),
        gone: [await head('/voice-worker.js'), await head('/vendor/kokoro/NOTICE'), await head('/vendor/kokoro/js/kokoro.js')], menu: !!document.getElementById('readBar') };`);
    ok('the page is cross-origin isolated (COOP and COEP on app://)', iso.isolated === true && iso.coop === 'same-origin' && iso.coep === 'require-corp', JSON.stringify(iso));
    ok('text recognition ships with the app; read aloud and its voice files do not', iso.models?.ocr?.langs?.includes('eng') && !('voice' in (iso.models || {})) && iso.gone.every(s => s === 404) && !iso.menu, JSON.stringify(iso));
    const ocr = await page(`const c = document.createElement('canvas'); c.width = 1200; c.height = 240; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#111'; g.font = '56px sans-serif'; g.fillText('Morax reads scanned pages', 40, 140);
      const T = (await import('./vendor/tesseract/tesseract.esm.min.js')).default, t0 = performance.now();
      const w = await T.createWorker(['eng'], 1, { workerPath: './vendor/tesseract/worker.min.js', corePath: './vendor/tesseract/core/', langPath: './vendor/tesseract/lang', workerBlobURL: false, cacheMethod: 'none' });
      try { const { data } = await w.recognize(await new Promise(r => c.toBlob(r, 'image/png'))); return { text: data.text.trim(), ms: Math.round(performance.now() - t0) }; }
      finally { await w.terminate(); }`).catch(err => ({ error: err.message }));
    ok('text recognition reads a line offline (tesseract.js)', ocr.text === 'Morax reads scanned pages', JSON.stringify(ocr));

    // 4c. Translation: the engine ships with the app and starts under the CSP; the models it needs are downloaded by the
    // main process, checked, and handed over through the bridge (translation.js).
    await translationChecks({ ok, page, iso });
    // 4d. Translated copies: the typeset bridge method, then (in a development copy) whole copies in French and Arabic.
    await translatedCopyChecks({ ok, page, waitFor, fixtures, internals });
    await latexCopyChecks({ ok, page, waitFor, fixtures, internals });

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
    const leftovers = fs.readdirSync(fixtures.docs).filter(f => f.includes('morax-tmp'));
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

    // 8b. Updates (updater.js): unit checks with no network, then a release served on 127.0.0.1.
    await updateChecks({ ok, page, waitFor, fixtures, internals });

    // 8c. The move from Inkwell PDF on a real start of this build (Linux: a throwaway XDG_CONFIG_HOME).
    await migrationChecks({ ok });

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

// The worker the page uses (src/translate-worker.js), driven the same way: start, load a model's files, translate.
const WORKER = `const w = new Worker('./translate-worker.js', { name: 'translate' });
  let seq = 0; const pend = new Map();
  w.onmessage = ({ data }) => { const p = pend.get(data.id); pend.delete(data.id); if (data.type === 'error') p.rej(new Error(data.message)); else p.res(data); };
  w.onerror = e => { for (const p of pend.values()) p.rej(new Error('worker: ' + e.message)); };
  const call = (m, tr = []) => new Promise((res, rej) => { const id = ++seq; pend.set(id, { res, rej }); w.postMessage({ ...m, id }, tr); });`;

// Translation. The engine runs in the packaged app too. In a development copy (a packaged app ignores
// MORAX_TRANSLATION_URL) the French to English model is served on 127.0.0.1 from the model cache, downloaded through
// the bridge as the page does it, checked, and used for a real translation; then a damaged file, a redirect and Cancel.
// Nothing reaches the internet, unless the model cache does not hold that model yet (scripts/translation.mjs).
async function translationChecks({ ok, page, iso }) {
  const M = translation.MANIFEST;
  ok('translation: the engine ships with the app', iso.models?.translate?.engine === 'bergamot', JSON.stringify(iso.models?.translate));
  const engine = await page(`${WORKER}
    try { const t0 = performance.now(); await call({ type: 'start' }); return { ms: Math.round(performance.now() - t0), type: (await fetch('/vendor/bergamot/bergamot-translator.wasm', { method: 'HEAD' })).headers.get('content-type') }; }
    catch (e) { return { error: e.message }; } finally { w.terminate(); }`);
  ok('translation: the engine starts in its worker under the CSP (Bergamot WebAssembly)', !engine.error && engine.type === 'application/wasm', JSON.stringify(engine));

  const pairs = Object.keys(M.pairs).length;
  const first = await page(`const n = window.inkwellNative.translation, l = await n.list();
    const refused = async f => { try { await f(); return 'resolved'; } catch (e) { return e.message; } };
    return { count: l.length, here: l.filter(p => p.downloaded || p.onDisk).length, fr: l.find(p => p.from === 'fr' && p.to === 'en'),
      bad: [await refused(() => n.download([{ from: 'xx', to: 'en' }])), await refused(() => n.download([{ from: 'fr', to: 'en' }, { from: 'de', to: 'en' }, { from: 'es', to: 'en' }])),
        await refused(() => n.download('fr_en')), await refused(() => n.model({ from: '../../etc', to: 'en' })), await refused(() => n.model({ from: 'fr', to: 'de' })),
        await refused(() => n.remove('en')), await refused(() => n.remove('../fr'))],
      missing: await refused(() => n.model({ from: 'fr', to: 'en' })) };`);
  ok('translation: list() has every pinned model, none downloaded yet', first.count === pairs && pairs > 100 && first.here === 0 && first.fr?.size === M.pairs.fr_en.files.reduce((s, f) => s + f.size, 0), JSON.stringify({ ...first, bad: undefined }));
  ok('translation: requests for anything but a pinned pair or language are refused', first.bad.every(m => m === 'Bad translation request.'), JSON.stringify(first.bad));
  ok("translation: a model that isn't downloaded is not handed over", /not downloaded/.test(first.missing), first.missing);

  const H = translation.HOST, P = 'main-workspace/translations-models-v2/';
  const urls = [[`https://${H}/${P}3a84a714-bfc7-4e52-81a1-b08d5d9421d2.zst`, true], [`http://${H}/${P}x.zst`, false], [`https://${H}:8443/${P}x.zst`, false],
    [`https://${H}/${P}x.zst?a=1`, false], [`https://${H}/main-workspace/translations-wasm/x.wasm`, false], [`https://${H}.evil.example/${P}x.zst`, false],
    [`https://u:p@${H}/${P}x.zst`, false], [`https://${H}/${P}../../x.zst`, false]].filter(([u, want]) => translation.allowedUrl(u, null) !== want);
  ok("translation: downloads go to Mozilla's CDN over HTTPS only, to the models' own folder", !urls.length, JSON.stringify(urls));
  // (the spelling dictionaries: the npm registry, the pinned packages' own paths only)
  const D = translation.DICTS, DH = translation.DICT_HOST, dp = D.langs.en.path;
  const dUrls = [[`https://${DH}/${dp}`, true], [`http://${DH}/${dp}`, false], [`https://${DH}/${dp}?x=1`, false], [`https://${DH}/dictionary-en/-/dictionary-en-9.9.9.tgz`, false],
    [`https://${DH}/left-pad`, false], [`https://${DH}.evil.example/${dp}`, false], [`https://${H}/${dp}`, false]].filter(([u, want]) => translation.allowedUrl(u, null) !== want);
  ok('spelling: dictionaries come from the npm registry over HTTPS, only the pinned packages', !dUrls.length && Object.keys(D.langs).length >= 30, JSON.stringify(dUrls));
  if (app.isPackaged) return;

  // the model cache, filled once
  const { fetchModelPair, fetchDictionary, MODEL_CACHE } = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'scripts', 'translation.mjs')).href);
  await fetchModelPair({ from: 'fr', to: 'en' }, MODEL_CACHE, () => {});
  await fetchDictionary('en', MODEL_CACHE, () => {});
  const files = new Map([...Object.values(M.pairs).flatMap(p => p.files), ...Object.values(translation.DICTS.langs)].map(f => [`/${f.path}`, f]));
  let base = '', held = null;
  const server = http.createServer((req, res) => {
    const f = files.get(req.url);
    if (!f) { res.writeHead(404); res.end(); return; }
    const cached = path.join(MODEL_CACHE, f.sha256);
    if (req.url.includes(M.pairs.es_en.files[0].path)) { res.writeHead(302, { location: `${base.replace('127.0.0.1', 'localhost')}${req.url}` }); res.end(); return; }
    if (req.url.includes(M.pairs.de_en.files[0].path)) { res.writeHead(200, { 'content-length': String(f.size) }); res.write(crypto.randomBytes(256 * 1024)); held = res; return; }   // stalls
    // English to Italian and the French dictionary: the right size, the wrong bytes (as is anything the cache does not
    // hold)
    const wrong = req.url.includes(M.pairs.en_it.files[0].path) || req.url.includes(translation.DICTS.langs.fr.path);
    const body = fs.existsSync(cached) && !wrong ? fs.readFileSync(cached) : crypto.randomBytes(f.size);
    res.writeHead(200, { 'content-length': String(body.length) });
    res.end(body);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.MORAX_TRANSLATION_URL = `${base}/`;
  const root = translation.cacheRoot();
  const leftovers = () => (fs.existsSync(root) ? fs.readdirSync(root).filter(n => n.startsWith('.')) : []);
  try {
    const got = await page(`const n = window.inkwellNative.translation, seen = [];
      const off = n.onProgress(p => seen.push(p));
      const r = await n.download([{ from: 'fr', to: 'en' }]);
      off();
      const fr = (await n.list()).find(p => p.from === 'fr' && p.to === 'en');
      return { r, fr, events: seen.length, last: seen.at(-1) };`);
    const size = M.pairs.fr_en.files.reduce((s, f) => s + f.size, 0), raw = M.pairs.fr_en.files.reduce((s, f) => s + f.rawSize, 0);
    ok('translation: download() fetches, checks and unpacks a model, with progress', got.r?.ok === true && got.fr?.downloaded === true && got.fr.onDisk > raw && got.events >= 2
      && got.last?.received === size && got.last?.total === size, JSON.stringify(got));
    ok('translation: it is kept in userData/translation-models, whole, with nothing left over', fs.existsSync(path.join(root, 'fr_en', 'pair.json'))
      && fs.readdirSync(path.join(root, 'fr_en')).sort().join() === 'lex.bin,model.bin,pair.json,vocab.bin' && !leftovers().length, fs.existsSync(root) ? fs.readdirSync(root).join() : 'no folder');

    // the English spelling dictionary, asked for with the model (here on its own: the model is already there), fetched
    // from the npm registry's place on 127.0.0.1, checked, unpacked to its .aff and .dic, and used in its worker
    const dict = await page(`const n = window.inkwellNative.translation, seen = [];
      const off = n.onProgress(p => seen.push(p));
      const r = await n.download([], 'en');
      off();
      const en = (await n.list()).find(p => p.to === 'en' && p.dict)?.dict, d = await n.dictionary('en');
      const w = new Worker('/spell-worker.js'), call = m => new Promise(res => { w.onmessage = e => res(e.data); w.postMessage({ id: 1, ...m }); });
      const loaded = await call({ type: 'load', aff: d.aff, dic: d.dic }), looked = await call({ type: 'look', words: ['latency', 'lattency'] });
      w.terminate();
      return { r, en, aff: d.aff.length, dic: d.dic.length, last: seen.at(-1), loaded: loaded.type, looked: looked.res?.map(x => [x.w, x.ok, x.doubled || []]) };`);
    const DE = translation.DICTS.langs.en;
    ok('spelling: a dictionary downloads with the model, checked and unpacked, with progress', dict.r?.ok === true && dict.r.dictionary === true && dict.en?.downloaded === true
      && dict.aff === DE.aff.size && dict.dic === DE.dic.size && dict.last?.received === DE.size && fs.readdirSync(path.join(root, 'dict-en')).sort().join() === 'dict.json,dictionary.aff,dictionary.dic,license.txt' && !leftovers().length, JSON.stringify({ ...dict, looked: undefined }));
    ok('spelling: the downloaded dictionary checks words in its worker under the CSP', dict.loaded === 'loaded' && JSON.stringify(dict.looked) === JSON.stringify([['latency', true, []], ['lattency', false, ['latency']]]), JSON.stringify(dict.looked));
    const dictBad = await page(`const n = window.inkwellNative.translation, refused = async f => { try { await f(); return 'resolved'; } catch (e) { return e.message; } };
      return { fr: await n.download([], 'fr'), bad: [await refused(() => n.download([], 'zz')), await refused(() => n.download([], '../en')), await refused(() => n.dictionary('xx')), await refused(() => n.dictionary('fr'))] };`);
    ok('spelling: a dictionary whose checksum differs is refused and leaves nothing; other languages are refused', dictBad.fr?.ok === true && dictBad.fr.dictionary === false && /checksum/.test(dictBad.fr.dictReason)
      && !fs.existsSync(path.join(root, 'dict-fr')) && !leftovers().length && dictBad.bad.slice(0, 3).every(m => m === 'Bad translation request.') && /not downloaded/.test(dictBad.bad[3]), JSON.stringify(dictBad));
    fs.writeFileSync(path.join(root, 'dict-en', 'dictionary.aff'), 'damaged');
    const dictDamaged = await page(`try { await window.inkwellNative.translation.dictionary('en'); return 'resolved'; } catch (e) { return e.message; }`);
    ok('spelling: a damaged dictionary is not handed over, and is removed', /damaged/.test(dictDamaged) && !fs.existsSync(path.join(root, 'dict-en')), dictDamaged);
    const translated = await page(`${WORKER}
      try {
        const m = await window.inkwellNative.translation.model({ from: 'fr', to: 'en' });
        const files = { model: m.model.buffer, lex: m.lex.buffer, vocab: m.vocab.map(v => v.buffer) };
        await call({ type: 'load', key: 'fr_en', from: 'fr', to: 'en', files, precision: m.precision }, [files.model, files.lex, ...files.vocab]);
        return (await call({ type: 'translate', keys: ['fr_en'], texts: ['Le rapport annuel est prêt.', ''] })).texts;
      } catch (e) { return { error: e.message }; } finally { w.terminate(); }`);
    ok('translation: the downloaded model translates a sentence, offline, in the app', Array.isArray(translated) && translated[0] === 'The annual report is ready.' && translated[1] === '', JSON.stringify(translated));

    const bad = await page(`return window.inkwellNative.translation.download([{ from: 'en', to: 'it' }])`);
    ok('translation: a file whose checksum differs is refused and deleted', bad?.ok === false && /checksum/.test(bad.reason) && !fs.existsSync(path.join(root, 'en_it')) && !leftovers().length, JSON.stringify(bad));
    const away = await page(`return window.inkwellNative.translation.download([{ from: 'es', to: 'en' }])`);
    ok('translation: a redirect is refused', away?.ok === false && /somewhere else/.test(away.reason) && !fs.existsSync(path.join(root, 'es_en')) && !leftovers().length, JSON.stringify(away));
    const stopped = await page(`const n = window.inkwellNative.translation;
      const off = n.onProgress(p => { if (p.received > 0) { off(); n.cancel(); } });
      return n.download([{ from: 'de', to: 'en' }]);`);
    held?.destroy();
    ok('translation: Cancel stops a download and leaves nothing behind', stopped?.ok === false && stopped.canceled === true && !fs.existsSync(path.join(root, 'de_en')) && !leftovers().length, JSON.stringify(stopped));

    fs.writeFileSync(path.join(root, 'fr_en', 'lex.bin'), 'damaged');
    const damaged = await page(`try { await window.inkwellNative.translation.model({ from: 'fr', to: 'en' }); return 'resolved'; } catch (e) { return e.message; }`);
    ok('translation: a damaged model is not handed over, and is removed', /damaged/.test(damaged) && !fs.existsSync(path.join(root, 'fr_en')), damaged);
    const again = await page(`return window.inkwellNative.translation.download([{ from: 'fr', to: 'en' }])`);
    const removed = await page(`const n = window.inkwellNative.translation; await n.remove('fr'); return (await n.list()).filter(p => p.from === 'fr' || p.to === 'fr').map(p => p.downloaded || p.onDisk > 0);`);
    ok('translation: remove() takes a language off the computer', again?.ok === true && removed.length === 2 && removed.every(x => x === false) && !fs.existsSync(path.join(root, 'fr_en')), JSON.stringify({ again, removed }));
  } finally {
    delete process.env.MORAX_TRANSLATION_URL;
    held?.destroy();
    server.close();
  }
}

// Translated copies (the Translate panel's Save translated copy; electron/typeset.js). First the bridge method on its
// own, which a packaged app runs too: requests that are not the layout data it expects are refused, and a small one
// prints, two pages at their own sizes, with its text as text. Then, in a development copy, the report in
// test/e2e/fixtures.mjs (two columns, a ruled table, a picture with a caption, a coloured heading, bold and italic
// words) is opened in a window of its own and saved translated into French and into Arabic, with the models from the
// model cache served on 127.0.0.1 (fetched once from Mozilla, like the French to English one). The saved files are read
// back with poppler's tools: the English is gone and the translation is there, each word stays in its column, table
// cell or caption, every font is embedded, the picture is still there, and the Arabic is set right to left. Page 1 of
// each is rendered to PNG in test/e2e/out, to look at.
// poppler-utils, looked for only when the checks run, and not on Windows, where a program is looked for in the current
// folder before the PATH
let POPPLER = false;
const poppler = (tool, args) => { const r = spawnSync(tool, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${tool}: ${r.stderr}`); return r.stdout; };
// A pdffonts line ends with: emb sub uni object generation.
const embedded = line => line.trim().split(/\s+/).at(-5) === 'yes';
// Every word pdftotext finds, with its box in PDF points (y up), and the lines they make, in its reading order.
function wordsOf(file) {
  const html = poppler('pdftotext', ['-bbox-layout', '-f', '1', '-l', '1', file, '-']), lines = [], words = [];
  const H = +/<page width="[\d.]+" height="([\d.]+)"/.exec(html)[1];
  for (const ln of html.split('<line ').slice(1)) {
    const ws = [...ln.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)]
      .map(m => ({ x0: +m[1], y0: H - +m[4], x1: +m[3], y1: H - +m[2], t: m[5].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'") }));
    if (ws.length) { lines.push(ws); words.push(...ws); }
  }
  return { words, lines };
}

async function translatedCopyChecks({ ok, page, waitFor, fixtures, internals }) {
  POPPLER = process.platform !== 'win32' && spawnSync('pdftotext', ['-v']).status === 0;
  const style = "{ face: -1, family: '', generic: 'serif', weight: 400, italic: false, color: '#1b1f2a' }";
  const refused = await page(`const n = window.inkwellNative.translation, style = ${style};
    const block = { x: 10, y: 10, w: 100, size: 12, line: 14, align: 'left', dir: 'ltr', rot: 0, indent: 0, style, spans: [{ text: 'x' }] };
    const req = (b, extra = {}) => ({ lang: 'fr', pages: [{ w: 200, h: 100, blocks: [b] }], fonts: [], ...extra });
    const no = async r => { try { await n.typeset(r); return 'resolved'; } catch (e) { return e.message; } };
    return [await no(req({ ...block, onclick: 'x' })), await no(req({ ...block, size: 1e9 })), await no(req({ ...block, style: { ...style, family: 'x"; } body { background: url(https://example.com/x) } "' } })),
      await no(req({ ...block, style: { ...style, color: 'red;background:url(x)' } })), await no(req({ ...block, style: { ...style, face: 0 } })), await no(req(block, { lang: '../x' })),
      await no(req({ ...block, spans: [{ text: 'x'.repeat(30000) }] })), await no(req({ ...block, align: 'left;color:red' })), await no(req(block, { fonts: [{ bytes: 'AAAA' }] })),
      await no({ lang: 'fr', pages: Array(30).fill({ w: 10, h: 10, blocks: [] }), fonts: [] }), await no(req({ ...block, spans: [{ text: 'x', html: '<b>x</b>' }] })),
      await no(req({ ...block, spans: [{ text: '' }] })), await no(req(block, { pages: [{ w: 200, h: 100, blocks: Array(51).fill({ ...block, spans: Array(400).fill({ text: 'x' }) }) }] }))];`);
  ok('translated copy: typeset() refuses anything but the layout data it expects', refused.length === 13 && refused.every(m => m === 'Bad typeset request.'), JSON.stringify(refused));
  // one job at a time for each window: a second while the first runs is turned away
  const twice = await page(`const n = window.inkwellNative.translation, r = { lang: 'fr', fonts: [], pages: [{ w: 100, h: 100, blocks: [] }] };
    return (await Promise.allSettled([n.typeset(r), n.typeset(r)])).map(x => x.status === 'fulfilled' ? 'printed' : x.reason.message);`);
  ok('translated copy: a window sets one batch of pages at a time', twice[0] === 'printed' && /already being set/.test(twice[1]), JSON.stringify(twice));
  // what the page sends is text, never markup: these words are printed as they are
  const hostile = '<img src="https://example.com/x.png"><script>document.title = 1</script> & </div><b>done</b>';
  const tiny = await page(`const r = await window.inkwellNative.translation.typeset({ lang: 'fr', fonts: [], pages: [
      { w: 300, h: 200, blocks: [{ x: 20, y: 20, w: 260, size: 12, line: 15, align: 'left', dir: 'ltr', rot: 0, indent: 0, style: ${style}, spans: [{ text: ${JSON.stringify(hostile)} }] }] },
      { w: 200, h: 300, blocks: [{ x: 30, y: 250, w: 200, size: 14, line: 17, align: 'left', dir: 'ltr', rot: -90, indent: 0, style: ${style}, spans: [{ text: 'Turned' }] }] }] });
    return Array.from(r);`).catch(err => ({ error: err.message }));
  const tinyFile = path.join(fixtures.docs, 'typeset.pdf');
  if (Array.isArray(tiny)) fs.writeFileSync(tinyFile, Buffer.from(tiny));
  const tinyPdf = Array.isArray(tiny) ? Buffer.from(tiny).toString('latin1') : '';
  ok('translated copy: typeset() prints the pages it is given, as a PDF', tinyPdf.startsWith('%PDF-') && /%%EOF\s*$/.test(tinyPdf), Array.isArray(tiny) ? `${tiny.length} bytes` : JSON.stringify(tiny));
  if (POPPLER && tinyPdf) {
    // Chromium rounds a page's size to its own units, a tenth of a point or so; the page draws each one at the
    // original's exact size anyway
    const info = poppler('pdfinfo', ['-f', '1', '-l', '2', tinyFile]), text = poppler('pdftotext', [tinyFile, '-']).replace(/\s+/g, ' ');
    const sizes = [...info.matchAll(/Page\s+\d+ size:\s+([\d.]+) x ([\d.]+)/g)].map(m => [+m[1], +m[2]]), near = (a, b) => Math.abs(a - b) < 0.5;
    ok('translated copy: ...at their own sizes, with markup in the words shown as text', /Pages:\s+2\b/.test(info) && sizes.length === 2 && near(sizes[0][0], 300) && near(sizes[0][1], 200)
      && near(sizes[1][0], 200) && near(sizes[1][1], 300) && text.replace(/\s/g, '').includes(hostile.replace(/\s/g, '')) && /Turned/.test(text), `${JSON.stringify(sizes)} | ${text}`);
    const tinyFonts = poppler('pdffonts', [tinyFile]).split('\n').slice(2).filter(Boolean);
    ok('translated copy: ...and its font embedded', tinyFonts.length > 0 && tinyFonts.every(embedded), tinyFonts.join(' | '));
  }
  if (app.isPackaged) return;

  // the models, served from the model cache on 127.0.0.1, and downloaded through the bridge as the page does
  const { fetchModelPair, MODEL_CACHE } = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'scripts', 'translation.mjs')).href);
  const { reportDoc, REPORT } = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'test', 'e2e', 'fixtures.mjs')).href);
  for (const to of ['fr', 'ar']) await fetchModelPair({ from: 'en', to }, MODEL_CACHE, () => {});
  // (and the French spelling dictionary, which comes with the model; Arabic has none, so its copy is not checked)
  const { fetchDictionary } = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'scripts', 'translation.mjs')).href);
  await fetchDictionary('fr', MODEL_CACHE, () => {});
  const files = new Map([...Object.values(translation.MANIFEST.pairs).flatMap(p => p.files), ...Object.values(translation.DICTS.langs)].map(f => [`/${f.path}`, f]));
  const server = http.createServer((req, res) => {
    const f = files.get(req.url), cached = f && path.join(MODEL_CACHE, f.sha256);
    if (!f || !fs.existsSync(cached)) { res.writeHead(404); res.end(); return; }
    const body = fs.readFileSync(cached);
    res.writeHead(200, { 'content-length': String(body.length) }); res.end(body);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  process.env.MORAX_TRANSLATION_URL = `http://127.0.0.1:${server.address().port}/`;
  let second = null, secondWin = null;
  try {
    const got = await page(`return window.inkwellNative.translation.download([{ from: 'en', to: 'fr' }], 'fr').then(async a => [a, await window.inkwellNative.translation.download([{ from: 'en', to: 'ar' }])])`);
    ok('translated copy: the English to French and English to Arabic models download, French with its spelling dictionary', got.every(r => r?.ok === true) && got[0].dictionary === true, JSON.stringify(got));
    const report = path.join(fixtures.docs, 'report.pdf');
    fs.writeFileSync(report, await reportDoc());
    const ownFonts = POPPLER ? new Set(poppler('pdffonts', [report]).split('\n').slice(2).filter(Boolean).map(l => l.trim().split(/\s+/)[0])) : new Set();
    const before = fs.readFileSync(report);
    secondWin = internals.createWindow({ files: [internals.fileIdFor(report)] });
    second = secondWin.webContents;
    const js = code => second.executeJavaScript(`(async () => { ${code} })()`, true);
    ok('translated copy: the report opens in a window of its own', await waitFor(() => second.executeJavaScript(CANVAS_JS), 30000, 200) >= 0);
    const out = test => path.join(__dirname, '..', 'test', 'e2e', 'out', test);
    fs.mkdirSync(out(''), { recursive: true });
    const copies = {};
    for (const [to, name] of [['fr', 'French'], ['ar', 'Arabic']]) {
      const target = path.join(fixtures.docs, `report (${name}).pdf`);
      internals.setSavePath(async (_w, o) => { copies[to] = { asked: o.name }; return target; });
      second.send('inkwell:menu', 'translate');
      await waitFor(() => js(`return !document.querySelector('#translatePanel').hidden && document.querySelector('#trTo').options.length > 10 && !document.querySelector('#trCopyPdf').hidden`), 20000);
      await js(`const s = document.querySelector('#trTo'); s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#trCopyPdf').click(); return true;`);
      const t0 = Date.now();
      const done = await waitFor(() => js(`return !!document.querySelector('.tr-summary') || [...document.querySelectorAll('#toasts .toast.error')].length > 0`), 180000, 250);
      const summary = await js(`return { text: document.querySelector('.tr-summary')?.innerText || '', errors: [...document.querySelectorAll('#toasts .toast.error')].map(x => x.textContent) }`);
      await js(`[...document.querySelectorAll('.modal .btn.primary')].find(b => b.textContent === 'Done')?.click(); return true;`);
      Object.assign(copies[to] || (copies[to] = {}), { target, summary, ms: Date.now() - t0, spec: internals.lastTypeset() });
      ok(`translated copy (${name}): saved through the save dialog, named after the language`, done >= 0 && copies[to].asked === `report (${name}).pdf` && fs.existsSync(target)
        && summary.text.includes(`Saved report (${name}).pdf, in ${name}.`), JSON.stringify({ ...copies[to], spec: undefined }));
    }
    // (the French copy is checked against the French dictionary, in its worker in the real app; Arabic has none)
    ok('translated copy: the French copy is spell-checked, the Arabic one says why it is not', copies.fr?.summary && !/Spelling not checked/.test(copies.fr.summary.text)
      && /Spelling not checked: there is no spelling dictionary for Arabic\./.test(copies.ar?.summary?.text || ''), JSON.stringify({ fr: copies.fr?.summary?.text, ar: copies.ar?.summary?.text }));
    ok('translated copy: the open document is not changed', fs.readFileSync(report).equals(before) && await js(`return document.title`) === 'report.pdf \u2013 Morax', await js(`return document.title`));
    if (!POPPLER) { ok('translated copy: poppler-utils (pdftotext) is installed, to check the copies', false); return; }
    for (const [to, c] of Object.entries(copies)) {
      if (!c.target || !fs.existsSync(c.target)) continue;
      const name = to === 'fr' ? 'French' : 'Arabic', T = REPORT.table;
      fs.copyFileSync(c.target, out(`translated-${to}.pdf`));
      poppler('pdftoppm', ['-r', '110', '-png', '-f', '1', '-l', '1', '-singlefile', c.target, out(`translated-${to}`)]);
      // (pdftotext -bbox-layout gives the letters of right-to-left words in the order they are drawn; plain pdftotext
      // gives them in reading order)
      const { words, lines } = wordsOf(c.target), text = poppler('pdftotext', [c.target, '-']).replace(/\s+/g, ' ');
      const blocks = c.spec?.pages[0]?.blocks || [];
      const said = blocks.map(b => b.spans.map(sp => sp.text).join('')).filter(t => /\p{L}/u.test(t));
      const norm = t => t.normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
      const found = norm(text);
      const said1 = said.flatMap(t => norm(t).split(/\s+/)).map(w => w.replace(/^[\p{P}]+|[\p{P}]+$/gu, '')).filter(w => w.length > 1);
      const hits = said1.filter(w => found.includes(w)).length;
      ok(`translated copy (${name}): the English words are gone`, !REPORT.english.filter(w => text.includes(w)).length, REPORT.english.filter(w => text.includes(w)).join(', '));
      ok(`translated copy (${name}): the translation is there, as text`, said.length >= 12 && hits >= said1.length * (to === 'ar' ? 0.75 : 0.95), `${hits} of ${said1.length} words found; ${said.length} blocks`);
      // every word in its place: a column's words in that column, a table cell's in that cell, none on the picture
      const out1 = [];
      // (a word's box is as tall as its font's ascent and descent, which in an Arabic font is far more than its letters;
      // the middle half of it is checked upright)
      const inside = (w, x0, x1, y0 = -1e9, y1 = 1e9) => { const q = (w.y1 - w.y0) / 4; return w.x0 >= x0 - 1 && w.x1 <= x1 + 1 && w.y0 + q >= y0 - 1 && w.y1 - q <= y1 + 1; };
      for (const w of words) {
        const cx = (w.x0 + w.x1) / 2, cy = (w.y0 + w.y1) / 2, I = REPORT.image;
        if (w.x1 > I.x0 + 1 && w.x0 < I.x1 - 1 && w.y1 > I.y0 + 1 && w.y0 < I.y1 - 1) out1.push(['on the picture', w]);
        if (cy > 380 && cy < 640) {
          if (cx < 306 && !inside(w, ...REPORT.columns[0])) out1.push(['out of the left column', w]);
          if (cx > 306 && !inside(w, ...REPORT.columns[1])) out1.push(['out of the right column', w]);
        }
        const row = Math.floor((T.top - cy) / T.row), col = T.cols.findIndex((x, k) => cx >= x && cx < T.cols[k + 1]);
        if (cx < T.x1 && row >= 0 && row < T.rows.length && col >= 0 && !inside(w, T.cols[col], T.cols[col + 1], T.top - (row + 1) * T.row, T.top - row * T.row)) out1.push([`out of table cell ${row},${col}`, w]);
        if (w.x0 < 12 || w.x1 > 600 || w.y0 < 12 || w.y1 > 780) out1.push(['off the page', w]);
      }
      ok(`translated copy (${name}): every word stays in its column, table cell or caption, off the picture`, words.length > 60 && !out1.length, JSON.stringify(out1.slice(0, 6)));
      // the fonts the translation is drawn with (the original's own stay listed: a cell of numbers keeps its text)
      const fonts = poppler('pdffonts', [c.target]).split('\n').slice(2).filter(Boolean).filter(l => !ownFonts.has(l.trim().split(/\s+/)[0]));
      ok(`translated copy (${name}): every font the translation uses is embedded`, fonts.length > 0 && fonts.every(embedded), fonts.join(' | '));
      const imgs = poppler('pdfimages', ['-list', c.target]).split('\n').slice(2).filter(Boolean).map(l => l.trim().split(/\s+/));
      // (pdfimages lists the picture each time the page's drawing is drawn, clipped elsewhere: the object is one)
      const objs = new Set(imgs.map(i => i[10]));
      ok(`translated copy (${name}): the picture is still there, unchanged`, objs.size === 1 && imgs.every(i => +i[3] === REPORT.image.px[0] && +i[4] === REPORT.image.px[1]), JSON.stringify(imgs));
      const meta = poppler('pdfinfo', [c.target]), outline = poppler('pdftotext', ['-f', '1', '-l', '1', c.target, '-']);
      ok(`translated copy (${name}): the title is translated`, !/Title:\s+Quarterly report/.test(meta) && /Title:\s+\S/.test(meta), meta.split('\n').find(l => l.startsWith('Title')));
      const { PDFDocument, PDFName, PDFDict } = require('pdf-lib'), lib = await PDFDocument.load(fs.readFileSync(c.target), { updateMetadata: false });
      const marks = [], root = lib.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
      for (let d = root?.lookupMaybe(PDFName.of('First'), PDFDict); d && marks.length < 10; d = d.lookupMaybe(PDFName.of('Next'), PDFDict)) marks.push(d.lookup(PDFName.of('Title')).decodeText());
      const lang = lib.catalog.lookup(PDFName.of('Lang'))?.decodeText?.();
      ok(`translated copy (${name}): its bookmarks are translated and its language is ${to}`, marks.length === 2 && !marks.some(m => /Overview|Regional/.test(m)) && marks.every(m => m.trim()) && lang === to, JSON.stringify({ marks, lang }));
      if (to === 'ar') {
        // The opening paragraph (left-aligned in English) is set from the right: its lines end together at the right
        // of its box and start wherever they do, and its first word is the rightmost on its first line.
        const intro = blocks.find(b => b.size === 11), first = norm(intro?.spans.map(sp => sp.text).join('') || '').split(/\s+/)[0] || '-';
        const para = lines.filter(l => l.some(w => /\p{Script=Arabic}/u.test(w.t)) && l[0].y0 > 560 && l[0].y1 < 705 && Math.max(...l.map(w => w.x1)) > 525).sort((a, b) => b[0].y0 - a[0].y0);
        const rights = para.map(l => Math.max(...l.map(w => w.x1))), lefts = para.map(l => Math.min(...l.map(w => w.x0)));
        const rightmost = para[0] ? norm([...para[0]].sort((a, b) => b.x1 - a.x1)[0].t) : '';
        ok('translated copy (Arabic): set right to left, from the right of its box', para.length >= 2 && Math.max(...rights) - Math.min(...rights) < 1.5 && Math.min(...rights) > 525
          && Math.max(...lefts) - Math.min(...lefts) > 5 && [...rightmost].reverse().join('') === first, JSON.stringify({ lines: para.length, rights, lefts, rightmost, first }));
      }
      c.fontsLine = c.summary.text.split('\n').filter(l => l.startsWith('Fonts')).join(' ');
      console.log(`note   translated copy (${name}): ${c.ms} ms; ${c.fontsLine}; PNG test/e2e/out/translated-${to}.png`);
    }
  } finally {
    delete process.env.MORAX_TRANSLATION_URL;
    server.close();
    // gone before the next checks count the windows
    if (secondWin && !secondWin.isDestroyed()) { const id = secondWin.id; secondWin.destroy(); await waitFor(() => !internals.wins.has(id), 5000); }
  }
}

// Translated copies of papers set with LaTeX (test/e2e/latex: one column and two, pdflatex's output committed with its
// source), into French. The copy must keep every property of the text: the original's fonts by PostScript name (when
// installed here), every translated line at its source's size, justified lines ending at the right margin, as many
// indented paragraphs with the same indent, the mathematics glyph for glyph, and links that still lead somewhere. The
// text is read with the app's pdf.js in a window (font names, sizes, links) and with pdftotext -bbox-layout (lines).
async function latexCopyChecks({ ok, page, waitFor, fixtures, internals }) {
  if (app.isPackaged || !POPPLER) return;
  const dir = path.join(__dirname, '..', 'test', 'e2e', 'latex'), out = test => path.join(__dirname, '..', 'test', 'e2e', 'out', test);
  const { MODEL_CACHE } = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'scripts', 'translation.mjs')).href);
  const fonts = require('./fonts');
  const files = new Map(Object.values(translation.MANIFEST.pairs).flatMap(p => p.files).map(f => [`/${f.path}`, f]));
  const server = http.createServer((req, res) => { const f = files.get(req.url), c = f && path.join(MODEL_CACHE, f.sha256); if (!f || !fs.existsSync(c)) { res.writeHead(404); res.end(); return; } const b = fs.readFileSync(c); res.writeHead(200, { 'content-length': String(b.length) }); res.end(b); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  process.env.MORAX_TRANSLATION_URL = `http://127.0.0.1:${server.address().port}/`;
  // every text piece: string, font (PostScript name), size, place; and the links, each with the page it leads to
  const model = file => page(`const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
    const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(file).toString('base64'))}), c => c.charCodeAt(0)), isEvalSupported: false }).promise;
    const items = [], links = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pg = await doc.getPage(n); await pg.getOperatorList();
      for (const it of (await pg.getTextContent()).items) if (it.str.trim()) items.push({ s: it.str, f: String(pg.commonObjs.get(it.fontName)?.name || '').replace(/^[A-Z]{6}\\+/, ''), z: Math.hypot(it.transform[2], it.transform[3]), x: it.transform[4], y: it.transform[5], w: it.width, n });
      for (const a of await pg.getAnnotations()) if (a.subtype === 'Link') {
        let to = null;
        try { const d = typeof a.dest === 'string' ? await doc.getDestination(a.dest) : a.dest; if (d) to = await doc.getPageIndex(d[0]); } catch {}
        links.push({ url: a.url || null, to, n });
      }
    }
    await doc.destroy();
    return { items, links, pages: doc.numPages };`);
  let second = null;
  try {
    const got = await page(`return window.inkwellNative.translation.download([{ from: 'en', to: 'fr' }])`);
    ok('LaTeX copy: the English to French model is here', got?.ok === true, JSON.stringify(got));
    for (const name of ['paper', 'paper-twocol']) {
      const src = path.join(fixtures.docs, `${name}.pdf`), target = path.join(fixtures.docs, `${name} (French).pdf`);
      fs.copyFileSync(path.join(dir, `${name}.pdf`), src);
      const win = internals.createWindow({ files: [internals.fileIdFor(src)] });
      second = win.webContents;
      const js = code => second.executeJavaScript(`(async () => { ${code} })()`, true);
      await waitFor(() => second.executeJavaScript(CANVAS_JS), 30000, 200);
      internals.setSavePath(async () => target);
      second.send('inkwell:menu', 'translate');
      await waitFor(() => js(`return !document.querySelector('#translatePanel').hidden && document.querySelector('#trTo').options.length > 10 && !document.querySelector('#trCopyPdf').hidden`), 20000);
      await js(`const s = document.querySelector('#trTo'); s.value = 'fr'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#trCopyPdf').click(); return true;`);
      await waitFor(() => js(`return !!document.querySelector('.tr-summary') || [...document.querySelectorAll('#toasts .toast.error')].length > 0`), 300000, 250);
      const summary = await js(`return (document.querySelector('.tr-summary')?.innerText || '') + [...document.querySelectorAll('#toasts .toast.error')].map(x => x.textContent).join(' ')`);
      await js(`[...document.querySelectorAll('.modal .btn.primary')].find(b => b.textContent === 'Done')?.click(); return true;`);
      const id = win.id; win.destroy(); await waitFor(() => !internals.wins.has(id), 5000); second = null;
      const label = name === 'paper' ? 'one column' : 'two columns';
      ok(`LaTeX copy (${label}): saved`, fs.existsSync(target) && /^Saved /.test(summary), summary);
      if (!fs.existsSync(target)) continue;
      fs.copyFileSync(target, out(`latex-${name}-fr.pdf`));
      const A = await model(src), B = await model(target);
      const MATH = /Math|LMMono/;
      const z0 = [...A.items.reduce((m, i) => { const k = Math.round(i.z * 10) / 10; m.set(k, (m.get(k) || 0) + i.s.length); return m; }, new Map())].sort((a, b) => b[1] - a[1])[0][0];
      // the original's fonts, those installed here, draw the translation (Chromium's copy of them, a new subset)
      // (the fonts of words: not those only used inside formulas, like a subscript's)
      const wanted = [...new Set(A.items.filter(i => /\p{L}{3}/u.test(i.s) && i.z > 0.75 * z0).map(i => i.f).filter(f => f && !MATH.test(f)))];
      const installed = []; for (const f of wanted) if (await fonts.find(f)) installed.push(f);
      const own = new Set(poppler('pdffonts', [target]).split('\n').slice(2).filter(l => l.trim() && !/\bType 1\b/.test(l)).map(l => l.trim().split(/\s+/)[0].replace(/^[A-Z]{6}\+/, '')));
      if (!installed.length) console.log(`note   LaTeX copy (${label}): Latin Modern is not installed here (fonts-lmodern), so the font names are not checked`);
      else ok(`LaTeX copy (${label}): the translation is set in the original's fonts, by PostScript name`, installed.every(f => own.has(f) || !B.items.some(i => i.f === f)) && wanted.filter(f => installed.includes(f)).every(f => own.has(f)), JSON.stringify({ installed, copy: [...own] }));
      // sizes: every translated piece at a size the original's text had, none made smaller
      const sizes = new Set(A.items.map(i => i.z));
      const text = B.items.filter(i => !MATH.test(i.f)), off = text.filter(i => ![...sizes].some(z => Math.abs(z - i.z) < 0.01));
      ok(`LaTeX copy (${label}): every translated line keeps its original's size`, text.length > 100 && !off.length, JSON.stringify(off.slice(0, 5)));
      // the mathematics, glyph for glyph (in any order: it moves with the text)
      const glyphs = x => x.items.filter(i => /Math/.test(i.f)).map(i => i.s).join('').replace(/\s/g, '').split('').sort().join('');
      ok(`LaTeX copy (${label}): the mathematics is drawn as it was, glyph for glyph`, glyphs(A).length > 20 && glyphs(A) === glyphs(B), `${glyphs(A).length} vs ${glyphs(B).length}`);
      // links: as many, and each one inside the document leads to a page of it
      ok(`LaTeX copy (${label}): its links are kept and still lead somewhere`, A.links.length >= 5 && B.links.length >= A.links.length - 1 && B.links.every(l => l.url || (l.to != null && l.to >= 0 && l.to < B.pages)), JSON.stringify({ a: A.links.length, b: B.links.length, broken: B.links.filter(l => !l.url && l.to == null).length }));
      // Lines, from pdf.js's pieces: those of one page, one column and one baseline, at the body's size (a line's end
      // takes in its subscripts). Justified: a line followed by the next line of its paragraph (one pitch below, at the
      // margin) ends at the right margin, within 0.5 pt; the only lines that may stop short are those before a paragraph
      // that starts unindented in the original too (its first word tells which). Paragraphs: as many first lines
      // indented as in the original, by the same amount (a first line: indented, and followed by a line at the margin,
      // or the last of its column; table rows and hanging lines are not).
      const split = name !== 'paper', colOf = i => (split && i.x >= 297 ? 1 : 0);
      const linesOf = M => {
        const out = [];
        for (const i of [...M.items].sort((x, y) => x.n - y.n || y.y - x.y || x.x - y.x)) {
          let l = out.find(o => o.n === i.n && o.col === colOf(i) && Math.abs(o.y - i.y) < 1.2);
          if (!l) out.push(l = { n: i.n, col: colOf(i), y: i.y, items: [] });
          l.items.push(i);
        }
        return out.map(l => {
          const main = l.items.reduce((m, i) => (i.s.length > m.s.length ? i : m)), text = l.items.map(i => i.s).join(' ');
          const near = M.items.filter(i => i.n === l.n && colOf(i) === l.col && Math.abs(i.y - l.y) < 0.45 * z0);
          // (the line's height is its longest piece's: a glyph from another of the copy's font subsets may sit apart)
          return { n: l.n, col: l.col, y: main.y, x0: Math.min(...l.items.map(i => i.x)), x1: Math.max(...near.map(i => i.x + i.w)), z: main.z, text, words: text.trim().split(/\s+/).length };
        }).filter(l => Math.abs(l.z - z0) < 0.05);
      };
      const mode = vals => { const m = new Map(); for (const v of vals) m.set(v, (m.get(v) || 0) + 1); return [...m].sort((x, y) => y[1] - x[1])[0][0]; };
      const shape = M => [0, 1].map(c => linesOf(M).filter(l => l.col === c)).filter(c => c.length).map(C => {
        const left = mode(C.filter(l => l.words > 3).map(l => Math.round(l.x0))), r = mode(C.filter(l => l.words > 3).map(l => Math.round(l.x1)));
        const ends = C.filter(l => Math.round(l.x1) === r).map(l => l.x1).sort((x, y) => x - y);
        return { L: C, left: C.find(l => Math.round(l.x0) === left).x0, right: ends[ends.length >> 1] };
      });
      const [sa, sb] = [shape(A), shape(B)];
      const pitch = mode(sa.flatMap(c => c.L.slice(1).map((l, k) => (c.L[k].n === l.n ? Math.round((c.L[k].y - l.y) * 10) / 10 : 0)).filter(g => g > z0 && g < 1.6 * z0)));
      const pairs = S => S.flatMap(c => c.L.slice(0, -1).map((a, k) => ({ a, b: c.L[k + 1], c })).filter(({ a, b, c: C }) => a.n === b.n && Math.abs(a.y - b.y - pitch) < 0.6 && Math.abs(b.x0 - C.left) < 1 && a.x0 - C.left > -1 && a.x0 - C.left < 25));
      const ragged = S => pairs(S).filter(({ a, c }) => Math.abs(a.x1 - c.right) > 0.5).map(({ a, b, c }) => ({ n: a.n, x1: +a.x1.toFixed(2), right: +c.right.toFixed(2), text: a.text.slice(0, 40), ends: /[.!?:]$/.test(a.text.trim()), next: b.text.trim().split(/\s+/)[0] }));
      // (a line that ends a sentence, before one that starts with a capital, may end a paragraph: the next one being
      // unindented, as after "Q1.", or a caption)
      const starts = new Set(ragged(sa).map(r => r.next)), bad = ragged(sb).filter(r => !starts.has(r.next) && !(r.ends && /^\p{Lu}/u.test(r.next)));
      ok(`LaTeX copy (${label}): justified lines end at the right margin (within 0.5 pt), last lines apart`, pairs(sb).length >= 20 && !bad.length, JSON.stringify({ checked: pairs(sb).length, bad: bad.slice(0, 4) }));
      const firsts = S => S.flatMap(c => c.L.filter((l, k) => {
        const ind = l.x0 - c.left, prev = c.L[k - 1], next = c.L[k + 1];
        if (ind < 5 || ind > 25) return false;
        if (prev && prev.n === l.n && Math.abs(prev.y - l.y - pitch) < 0.6 && (Math.abs(prev.x0 - l.x0) < 1 || /^\[\d+\]/.test(prev.text))) return false;
        return !next || next.n !== l.n || (Math.abs(l.y - next.y - pitch) < 0.6 && Math.abs(next.x0 - c.left) < 1);
      }).map(l => Math.round((l.x0 - c.left) * 2) / 2));
      const ia = firsts(sa), ib = firsts(sb);
      ok(`LaTeX copy (${label}): as many indented paragraphs, with the same indent`, ia.length >= 3 && ia.length === ib.length && ib.every(v => ia.includes(v)), JSON.stringify({ original: ia, copy: ib }));
      // names stay as written (a server, a library, a laboratory, a cited author, the authors of each reference), while
      // the ordinary words around them are translated
      const words = poppler('pdftotext', [target, '-']).replace(/\s+/g, ' ');
      const names = ['Squid', 'OpenSSL', 'Network Systems Laboratory', 'Lindqvist', 'Proxy contributors', 'Maria Lindqvist', 'Peter Example'].filter(n => !words.includes(n));
      const english = ['cache keeps', 'the origin', 'Table 1 lists', 'Each update follows', 'fewer than four hours'].filter(e => words.includes(e));
      ok(`LaTeX copy (${label}): names are kept in the text and in every reference, and the words around them are translated`, !names.length && !english.length, JSON.stringify({ missing: names, english }));
      // the algorithm's keywords are translated, each the same way, and keep their bold face
      const bold = B.items.filter(i => /Bold/.test(i.f)).map(i => i.s.trim());
      ok(`LaTeX copy (${label}): the algorithm's keywords are translated in bold, the same way each time`, bold.includes('alors') && bold.some(t => /^sinon si$|^si$/.test(t)) && !bold.some(t => /^(if|then|else|else if)$/.test(t)), JSON.stringify(bold.slice(0, 20)));
      // fonts: real fonts (TrueType outlines), not Type 3 drawings, under the original names
      const types = poppler('pdffonts', [target]).split('\n').slice(2).filter(l => /LMRoman/.test(l));
      ok(`LaTeX copy (${label}): the text's fonts are embedded as fonts, not as Type 3 drawings`, types.length > 0 && !types.some(l => /Type 3/.test(l)) && types.some(l => /CID TrueType/.test(l)), JSON.stringify(types.map(l => l.replace(/\s+/g, ' '))));
      // no page but the last is left half empty: what follows a float that waits fills the page
      const low = n => Math.min(...B.items.filter(i => i.n === n && Math.abs(i.z - z0) < 0.05).map(i => i.y)), frameLow = Math.min(...[...new Set(A.items.map(i => i.n))].map(n => Math.min(...A.items.filter(i => i.n === n && Math.abs(i.z - z0) < 0.05).map(i => i.y))));
      const short = Array.from({ length: B.pages - 1 }, (_, k) => k + 1).filter(n => low(n) - frameLow > 5 * pitch);
      ok(`LaTeX copy (${label}): every page but the last is filled down to the foot of the text`, !short.length, JSON.stringify({ short, frameLow, lows: Array.from({ length: B.pages }, (_, k) => Math.round(low(k + 1))) }));
      poppler('pdftoppm', ['-r', '80', '-png', target, out(`latex-${name}-fr`)]);
      console.log(`note   LaTeX copy (${label}): ${A.pages} pages became ${B.pages}; ${summary.split('\n').filter(l => l.startsWith('Fonts')).join(' ')}`);
    }
  } finally {
    delete process.env.MORAX_TRANSLATION_URL;
    server.close();
    if (second && !second.isDestroyed()) second.close();
  }
}

// Updates. The pure parts are checked directly. Then, in a development copy (a packaged app ignores
// MORAX_UPDATE_URL), a release on 127.0.0.1 is checked, downloaded and installed as an AppImage over a file in the
// smoke folder: first by calling updater.js, then through the bridge as the page does, with a second window whose
// unsaved changes make it ask first. Nothing reaches the internet, and Morax never restarts (setFinishUpdate).
async function updateChecks({ ok, page, waitFor, fixtures, internals }) {
  const startup = await page('return window.inkwellNative.checkUpdate({ startup: true })');
  ok('updates: no check when the smoke test starts', startup?.skipped === true && startup.available === false, JSON.stringify(startup));

  const order = [['1.4.0', '1.3.0', 1], ['1.3.0', '1.3.0', 0], ['v1.10.0', '1.9.9', 1], ['1.3.0', '1.3.1', -1], ['2.0.0', '10.0.0', -1],
    ['1.4.0-beta.1', '1.4.0', -1], ['1.4.0-beta.2', '1.4.0-beta.10', -1], ['1.4.0-alpha', '1.4.0-1', 1], ['1.4.0+build.5', '1.4.0', 0],
    ['1.4', '1.3.0', null], ['', '1.0.0', null], ['1.4.0.1', '1.0.0', null], ['01.4.0', '1.0.0', null], [null, '1.0.0', null]];
  const wrong = order.filter(([a, b, want]) => updater.compareVersions(a, b) !== want);
  ok('updates: semantic version order', !wrong.length, JSON.stringify(wrong));

  const LIST = '/.\n/opt\n/opt/Morax\n/opt/Morax/morax\n';
  const kinds = [
    ['the Windows installer', { platform: 'win32', execPath: 'C:\\Users\\a\\AppData\\Local\\Programs\\Morax\\Morax.exe', isFile: p => p.endsWith('\\Uninstall Morax.exe') }, 'windows'],
    ['Windows, unpacked by hand', { platform: 'win32', execPath: 'C:\\Tools\\Morax\\Morax.exe', isFile: () => false }, null],
    ['an AppImage', { platform: 'linux', execPath: '/tmp/.mount_InkwAB/morax', env: { APPIMAGE: '/home/a/Apps/Morax-x86_64.AppImage', APPDIR: '/tmp/.mount_InkwAB' }, isFile: () => true }, 'appimage'],
    ['APPIMAGE inherited from another AppImage', { platform: 'linux', execPath: '/opt/Morax/morax', env: { APPIMAGE: '/home/a/Other.AppImage', APPDIR: '/tmp/.mount_other' }, isFile: () => true, readText: () => '' }, null],
    ['the .deb', { platform: 'linux', execPath: '/opt/Morax/morax', env: {}, isFile: () => true, readText: () => LIST }, 'deb'],
    ['the .deb without pkexec', { platform: 'linux', execPath: '/opt/Morax/morax', env: {}, isFile: p => p !== '/usr/bin/pkexec', readText: () => LIST }, null],
    ['/opt/Morax not from dpkg', { platform: 'linux', execPath: '/opt/Morax/morax', env: {}, isFile: () => true, readText: () => '' }, null],
    ["the installer's unpacked AppImage", { platform: 'linux', execPath: '/home/a/.local/opt/morax/app/morax', env: {}, isFile: () => true, readText: () => '' }, null],
    ['a source folder', { platform: 'linux', packaged: false, execPath: '/usr/bin/electron', env: {}, isFile: () => true }, null],
    ['another processor', { platform: 'linux', arch: 'arm64', execPath: '/opt/Morax/morax', env: {}, isFile: () => true, readText: () => LIST }, null],
  ].filter(([, o, want]) => updater.detectInstall({ arch: 'x64', packaged: true, ...o }).kind !== want).map(([name]) => name);
  ok('updates: how this copy was installed', !kinds.length, kinds.join(', '));
  // (Inkwell 1.4.0's package, which its updater moved to Morax: still dpkg's inkwell-pdf, replaced at the next update)
  const bridged = updater.detectInstall({ arch: 'x64', packaged: true, platform: 'linux', execPath: '/opt/Morax/morax', env: {}, isFile: () => true,
    readText: p => p.endsWith('/inkwell-pdf.list') ? LIST : '' });
  ok('updates: a .deb still named inkwell-pdf is updated with the morax package', bridged.kind === 'deb' && bridged.package === 'inkwell-pdf', JSON.stringify(bridged));

  const names = [['windows', '1.4.0', 'Morax-Setup.exe'], ['deb', 'v1.4.0', 'morax_1.4.0_amd64.deb'], ['appimage', '1.4.0', 'Morax-x86_64.AppImage'],
    ['deb', '../1.4.0', null], ['deb', '1.4.0/x', null], ['mac', '1.4.0', null]].filter(([k, v, want]) => updater.assetName(k, v) !== want);
  ok('updates: the release file for each kind of install', !names.length, JSON.stringify(names));

  const R = updater.REPO;
  const urls = [
    [`https://api.github.com/repos/${R}/releases/latest`, 'api', true], [`https://github.com/${R}/releases/download/v1.4.0/Morax-Setup.exe`, 'asset', true],
    ['https://release-assets.githubusercontent.com/github-production-release-asset/1/a?sp=r', 'redirect', true], ['https://objects.githubusercontent.com/x', 'redirect', true],
    [`http://github.com/${R}/releases/download/v1/x`, 'asset', false], ['https://github.com/someone/else/releases/download/v1/x', 'asset', false],
    ['https://evil.example/x', 'redirect', false], ['https://api.github.com.evil.example/', 'api', false], [`https://u:p@github.com/${R}/releases/download/v1/x`, 'asset', false],
    [`https://github.com:8443/${R}/releases/download/v1/x`, 'asset', false], ['https://release-assets.githubusercontent.com/x', 'api', false], ['file:///etc/passwd', 'asset', false],
    [`https://github.com/${R}/releases/download/v1.4.0/x`, 'redirect', true], ['https://github.com/someone/else/releases/download/v1/x', 'redirect', false],
    // (the repository's path after a rename to morax, where GitHub sends the old one)
    ['https://github.com/NexusSin/morax/releases/download/v1.5.0/Morax-Setup.exe', 'asset', true], ['https://github.com/NexusSin/morax/releases/download/v1.5.0/x', 'redirect', true],
    ['https://api.github.com/repositories/1/releases/latest', 'api', true], ['https://github.com/NexusSin/moraxx/releases/download/v1/x', 'asset', false],
  ].filter(([u, kind, want]) => updater.allowedUrl(u, kind, null) !== want);
  const rel = { tag: 'v1.4.0' }, at = (name, tag = 'v1.4.0') => ({ name, url: `https://github.com/${R}/releases/download/${tag}/${name}` });
  const pinned = [[at('SHA256SUMS'), true], [at('SHA256SUMS', 'v1.3.0'), false], [{ name: 'SHA256SUMS', url: `https://github.com/${R}/releases/download/v1.4.0/other` }, false],
    [{ name: 'x', url: 'https://objects.githubusercontent.com/v1.4.0/x' }, false],
    [{ name: 'x', url: 'https://github.com/NexusSin/morax/releases/download/v1.4.0/x' }, true]].filter(([a, want]) => updater.ofRelease(a, rel, null) !== want);
  ok('updates: requests go to GitHub over HTTPS only, files to this release', !urls.length && !pinned.length, JSON.stringify({ urls, pinned }));

  const sums = updater.parseSums(`${'ab'.repeat(32)}  Morax-Setup.exe\r\n${'CD'.repeat(32)} *morax_1.4.0_amd64.deb\nabc  short\n${'ef'.repeat(32)}  ../etc/passwd\n`);
  ok('updates: SHA256SUMS is read as sha256sum writes it', sums.size === 2 && sums.get('Morax-Setup.exe') === 'ab'.repeat(32) && sums.get('morax_1.4.0_amd64.deb') === 'cd'.repeat(32), JSON.stringify([...sums]));

  const notes = updater.plainNotes("## What's Changed\r\n* **Faster** saving by @a in https://github.com/x/pull/2\n<!-- hidden -->\n<script>alert(1)</script>\n\n\n\nSee [the list](https://github.com/x).");
  const long = updater.plainNotes('word '.repeat(5000));
  ok('updates: release notes become plain text, cut to a length', notes.startsWith("What's Changed\n\u2022 Faster saving") && !/[<>]|\*\*|##|hidden|\n\n\n/.test(notes) && notes.endsWith('the list (https://github.com/x).')
    && long.length <= 8002 && long.endsWith('\u2026'), JSON.stringify(notes));

  const env = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', ProgramFiles: 'C:\\Program Files' };
  const winArgs = [['C:\\Users\\a\\AppData\\Local\\Programs\\Morax\\Morax.exe', '--updated /currentuser'], ['C:\\Program Files\\Morax\\Morax.exe', '--updated /allusers'],
    ['D:\\Apps\\Morax\\Morax.exe', '--updated']].filter(([exe, want]) => updater.windowsInstallerArgs(exe, env).join(' ') !== want);
  const [cmd, args] = updater.aptCommand('/tmp/morax-update-x/morax_1.5.0_amd64.deb');
  ok('updates: the commands that install: the Windows installer and pkexec apt-get', !winArgs.length && cmd === '/usr/bin/pkexec' && args[0] === '/usr/bin/apt-get'
    && args.slice(-4).join(' ') === 'install -y --no-remove /tmp/morax-update-x/morax_1.5.0_amd64.deb', JSON.stringify({ winArgs, cmd, args }));
  // (Inkwell 1.4.0's package, moved to Morax by its own updater: the morax package replaces it, and only it)
  const [, old] = updater.aptCommand('/tmp/morax-update-x/morax_1.5.0_amd64.deb', 'inkwell-pdf');
  ok('updates: an install still named inkwell-pdf gets the morax package, which removes inkwell-pdf by name', !old.includes('--no-remove')
    && old.slice(-4).join(' ') === 'install -y /tmp/morax-update-x/morax_1.5.0_amd64.deb inkwell-pdf-' && updater.assetName('deb', '1.5.0') === 'morax_1.5.0_amd64.deb', JSON.stringify(old));

  const bad = [undefined, {}, { startup: true }, 'x', [], { startup: 'yes' }, { startup: true, url: 'https://evil.example' }].map(o => { try { return updater.checkOptions(o).startup; } catch { return 'refused'; } });
  ok('updates: the check takes { startup } and nothing else', JSON.stringify(bad) === '[false,false,true,"refused","refused","refused","refused"]', JSON.stringify(bad));

  if (app.isPackaged) return;
  const next = '99.0.0';
  const appImage = crypto.randomBytes(3 * 1024 * 1024 + 123);
  const hex = b => crypto.createHash('sha256').update(b).digest('hex');
  const list = `${hex(appImage)}  Morax-x86_64.AppImage\n${'0'.repeat(64)}  morax_${next}_amd64.deb\n`;
  let base = '';
  const asset = (name, size, at = `/dl/${name}`) => ({ name, size, browser_download_url: base + at });
  const release = assets => JSON.stringify({ tag_name: `v${next}`, html_url: `${base}/releases/tag/v${next}`, published_at: '2026-12-30T12:00:00Z', draft: false, prerelease: false,
    body: "## What's Changed\r\n* **Updates** from inside the app by @a in https://github.com/x/pull/1\n<!-- hidden -->\n<img src=x onerror=alert(1)>", assets });
  const server = http.createServer((req, res) => {
    const send = (status, body = '', headers = {}) => { res.writeHead(status, headers); res.end(body); };
    switch (req.url) {
      case '/latest': return send(200, release([asset('Morax-x86_64.AppImage', appImage.length), asset(`morax_${next}_amd64.deb`, 2048), asset('SHA256SUMS', list.length)]));
      case '/latest-old': return send(200, JSON.stringify({ tag_name: 'v0.0.1', assets: [] }));
      case '/latest-elsewhere': return send(200, release([asset('Morax-x86_64.AppImage', appImage.length, '/away'), asset('SHA256SUMS', list.length)]));
      case '/latest-short': return send(200, release([asset('Morax-x86_64.AppImage', 1000), asset('SHA256SUMS', list.length)]));   // GitHub says 1000 bytes
      case '/latest-nosums': return send(200, release([asset('Morax-x86_64.AppImage', appImage.length)]));
      case '/dl/Morax-x86_64.AppImage': return send(302, '', { location: `${base}/files/app` });   // like github.com: a redirect to the file
      case '/files/app': return send(200, appImage, { 'content-length': String(appImage.length) });
      case `/dl/morax_${next}_amd64.deb`: return send(200, crypto.randomBytes(2048));
      case '/dl/SHA256SUMS': return send(200, list);
      case '/away': return send(302, '', { location: `${base.replace('127.0.0.1', 'localhost')}/files/app` });
      default: return send(404, 'not found');
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const use = p => { process.env.MORAX_UPDATE_URL = base + p; };
  const leftovers = () => fs.readdirSync(app.getPath('temp')).filter(n => n.startsWith('morax-update-')).length;
  const target = path.join(fixtures.docs, 'Morax-x86_64.AppImage');
  let other = null;
  try {
    use('/latest-old');
    const old = await updater.check();
    ok('updates: an older release is not an update', old.available === false && old.latest === '0.0.1' && !old.error, JSON.stringify(old));
    use('/latest');
    const info = await updater.check();
    ok('updates: check() finds the newer release', info.available === true && info.current === app.getVersion() && info.latest === next
      && info.url === `${base}/releases/tag/v${next}` && info.publishedAt === '2026-12-30T12:00:00.000Z', JSON.stringify(info));
    ok('updates: its notes are plain text', /^What's Changed\n\u2022 Updates from inside the app/.test(info.notes) && !/[<>]|\*\*|hidden/.test(info.notes), JSON.stringify(info.notes));
    const before = leftovers();
    const mismatch = await updater.download({ kind: 'deb' });
    ok('updates: a download whose checksum differs is refused and deleted', mismatch.ok === false && /checksum/.test(mismatch.reason) && leftovers() === before, JSON.stringify(mismatch));
    const seen = [];
    const good = await updater.download({ kind: 'appimage', onProgress: p => seen.push(p) });
    const dl = seen.filter(p => p.phase === 'download');
    ok('updates: download() follows the redirect, reports progress and checks the file', good.ok === true && good.version === next && dl.length >= 2
      && dl.at(-1).received === appImage.length && dl.at(-1).total === appImage.length && seen.at(-1).phase === 'verify', JSON.stringify({ good, events: seen.length, last: seen.at(-1) }));
    fs.writeFileSync(target, 'the old version');
    fs.chmodSync(target, 0o700);
    const inst = await updater.install({ kind: 'appimage', target, prepare: async () => true });
    ok('updates: install() replaces the AppImage, executable, and restarts it', inst.ok === true && inst.how === 'appimage' && inst.relaunch?.execPath === target
      && fs.readFileSync(target).equals(appImage) && (fs.statSync(target).mode & 0o777) === 0o755 && !fs.readdirSync(fixtures.docs).some(n => n.includes('.morax-update')), JSON.stringify(inst));
    use('/latest-elsewhere'); await updater.check();
    const away = await updater.download({ kind: 'appimage' });
    ok('updates: a redirect to another host is refused', away.ok === false && /somewhere other than GitHub/.test(away.reason), JSON.stringify(away));
    use('/latest-short'); await updater.check();
    const big = await updater.download({ kind: 'appimage' });
    ok('updates: more bytes than GitHub announced are refused', big.ok === false && /larger/.test(big.reason), JSON.stringify(big));
    use('/latest-nosums'); await updater.check();
    const nosums = await updater.download({ kind: 'appimage' });
    ok('updates: a release without SHA256SUMS is not downloaded', nosums.ok === false && /SHA256SUMS/.test(nosums.reason), JSON.stringify(nosums));
    ok('updates: refused downloads leave nothing in the temp folder', leftovers() === before, String(leftovers() - before));

    // Through the bridge, as the page does it. A second window with unsaved changes is asked first.
    use('/latest');
    let finished = null;
    internals.setUpdateInstall(() => ({ kind: 'appimage', target }));
    internals.setFinishUpdate(r => { finished = r; });
    fs.writeFileSync(target, 'the old version');
    const viaPage = await page(`const n = window.inkwellNative, phases = [];
      const off = n.onUpdateProgress(p => phases.push(p.phase));
      const info = await n.checkUpdate(), dl = await n.downloadUpdate();
      off();
      return { info, dl, phases: [...new Set(phases)] };`);
    ok('updates: the bridge checks and downloads, with progress events', viaPage.info?.available === true && viaPage.info.canInstall === true && viaPage.info.install === 'appimage'
      && viaPage.dl?.ok === true && viaPage.phases.join() === 'download,verify', JSON.stringify(viaPage));
    other = internals.createWindow({ files: [internals.fileIdFor(fixtures.pdf)] });
    const inOther = code => other.webContents.executeJavaScript(`(async () => { ${code} })()`, true);
    await waitFor(() => inOther(`return ${CANVAS_JS} && !!document.querySelector('[aria-label="Rotate page 1"]')`), 30000, 200);
    await inOther(`document.querySelector('[aria-label="Rotate page 1"]').click(); return true;`);
    await waitFor(() => internals.wins.get(other.id)?.dirty === true, 5000);
    const answer = async label => (await waitFor(() => inOther(`return [...document.querySelectorAll('.modal:not([hidden]) h2')].some(x => x.textContent.startsWith('Save changes to '))`), 10000)) >= 0
      && inOther(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === ${JSON.stringify(label)}).click(); return true;`);
    let installing = page('return window.inkwellNative.installUpdate()');
    const asked = await answer('Cancel');
    const kept = await installing;
    ok('updates: before installing, a window with unsaved changes asks; Cancel stops the update', asked && kept?.ok === false && kept.canceled === true
      && !other.isDestroyed() && fs.readFileSync(target, 'utf8') === 'the old version', JSON.stringify(kept));
    installing = page('return window.inkwellNative.installUpdate()');
    const askedAgain = await answer("Don't save");
    const went = await installing;
    await waitFor(() => finished !== null, 4000);
    ok("updates: after Don't save that window closes, the update installs and Morax restarts", askedAgain && went?.ok === true && went.how === 'appimage'
      && other.isDestroyed() && fs.readFileSync(target).equals(appImage) && finished?.execPath === target, JSON.stringify({ went, finished }));
  } finally {
    delete process.env.MORAX_UPDATE_URL;
    internals.setUpdateInstall(() => updater.detectInstall());
    server.close();
    if (other && !other.isDestroyed()) other.destroy();
  }
}

// Inkwell PDF's settings moving to Morax, on real starts of this same build: each one a new process with a throwaway
// XDG_CONFIG_HOME and HOME, started as main.js's migration check (MORAX_MIGRATION_CHECK), which shows no window,
// prints what it found and quits. Electron makes the Morax folder before main.js runs, which 1.5.0's move took for
// Morax data of its own, so it never moved anything; only a real start shows that. Linux only: elsewhere the
// profile's place can't be moved to a temporary folder, and this must never touch the person's own.
async function migrationChecks({ ok }) {
  if (process.platform !== 'linux') return;
  const { spawn } = require('node:child_process');
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'morax-migration-'));
  const start = (home, mode) => new Promise(resolve => {
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), MORAX_MIGRATION_CHECK: mode };
    delete env.MORAX_SMOKE_TEST;
    const child = spawn(process.execPath, app.isPackaged ? [] : [app.getAppPath()], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', () => {});
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
    child.on('close', () => {
      clearTimeout(timer);
      const line = out.split('\n').find(l => l.startsWith('MIGRATION-CHECK '));
      try { resolve(line ? JSON.parse(line.slice(16)) : { error: out.slice(-300) }); } catch { resolve({ error: line }); }
    });
  });
  const cfg = home => path.join(home, 'config');
  const has = (dir, ...names) => names.every(n => fs.existsSync(path.join(dir, n)));
  // An Inkwell PDF folder as Chromium really writes one: a start of this build that stores a name, renamed; then the
  // app's own files next to it.
  const inkwellFolder = async (home, name) => {
    const scratch = fs.mkdtempSync(path.join(root, 'scratch-'));
    await start(scratch, `write:${name}`);
    fs.mkdirSync(cfg(home), { recursive: true });
    fs.renameSync(path.join(cfg(scratch), 'Morax'), path.join(cfg(home), 'Inkwell PDF'));
    const old = path.join(cfg(home), 'Inkwell PDF');
    fs.writeFileSync(path.join(old, 'recent.json'), JSON.stringify(['/home/someone/a.pdf']));
    fs.mkdirSync(path.join(old, 'translation-models', 'fr_en'), { recursive: true });
    fs.writeFileSync(path.join(old, 'translation-models', 'fr_en', 'model.bin'), 'model');
  };
  try {
    // ---- a first start over an Inkwell PDF install
    const a = fs.mkdtempSync(path.join(root, 'first-'));
    await inkwellFolder(a, 'Inkwell Person');
    const first = await start(a, 'read');
    const morax = path.join(cfg(a), 'Morax');
    ok('migration (real start): Inkwell PDF\'s settings, recent files and translation models are in Morax\'s folder', first.migrated === true && first.author === 'Inkwell Person'
      && first.marker && has(morax, 'Local Storage', 'recent.json', path.join('translation-models', 'fr_en', 'model.bin')) && !first.oldLeft, JSON.stringify(first));
    // (what Electron had made before main.js ran, and that nothing in the folder was open yet)
    ok('migration (real start): it runs before anything opens the folder', Array.isArray(first.atStart?.entries) && !first.atStart.entries.some(n => ['Local Storage', 'Cookies', 'IndexedDB'].includes(n))
      && (first.atStart.open === null || first.atStart.open.length === 0), JSON.stringify(first.atStart));
    const second = await start(a, 'read');
    ok('migration (real start): the second start moves nothing and keeps the settings', second.migrated === false && second.author === 'Inkwell Person' && second.marker && !second.offer, JSON.stringify(second));

    // ---- a person who ran 1.5.0: Morax has data of its own, Inkwell's folder is still there
    const b = fs.mkdtempSync(path.join(root, 'affected-'));
    await start(b, 'write:Morax Person');
    await inkwellFolder(b, 'Inkwell Person');
    const notNow = await start(b, 'answer:no');
    ok('migration (real start): after 1.5.0 missed it, Morax offers to bring Inkwell\'s data over; "Not now" keeps things as they are',
      notNow.migrated === false && notNow.offer === 'ask' && notNow.author === 'Morax Person' && has(cfg(b), 'Inkwell PDF'), JSON.stringify(notNow));
    const yes = await start(b, 'answer:yes');
    ok('migration (real start): the second offer has "Don\'t ask again"; "Bring them over" asks the next start to do it', yes.offer === 'ask-last' && yes.migrated === false, JSON.stringify(yes));
    const after = await start(b, 'read');
    const backup = path.join(cfg(b), 'Morax (before Inkwell settings)');
    ok('migration (real start): the next start brings them over, Morax\'s own data kept beside it', after.migrated === true && after.author === 'Inkwell Person' && after.marker
      && !after.oldLeft && has(backup, 'Local Storage') && has(path.join(cfg(b), 'Morax'), 'recent.json', 'translation-models') && !after.offer, JSON.stringify(after));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

module.exports = { prepare, run, tinyPdf, translatedCopyChecks, latexCopyChecks };
