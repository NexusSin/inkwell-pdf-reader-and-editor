// Stand-ins for the hosts Inkwell can run in, injected before the page's own scripts.
import { readFileSync } from 'node:fs';
import { MODELS_FILE } from '../../scripts/translation.mjs';

// The translation models the desktop app knows (electron/translation-models.json), as its list() gives them.
const MODEL_LIST = Object.entries(JSON.parse(readFileSync(MODELS_FILE, 'utf8')).pairs)
  .map(([key, p]) => { const [from, to] = key.split('_'); return { from, to, size: p.files.reduce((s, f) => s + f.size, 0), raw: p.files.reduce((s, f) => s + f.rawSize, 0) }; });

// The Claude desktop app's installed-app window: install state, icon, window options and a print() that stays
// "open" until the test resolves it. window.__printMode = 'busy' makes the next print refuse with EBUSY.
export const claudeDesktopApp = `
window.__log = [];
window.claude = { use: async (n) => {
  if (n !== 'desktop') return null;
  return Object.freeze({
    install: Object.freeze({ state: async () => 'installed', request: async () => 'installed', open: async () => 'opened' }),
    window: Object.freeze({
      setOptions: async (o) => { window.__log.push(['setOptions', o]); return { applied: 'now', reloading: false, options: o }; },
      print: () => new Promise((res, rej) => {
        window.__log.push(['print']);
        if (window.__printMode === 'busy') { window.__printMode = ''; const e = new Error('busy'); e.code = 'EBUSY'; rej(e); return; }
        window.__printReady = true; window.__resolvePrint = (v) => { window.__printReady = false; res(v); };
      }),
    }),
    app: Object.freeze({ dock: Object.freeze({ setIcon: async (u) => { window.__log.push(['setIcon', u.length]); return { written: true }; } }) }),
  });
} };`;

// The desktop app's bridge (window.inkwellNative, docs/ARCHITECTURE.md), backed by the test fixtures.
// Every call is logged in window.__native.calls; window.__native.fire(event, ...args) plays the main process.
// update: what checkUpdate answers ('available', 'current' or 'error'; null leaves the update functions out). A test
// changes window.__native.upd: mode, delay (ms before checkUpdate answers), hold (a download stops at 40% until
// upd.release()), install (what installUpdate answers).
// models: the translation models already downloaded ("fr_en"); null leaves translation out. The models' bytes come
// from the test server's /models/<pair>/<type>, which serves the real ones from the model cache (harness.mjs). A test
// changes window.__native.tr: hold (a download stops at 40% until tr.release()), fail (a download fails with it).
// dicts: the languages whose spelling dictionary is on this computer (the test server's /dicts/<lang>/aff and dic,
// from the cached package); the others have none, so a copy into them is made without the spelling check.
// translation.typeset stands in for the desktop app's hidden window (electron/typeset.js): it draws each block's words
// in Helvetica with pdf-lib, on pages of the sizes asked for, and keeps each request in window.__native.typeset.
// typesetHold makes it wait until tr.releaseTypeset().
export function desktopBridge({ ready = [], recent = ['basic', 'second'], pick = ['second'], update = 'current', models = [], dicts = ['en'] } = {}) {
  return `
(() => {
  const N = window.__native = { calls: [], saves: [], handlers: { open: [], menu: [], close: [], progress: [], closeForUpdate: [], trProgress: [] }, dirty: null, hasDoc: null };
  const read = async id => ({ fileId: 'id-' + id, name: id + '.pdf', bytes: new Uint8Array(await (await fetch('/fixtures/' + id + '.pdf')).arrayBuffer()) });
  const idName = fileId => String(fileId).replace(/^id-/, '');
  N.fire = (ev, ...args) => N.handlers[ev].forEach(cb => cb(...args));
  N.saveResult = null;   // set by a test to force { status: 'canceled' } or an error
  const on = ev => cb => { N.handlers[ev].push(cb); return () => { N.handlers[ev] = N.handlers[ev].filter(x => x !== cb); }; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const REL = { current: '1.0.0-test', latest: '1.4.0', url: 'https://github.com/NexusSin/inkwell-pdf-reader-and-editor/releases/tag/v1.4.0', publishedAt: '2026-12-01T10:00:00Z',
    notes: "What's new\\n\\u2022 Updates from inside the app\\n\\u2022 <b>Not bold</b>: release notes are plain text", canInstall: true, install: 'deb' };
  N.upd = { mode: ${JSON.stringify(update)}, delay: 50, hold: false, release: null, cancel: null, install: { ok: true, how: 'deb' } };
  const updates = {
    checkUpdate: async o => {
      N.calls.push(['checkUpdate', o ?? null]);
      await wait(N.upd.delay);
      if (N.upd.mode === 'error') return { available: false, current: REL.current, error: "Inkwell couldn't reach GitHub. Check the internet connection and try again." };
      if (N.upd.mode === 'current') return { ...REL, available: false, latest: REL.current, notes: '' };
      return { ...REL, available: true };
    },
    downloadUpdate: () => new Promise(res => {
      N.calls.push(['downloadUpdate']);
      const total = 50 * 1048576;
      let got = 0, stopped = false;
      N.upd.cancel = () => { stopped = true; res({ ok: false, canceled: true, reason: 'Stopped.' }); };
      const step = () => {
        if (stopped) return;
        if (N.upd.hold && got >= total * 0.4) { N.upd.release = () => { N.upd.hold = false; step(); }; return; }
        got = Math.min(total, got + total * 0.2);
        N.fire('progress', { phase: 'download', received: got, total });
        if (got < total) { setTimeout(step, 60); return; }
        N.fire('progress', { phase: 'verify', received: 0, total: 0 });
        setTimeout(() => res({ ok: true, version: REL.latest }), 80);
      };
      N.fire('progress', { phase: 'download', received: 0, total });
      setTimeout(step, 60);
    }),
    cancelUpdate: () => { N.calls.push(['cancelUpdate']); N.upd.cancel?.(); },
    installUpdate: async () => {
      N.calls.push(['installUpdate']);
      N.fire('progress', { phase: 'verify', received: 0, total: 0 });
      await wait(60);
      N.fire('progress', { phase: 'install', received: 0, total: 0 });
      await wait(60);
      return N.upd.install;
    },
    onUpdateProgress: on('progress'),
    onCloseForUpdate: on('closeForUpdate'),
    keepOpenForUpdate: () => { N.calls.push(['keepOpenForUpdate']); },
  };
  N.tr = { have: new Set(${JSON.stringify(models || [])}), dicts: new Set(${JSON.stringify(dicts || [])}), hold: false, release: null, cancel: null, fail: null, typesetHold: false, releaseTypeset: null };
  N.typeset = [];
  const LIST = ${JSON.stringify(models ? MODEL_LIST : [])};
  const key = p => p.from + '_' + p.to;
  const translation = Object.freeze({
    list: async () => { N.calls.push(['translation.list']); return LIST.map(p => ({ from: p.from, to: p.to, size: p.size, downloaded: N.tr.have.has(key(p)), onDisk: N.tr.have.has(key(p)) ? p.raw : 0, dict: N.tr.dicts.has(p.to) ? { size: 200000, downloaded: true, license: '(MIT AND BSD)' } : null })); },
    dictionary: async lang => {
      N.calls.push(['translation.dictionary', lang]);
      const get = async k => { const r = await fetch('/dicts/' + lang + '/' + k); if (!r.ok) throw new Error('This dictionary is not downloaded.'); return new Uint8Array(await r.arrayBuffer()); };
      return { aff: await get('aff'), dic: await get('dic') };
    },
    download: pairs => new Promise(res => {
      N.calls.push(['translation.download', pairs.map(key)]);
      const todo = pairs.filter(p => !N.tr.have.has(key(p))), total = todo.reduce((s, p) => s + LIST.find(x => key(x) === key(p)).size, 0);
      let got = 0, stopped = false;
      N.tr.cancel = () => { stopped = true; res({ ok: false, canceled: true, reason: 'Stopped.' }); };
      const step = () => {
        if (stopped) return;
        if (N.tr.fail) { res({ ok: false, reason: N.tr.fail }); return; }
        if (N.tr.hold && got >= total * 0.4) { N.tr.release = () => { N.tr.hold = false; step(); }; return; }
        got = Math.min(total, got + total * 0.2);
        N.fire('trProgress', { received: Math.round(got), total });
        if (got < total) { setTimeout(step, 50); return; }
        todo.forEach(p => N.tr.have.add(key(p)));
        setTimeout(() => res({ ok: true }), 30);
      };
      N.fire('trProgress', { received: 0, total });
      setTimeout(step, 50);
    }),
    cancel: () => { N.calls.push(['translation.cancel']); N.tr.cancel?.(); },
    onProgress: on('trProgress'),
    model: async p => {
      N.calls.push(['translation.model', key(p)]);
      if (!N.tr.have.has(key(p))) throw new Error('This model is not downloaded.');
      const get = async type => { const r = await fetch('/models/' + key(p) + '/' + type); if (!r.ok) throw new Error('No ' + type + ' for ' + key(p) + ' in the model cache'); return new Uint8Array(await r.arrayBuffer()); };
      const model = await get('model'), lex = await get('lex'), vocab = await get('vocab').then(v => [v], () => Promise.all([get('srcvocab'), get('trgvocab')]));
      return { model, lex, vocab, precision: 'int8shiftAlphaAll' };
    },
    remove: async lang => { N.calls.push(['translation.remove', lang]); for (const k of [...N.tr.have]) if (k.split('_').includes(lang)) N.tr.have.delete(k); },
    font: async (name, opts) => {
      N.calls.push(['translation.font', name]);
      const r = await fetch('/sysfonts/' + encodeURIComponent(name) + (opts?.truetype ? '?tt=1' : ''));
      return r.ok ? { name: r.headers.get('x-font-name'), bytes: new Uint8Array(await r.arrayBuffer()) } : null;
    },
    typeset: async req => {
      N.calls.push(['translation.typeset', { lang: req.lang, pages: req.pages.length, fonts: req.fonts.length }]);
      N.typeset.push(req);
      if (N.tr.typesetHold) await new Promise(r => { N.tr.releaseTypeset = r; });
      const { PDFDocument, StandardFonts, rgb } = window.PDFLib, doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
      for (const p of req.pages) {
        const pg = doc.addPage([p.w, p.h]);
        for (const b of p.blocks) {
          const text = b.spans.map(s => s.text).join('').replace(/[^\x20-\x7e\u00a0-\u00ff]/g, '?');
          const c = parseInt(b.style.color.slice(1), 16);
          if (text.trim()) pg.drawText(text, { x: b.x, y: p.h - b.y - b.size, size: b.size, font, maxWidth: b.w, lineHeight: b.line, color: rgb((c >> 16) / 255, (c >> 8 & 255) / 255, (c & 255) / 255) });
        }
      }
      return await doc.save();
    },
  });
  window.inkwellNative = Object.freeze({
    ...(N.upd.mode ? updates : {}),
    ...(${JSON.stringify(!!models)} ? { translation } : {}),
    platform: 'linux', version: '1.0.0-test',
    ready: async () => { N.calls.push(['ready']); return Promise.all(${JSON.stringify(ready)}.map(read)); },
    onOpenFiles: on('open'),
    openDialog: async () => { N.calls.push(['openDialog']); return Promise.all(${JSON.stringify(pick)}.map(read)); },
    openInNewWindow: fileId => { N.calls.push(['openInNewWindow', fileId]); },
    setHasDocument: has => { N.hasDoc = has; },
    fileIdForDrop: file => { N.calls.push(['fileIdForDrop', file.name]); return 'id-dropped'; },
    save: async req => {
      N.calls.push(['save', { fileId: req.fileId, suggestedName: req.suggestedName, saveAs: req.saveAs, size: req.bytes.length }]);
      N.saves.push(req.bytes);
      if (N.saveResult) return N.saveResult;
      return { status: 'saved', fileId: req.saveAs || !req.fileId ? 'id-saved-as' : req.fileId, name: req.saveAs || !req.fileId ? 'saved-copy.pdf' : idName(req.fileId) + '.pdf' };
    },
    exportFile: async req => { N.calls.push(['exportFile', { suggestedName: req.suggestedName, size: req.bytes.length }]); N.exported = req.bytes; return { status: 'saved', fileId: 'id-export', name: req.suggestedName }; },
    recent: Object.freeze({
      list: async () => ${JSON.stringify(recent)}.map(id => ({ fileId: 'id-' + id, name: id + '.pdf', folder: '/home/test/Documents' })),
      open: async fileId => { N.calls.push(['recent.open', fileId]); if (fileId === 'id-gone') throw new Error('gone'); return read(idName(fileId)); },
      clear: async () => { N.calls.push(['recent.clear']); },
    }),
    setDirty: d => { N.dirty = d; },
    onCloseRequested: on('close'),
    close: () => { N.calls.push(['close']); },
    print: async () => { N.calls.push(['print']); return true; },
    printers: async () => [{ name: 'office-laser', displayName: 'Office Laser', description: '', isDefault: true }, { name: 'pdf-writer', displayName: 'PDF Writer', description: '', isDefault: false }],
    printTo: async req => { N.calls.push(['printTo', req]); return N.printResult || { ok: true }; },
    // the title bar's menus: a small File and View menu, as main.js would send them
    menuModel: async () => [
      { label: 'File', items: [{ id: '0.0', label: 'Open…', keys: 'Ctrl+O' }, { sep: true }, { label: 'Open Recent', items: [{ id: '0.2.0', label: 'basic.pdf' }] }, { sep: true }, { id: '0.4', label: 'Print…', keys: 'Ctrl+P' }] },
      { label: 'Edit', items: [{ id: '1.0', label: 'Undo', keys: 'Ctrl+Z' }, { id: '1.1', label: 'Redo', keys: 'Ctrl+Shift+Z' }] },
      { label: 'View', items: [{ id: '2.0', label: 'Zoom In', keys: 'Ctrl+=' }, { id: '2.1', label: 'Show Sidebar', check: true, on: true }] },
      { label: 'Document', items: [{ id: '3.0', label: 'Document Properties…', keys: 'Ctrl+D' }] },
      { label: 'Window', items: [{ id: '4.0', label: 'Minimize' }] },
      { label: 'Help', items: [{ id: '5.0', label: 'Keyboard Shortcuts' }, { id: '5.1', label: 'About Inkwell PDF' }] },
    ],
    menuPick: async at => { N.calls.push(['menuPick', at]); return true; },
    titleBar: async c => { N.calls.push(['titleBar', c]); return true; },
    onMenu: on('menu'),
  });
})();`;
}
