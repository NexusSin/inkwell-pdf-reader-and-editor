import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';   // build-web.mjs swaps this for the CDN copy
const PDFJS_BASE = new URL('./vendor/pdfjs/', import.meta.url).href;   // build-web.mjs swaps this for the CDN copy
const PDFJS_DATA = PDFJS_BASE;   // CMaps and standard fonts; build-web.mjs points this at a CDN that hosts them
pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'pdf.worker.min.mjs';
// Asian text in PDFs without embedded fonts needs the CMaps; the 14 standard fonts need their font data.
const PDFJS_ASSETS = { cMapUrl: PDFJS_DATA + 'cmaps/', cMapPacked: true, standardFontDataUrl: PDFJS_DATA + 'standard_fonts/' };
const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, LineCapStyle, LineJoinStyle, PDFHexString, PDFString, PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFNumber } = window.PDFLib;

/* ================= helpers ================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const SVGNS = 'http://www.w3.org/2000/svg';
function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids) if (c != null) n.append(c);
  return n;
}
function sv(tag, attrs = {}) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  return n;
}
function icon(name) { const s = sv('svg', { class: 'i', 'aria-hidden': 'true' }); s.append(sv('use', { href: '#i-' + name })); return s; }
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
let seq = 0; const nid = (p = 'a') => p + (++seq).toString(36) + Math.random().toString(36).slice(2, 5);
const r2 = n => Math.round(n * 100) / 100;
const HEX = /^#[0-9a-f]{6}$/i;
function toRgb(hex) { if (!HEX.test(hex)) hex = '#000000'; const n = parseInt(hex.slice(1), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); }
function dataUrlBytes(url) { const b = atob(url.slice(url.indexOf(',') + 1)); const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; }
const loadImg = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('That image could not be read.')); im.src = src; });
const readDataUrl = file => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(file); });
const isPdfFile = f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* ================= constants & state ================= */
const AT = { TEXT: 1, LINK: 2, WIDGET: 20 };   // pdf.js AnnotationType values
const INK = [['#1B1F2A', 'Black'], ['#1F3A93', 'Blue'], ['#C2261B', 'Red'], ['#1D7A46', 'Green'], ['#C25E00', 'Orange'], ['#6B2FA3', 'Purple']];
const MARK = [['#FFE14D', 'Yellow'], ['#8EEA88', 'Green'], ['#7FD3FF', 'Blue'], ['#FF9ECF', 'Pink'], ['#FFB866', 'Orange']];
const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64];
const WIDTHS = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12];
const FONT_CSS = { helv: 'Helvetica, Arial, "Liberation Sans", sans-serif', times: '"Times New Roman", Times, "Liberation Serif", serif', cour: '"Courier New", Courier, "Liberation Mono", monospace' };
const BASELINE = { helv: 0.947, times: 0.938, cour: 0.867 }; // first baseline below the top of a 1.2 line box, in em
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8];
// Typed signature and initials styles, in the order they are offered (the first three keep their old places, which a
// saved choice refers to). k evens out their sizes: each face draws a name at about the same height.
const SIG_FONTS = [{ name: 'Mrs Saint Delafield', k: 1.3 }, { name: 'Homemade Apple', k: 0.62 }, { name: 'Caveat', k: 1 },
  { name: 'Great Vibes', k: 1 }, { name: 'Allura', k: 1.15 }, { name: 'Pinyon Script', k: 1.1 }, { name: 'Alex Brush', k: 1.05 },
  { name: 'Herr Von Muellerhoff', k: 1.2 }, { name: 'Sacramento', k: 1.25 }, { name: 'Monsieur La Doulaise', k: 0.82 },
  { name: 'Dancing Script', k: 0.9 }, { name: 'La Belle Aurore', k: 0.95 }, { name: 'Cedarville Cursive', k: 0.8 }];

const S = {
  docs: [], pages: [], scale: 1, fit: 'auto', cur: 0,
  tool: 'select', pending: null, selected: null, editing: null, notePop: null,
  history: [], future: [], dirty: false, fileName: '', isSample: false,
  style: { text: { color: '#1B1F2A', size: 12, font: 'helv' }, draw: { color: '#1F3A93', width: 2 }, rect: { color: '#C2261B', width: 2 }, highlight: { color: '#FFE14D' }, markup: { color: '#C2261B' }, mark: { color: '#1B1F2A' }, textbox: { color: '#C2261B', size: 11, font: 'helv' } },
  shape: 'rect', poly: null,   // the Shapes tool's current shape, and a polygon being drawn
  tbKind: 'box', markKind: 'check',
  layout: 'continuous', cover: false, viewRot: 0, present: null,
  measureKind: 'distance', pageColors: null,   // the Measure tool's kind; page colours for dark or high-contrast reading   // page layout, view-only rotation, full-screen state   // the Text box tool's kind (box or callout) and the Marks tool's mark
  search: { q: '', results: [], idx: -1, index: new Map(), token: 0, scrollPending: null },
};
const views = new Map();     // page key -> view record
const proxies = new Map();   // "doc:index" -> PDFPageProxy (or a promise of one)
const thumbCache = new Map();

const viewer = $('#viewer'), pagesEl = $('#pages'), thumbsEl = $('#thumbs');
// The desktop app's bridge (docs/ARCHITECTURE.md). Without it, files come from the browser's picker and save as downloads.
const native = typeof window.inkwellNative?.ready === 'function' ? window.inkwellNative : null;
const downloadsP = typeof window.claude?.use === 'function'
  ? Promise.race([window.claude.use('downloads').catch(() => null), new Promise(r => setTimeout(() => r(null), 15000))])
  : Promise.resolve(null);

/* ================= viewport math (mirrors pdf.js PageViewport) ================= */
function makeVP(view, rotation, scale, uu = 1) {
  const s = scale * uu;
  const cx = (view[2] + view[0]) / 2, cy = (view[3] + view[1]) / 2;
  let A, B, C, D;
  switch (((rotation % 360) + 360) % 360) {
    case 90: A = 0; B = 1; C = 1; D = 0; break;
    case 180: A = -1; B = 0; C = 0; D = 1; break;
    case 270: A = 0; B = -1; C = -1; D = 0; break;
    default: A = 1; B = 0; C = 0; D = -1;
  }
  let ox, oy, w, hh;
  if (A === 0) { ox = Math.abs(cy - view[1]) * s; oy = Math.abs(cx - view[0]) * s; w = (view[3] - view[1]) * s; hh = (view[2] - view[0]) * s; }
  else { ox = Math.abs(cx - view[0]) * s; oy = Math.abs(cy - view[1]) * s; w = (view[2] - view[0]) * s; hh = (view[3] - view[1]) * s; }
  const t = [A * s, B * s, C * s, D * s, ox - A * s * cx - C * s * cy, oy - B * s * cx - D * s * cy];
  const det = t[0] * t[3] - t[1] * t[2];
  return {
    width: w, height: hh, scale: s, rotation: ((rotation % 360) + 360) % 360,
    toView: (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]],
    toPdf: (vx, vy) => { const X = vx - t[4], Y = vy - t[5]; return [(t[3] * X - t[2] * Y) / det, (-t[1] * X + t[0] * Y) / det]; },
  };
}
const totalRot = p => (p.baseRot + p.rot) % 360;
const dispRot = p => (totalRot(p) + S.viewRot) % 360;   // rotate view: on screen only, never saved
const pageVP = p => makeVP(p.view, dispRot(p), S.scale, p.userUnit);
const pageByKey = key => S.pages.find(p => p.key === key);
const indexOfKey = key => S.pages.findIndex(p => p.key === key);
function rotVec(x, y, deg) { const r = deg * Math.PI / 180, c = Math.round(Math.cos(r) * 1e9) / 1e9, s = Math.round(Math.sin(r) * 1e9) / 1e9; return [x * c - y * s, x * s + y * c]; }
const rotDelta = (vp, a) => (((vp.rotation - (a.rot || 0)) % 360) + 360) % 360;
function boundsOf(pts) { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
function boxView(a, vp) { const [x0, y0] = vp.toView(a.x0, a.y0), [x1, y1] = vp.toView(a.x1, a.y1); return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]; }
function viewRectToBox(l, t, r, b, vp) { const [ax, ay] = vp.toPdf(l, t), [bx, by] = vp.toPdf(r, b); return { x0: r2(Math.min(ax, bx)), y0: r2(Math.min(ay, by)), x1: r2(Math.max(ax, bx)), y1: r2(Math.max(ay, by)) }; }

/* ================= UI feedback ================= */
function toast(msg, kind = '') {
  if (!msg) return;   // (a declined question, Declined, has nothing to say)
  const t = h('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status', text: msg });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6500 : 3200);
}
let busyCount = 0;
function setBusy(on, msg = '') { busyCount = Math.max(0, busyCount + (on ? 1 : -1)); $('#busyBar').hidden = busyCount === 0; $('#status').textContent = busyCount ? msg : ''; }
function updateDirty() { $('#dirtyDot').hidden = !S.dirty; $('#btnSave').classList.toggle('dirty-now', !!S.dirty); syncHost(); }
const hasRealDoc = () => S.pages.length > 0 && !S.isSample;
// the window title and the desktop app's view of this window: unsaved changes, and whether a document is shown
function syncHost() {
  document.title = S.fileName ? `${S.dirty && !S.isSample ? '\u2022 ' : ''}${S.fileName} \u2013 Inkwell PDF` : 'Inkwell PDF';
  if (native) { native.setDirty(S.dirty && !S.isSample); native.setHasDocument(hasRealDoc()); }
}
let editRev = 0;   // bumps on every change, so a save only clears "unsaved" if nothing changed while it ran
function markDirty() { S.dirty = true; editRev++; updateDirty(); refreshComments(); }   // every edit passes here, so the comments list follows them all
function updateUndo() { $('#btnUndo').disabled = !S.history.length; $('#btnRedo').disabled = !S.future.length; }
function updateTitle() { $('#fileName').textContent = S.fileName || 'No document'; $('#fileName').title = S.fileName; $('#sampleChip').hidden = !S.isSample; updateDirty(); }

/* ================= dialogs ================= */
const modalStack = [];
function openModal(m, onCancel) {
  m.hidden = false;
  modalStack.push({ m, onCancel, ret: document.activeElement });
  setTimeout(() => {
    const f = $$('[data-autofocus], input:not([type=hidden]):not([type=file]):not([type=checkbox]), [role=tab][aria-selected=true], .btn.primary', m).find(x => x.offsetParent !== null);
    f?.focus();
  }, 0);
}
function closeModal(m, silent = false) {
  const i = modalStack.findIndex(x => x.m === m); if (i < 0) return;
  const [x] = modalStack.splice(i, 1); m.hidden = true;
  if (!silent) x.onCancel?.();
  x.ret?.focus?.({ preventScroll: true });
}
for (const m of $$('.modal')) {
  m.addEventListener('pointerdown', e => { if (e.target === m) closeModal(m); });
  for (const b of $$('[data-close]', m)) b.addEventListener('click', () => closeModal(m));
}
// A dialog built on demand. Resolves with the pressed button's value, or null when dismissed (Escape, backdrop, close).
function dialog({ title, body, buttons = [{ label: 'OK', value: true, primary: true }], size = 'small', onOpen }) {
  return new Promise(resolve => {
    const tid = nid('dt');
    let settled = false, m;
    const done = v => { if (settled) return; settled = true; closeModal(m, true); m.remove(); resolve(v); };
    const closeBtn = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Close', title: 'Close' }, icon('close'));
    const sheet = h('div', { class: 'sheet' + (size ? ' ' + size : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid },
      h('div', { class: 'sheet-head' }, h('h2', { id: tid, text: title }), closeBtn),
      typeof body === 'string' ? h('p', { text: body }) : body,
      buttons.length ? h('div', { class: 'sheet-foot' }, h('div', { class: 'spacer' }), ...buttons.map(b => h('button', { class: 'btn ' + (b.primary ? 'primary' : 'outline') + (b.danger ? ' danger' : ''), type: 'button', text: b.label, onclick: () => done(b.value) }))) : null);
    m = h('div', { class: 'modal' }, sheet);
    m.addEventListener('pointerdown', e => { if (e.target === m) closeModal(m); });
    closeBtn.addEventListener('click', () => closeModal(m));
    document.body.append(m);
    openModal(m, () => { if (!settled) { settled = true; m.remove(); resolve(null); } });
    onOpen?.(sheet, done);
  });
}
function confirmDialog({ title, body, ok }) {
  return new Promise(resolve => {
    $('#cfTitle').textContent = title; $('#cfBody').textContent = body; $('#cfOk').textContent = ok || 'OK';
    $('#cfOk').onclick = () => { closeModal($('#cfModal'), true); resolve(true); };
    openModal($('#cfModal'), () => resolve(false));
  });
}
function askPassword(name, wrong) {
  return new Promise(resolve => {
    $('#pwMsg').textContent = wrong ? 'That password did not work. Check it and try again.' : `${name} is protected. Enter its password to open it.`;
    $('#pwInput').value = '';
    $('#pwForm').onsubmit = e => { e.preventDefault(); closeModal($('#pwModal'), true); resolve($('#pwInput').value); };
    openModal($('#pwModal'), () => resolve(null));
  });
}

/* ================= history ================= */
const snapshot = () => S.pages.map(p => ({ ...p, annots: p.annots.slice() }));
function pushHistory(snap) { S.history.push(snap); if (S.history.length > 150) S.history.shift(); S.future = []; updateUndo(); }
// A tool that places an item leaves it selected, with its handles, so it can be sized and styled straight away (the
// tool stays on for the next one). Freehand strokes, highlights and text are not selected, so work on them goes on.
const PLACED = a => (a.type === 'box' && !['highlight', 'underline', 'strike'].includes(a.kind)) || a.type === 'image' || a.type === 'line' || a.type === 'poly' || a.type === 'textbox';
function commitAnnots(key, fn) {
  endTransientEdits(); const p = pageByKey(key); if (!p) return; pushHistory(snapshot());
  const had = new Set(p.annots.map(a => a.id)); fn(p);
  const added = p.annots.filter(a => !had.has(a.id));
  if (S.tool !== 'select' && added.length === 1) {
    const prev = S.selected;
    if (PLACED(added[0])) S.selected = { key, id: added[0].id, placed: true }; else if (prev?.placed) S.selected = null;
    if (prev && prev.key !== key) { const pp = pageByKey(prev.key); if (pp) renderOverlays(pp); }
  }
  markDirty(); renderOverlays(p); updateOptions(); refreshComments();
}
function commitStructure(fn) { endTransientEdits(); pushHistory(snapshot()); fn(); markDirty(); refreshAll(); }
function endTransientEdits() { if (S.editing) finishEdit(S.editing.el); if (S.notePop) closeNote(); }
function undo() { endTransientEdits(); if (!S.history.length) return; S.future.push(snapshot()); S.pages = S.history.pop(); markDirty(); refreshAll(); updateUndo(); }
function redo() { endTransientEdits(); if (!S.future.length) return; S.history.push(snapshot()); S.pages = S.future.pop(); markDirty(); refreshAll(); updateUndo(); }

/* ================= loading documents ================= */
function getProxy(p) {
  const k = p.doc + ':' + p.index;
  let pr = proxies.get(k);
  if (!pr) { pr = S.docs[p.doc].pdf.getPage(p.index + 1); proxies.set(k, pr); }
  return pr;
}
async function loadPdf(bytes, name) {
  // maxImageSize caps decoded image pixels, so a tiny file declaring a gigantic image cannot exhaust memory
  const task = pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, maxImageSize: 64 * 1024 * 1024, ...PDFJS_ASSETS });
  // the password typed to open it is kept with the open document (and only there), since decrypting the file for a
  // change needs it again (libLoad)
  let password = null;
  task.onPassword = (update, reason) => {
    askPassword(name, reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD).then(pw => { if (pw == null) task.destroy(); else { password = pw; update(pw); } });
  };
  const pdf = await task.promise;
  let fields = null, perms = null;
  try { fields = await pdf.getFieldObjects(); } catch { /* no form */ }
  try { perms = await pdf.getPermissions(); } catch { perms = []; }   // (when pdf.js cannot tell, it is taken as encrypted)
  return { name, pdf, bytes, fields, password, perms, encrypted: perms !== null };
}
async function pagesFor(doc, d) {
  const pages = [], prox = [], n = doc.pdf.numPages;
  for (let start = 0; start < n; start += 24) {   // fetch page sizes in batches rather than one round trip at a time
    const batch = await Promise.all(Array.from({ length: Math.min(24, n - start) }, (_, j) => doc.pdf.getPage(start + j + 1)));
    batch.forEach((pg, j) => {
      prox.push(pg);
      pages.push({ key: nid('p'), doc: d, index: start + j, view: pg.view.slice(), userUnit: pg.userUnit || 1, baseRot: pg.rotate || 0, rot: 0, annots: [] });
    });
  }
  return { pages, prox };
}
function openErrorText(e) {
  if (e?.name === 'InvalidPDFException') return 'The file looks damaged, or it is not a PDF.';
  if (e?.name === 'PasswordException') return 'It needs a password.';
  return e?.message || 'Something went wrong while reading it.';
}
const cancelled = e => e?.name === 'PasswordException' || /destroyed|terminated|aborted/i.test(e?.message || '');
async function openDocument(bytes, name, opts = {}) {
  setBusy(true, 'Opening ' + name + '\u2026');
  try {
    let doc, built;
    try { doc = await loadPdf(bytes, name); built = await pagesFor(doc, 0); }
    catch (e) { doc?.pdf.destroy().catch(() => {}); if (!cancelled(e)) toast(`Couldn't open ${name}. ${openErrorText(e)}`, 'error'); return false; }
    endTransientEdits(); closeSearch(); setTool('select');
    for (const d of S.docs) d.pdf.destroy().catch(() => {});
    for (const v of views.values()) { v.task?.cancel(); pageIO.unobserve(v.el); v.el.remove(); }
    views.clear(); proxies.clear(); thumbCache.clear(); fileAnnotCache.clear(); commentEditing = null; teCache.clear();
    if (!printing) clearPrint();   // pages kept from a refused print belong to the document being closed
    built.prox.forEach((pg, i) => proxies.set('0:' + i, pg));
    S.docs = [doc]; S.pages = built.pages; S.history = []; S.future = []; S.dirty = false; S.selected = null; S.cur = 0;
    S.fileName = name; S.isSample = !!opts.sample; S.search.index = new Map(); S.fit = prefs().zoom;
    S.compare = null; document.querySelector('.cmp-chip')?.remove();
    S.fileId = opts.fileId || null; S.overwriteOk = false; S.meta = null; paneLoaded.clear(); S.viewRot = 0; viewHist.back = []; viewHist.fwd = [];   // fileId: the desktop app's handle on the file, for Save
    $('#emptyState')?.remove();
    S.scale = fitScale(S.fit);
    if (S.pane !== 'pages') loadPane(S.pane);
    refreshAll(); viewer.scrollTop = 0; viewer.scrollLeft = 0; updateTitle(); updateZoomUI(); updateUndo(); trDocument();
    return true;
  } finally { setBusy(false); }
}
async function openFileReplace(file, fileId = null) {
  if (!isPdfFile(file)) { toast(`${file.name} is not a PDF. Choose a file that ends in .pdf.`, 'error'); return; }
  if (S.dirty && !S.isSample) {
    const ok = await confirmDialog({ title: 'Discard unsaved changes?', body: `Opening ${file.name} closes ${S.fileName}. Changes you have not saved will be lost.`, ok: 'Discard and open' });
    if (!ok) return;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  await openDocument(bytes, file.name, { fileId });
}
async function appendFile(file) {
  if (!isPdfFile(file)) { toast(`${file.name} is not a PDF.`, 'error'); return; }
  if (!S.docs.length) return openFileReplace(file);
  setBusy(true, 'Adding ' + file.name + '\u2026');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const doc = await loadPdf(bytes, file.name);
    const d = S.docs.length;
    const built = await pagesFor(doc, d);
    S.docs.push(doc);
    built.prox.forEach((pg, i) => proxies.set(d + ':' + i, pg));
    const at = S.cur + 1;
    commitStructure(() => { S.pages = [...S.pages.slice(0, at), ...built.pages, ...S.pages.slice(at)]; });
    goToPage(at);
    toast(`Inserted ${built.pages.length} page${built.pages.length === 1 ? '' : 's'} from ${file.name}.`);
  } catch (e) { if (!cancelled(e)) toast(`Couldn't add ${file.name}. ${openErrorText(e)}`, 'error'); }
  finally { setBusy(false); }
}

/* ================= page DOM ================= */
const pageIO = new IntersectionObserver(entries => {
  for (const en of entries) { const v = views.get(en.target.dataset.key); if (v) v.visible = en.isIntersecting; }
  pump();
}, { root: viewer, rootMargin: '700px 0px' });

function createPageView(p) {
  const key = p.key;
  const el = h('div', { class: 'page', 'data-key': key, role: 'region' });
  const v = {
    el, cv: h('div', { class: 'cv' }), text: h('div', { class: 'textLayer' }),
    hl: sv('svg', { class: 'layer lay-hl', 'aria-hidden': 'true' }), form: h('div', { class: 'layer form' }),
    sh: sv('svg', { class: 'layer lay-sh', 'aria-hidden': 'true' }), ann: h('div', { class: 'layer ann' }),
    ovl: h('div', { class: 'layer ovl' }), pop: h('div', { class: 'layer pop' }),
    dirty: true, visible: false, busy: false, rendered: null, textLayer: null, pdfAnnots: null, painted: null, task: null, observed: false,
  };
  el.append(v.cv, v.text, v.hl, v.form, v.sh, v.ann, v.ovl, v.pop);
  v.ovl.addEventListener('pointerdown', e => onOverlayDown(e, key));
  v.ovl.addEventListener('pointermove', e => onOverlayHover(e, key));
  v.ovl.addEventListener('pointerleave', hideGhost);
  return v;
}
function sizePageView(p, v) {
  const vp = pageVP(p);
  v.el.style.width = vp.width + 'px'; v.el.style.height = vp.height + 'px';
  v.el.style.setProperty('--scale-factor', S.scale);
  const rot = dispRot(p);
  if (!v.rendered || v.rendered.scale !== S.scale || v.rendered.rot !== rot) v.dirty = true;
  // a render already running for an older zoom or rotation is wasted work: stop it so the queue moves on
  if (v.task && v.target && (v.target.scale !== S.scale || v.target.rot !== rot)) { v.task.cancel(); v.dirty = true; }
}
function syncPagesDom() {
  const keep = new Set(S.pages.map(p => p.key));
  for (const [k, v] of views) if (!keep.has(k)) { v.task?.cancel(); pageIO.unobserve(v.el); v.el.remove(); views.delete(k); }
  let prev = null;
  S.pages.forEach((p, i) => {
    let v = views.get(p.key);
    if (!v) { v = createPageView(p); views.set(p.key, v); }
    const ref = prev ? prev.nextSibling : pagesEl.firstChild;
    if (ref !== v.el) pagesEl.insertBefore(v.el, ref);
    if (!v.observed) { pageIO.observe(v.el); v.observed = true; }
    prev = v.el;
    v.el.setAttribute('aria-label', `Page ${i + 1} of ${S.pages.length}`);
    sizePageView(p, v);
  });
  updateSpread();
}
// The tools, their options and the All tools panel belong to a document: with none open they are not shown.
function syncDocChrome() { document.documentElement.classList.toggle('no-doc', !S.pages.length); }
function refreshAll() {
  syncDocChrome();
  syncToolTiles();   // the tools panel's tiles work once there are pages
  if (S.selected && !selAnnot()) S.selected = null;
  syncPagesDom();
  for (const p of S.pages) renderOverlays(p);
  if (S.search.results.length) { const keys = new Set(S.pages.map(p => p.key)); S.search.results = S.search.results.filter(r => keys.has(r.key)); S.search.idx = Math.min(S.search.idx, S.search.results.length - 1); updateSearchCount(); }
  S.cur = clamp(S.cur, 0, Math.max(0, S.pages.length - 1));
  buildThumbs(); updateNav(); updateOptions(); updateUndo(); updateVisibility(); pump(); refreshComments();
}

/* ---------- rendering queue ---------- */
let active = 0;
function updateVisibility() {   // geometric check, so rendering does not depend on observer timing alone
  const vr = viewer.getBoundingClientRect(), top = vr.top - 700, bottom = vr.bottom + 700;
  for (const v of views.values()) { const r = v.el.getBoundingClientRect(); v.visible = r.bottom >= top && r.top <= bottom; }
}
function pump() {
  const order = S.pages.map((p, i) => [p, Math.abs(i - S.cur)]).sort((a, b) => a[1] - b[1]);
  for (const [p] of order) {
    if (active >= 2) break;
    const v = views.get(p.key);
    if (!v || !v.visible || !v.dirty || v.busy) continue;
    v.dirty = false; v.busy = true; active++;
    renderPage(p.key, v).catch(err => { console.error('render failed', err); })
      .finally(() => { v.busy = false; active--; trimCanvases(); pump(); });
  }
}
function outputRatio(w, hh) { const dpr = Math.min(window.devicePixelRatio || 1, 2); return Math.min(dpr, Math.sqrt(14e6 / Math.max(1, w * hh))); }
async function renderPage(key, v) {
  const p0 = pageByKey(key); if (!p0) return;
  const scale = S.scale, rot = dispRot(p0);
  const vp = makeVP(p0.view, rot, scale, p0.userUnit);
  if (p0.doc === null) { v.cv.replaceChildren(); v.text.replaceChildren(); v.form.replaceChildren(); v.textLayer = null; v.rendered = { scale, rot }; return; }
  const page = await getProxy(p0);
  const pvp = page.getViewport({ scale, rotation: rot });
  const ratio = outputRatio(pvp.width, pvp.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(pvp.width * ratio)); canvas.height = Math.max(1, Math.floor(pvp.height * ratio));
  // form widgets keep their own appearance on the canvas (push buttons included); editable fields get opaque inputs on top
  const occ = S.docs[p0.doc]?.occ;   // set once someone changes a layer in the Layers pane
  const colors = S.pageColors ? { pageColors: S.pageColors } : {};
  const task = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: pvp, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0], ...(occ ? { optionalContentConfigPromise: Promise.resolve(occ) } : {}), ...colors });
  v.task = task; v.target = { scale, rot };
  try { await task.promise; }
  catch (err) { if (err?.name === 'RenderingCancelledException') return; throw err; }
  finally { if (v.task === task) v.task = null; }
  const stale = () => { const p = pageByKey(key); return !p || S.scale !== scale || dispRot(p) !== rot; };
  if (stale()) { v.dirty = true; return; }
  const p = pageByKey(key);
  v.cv.replaceChildren(canvas);
  v.text.replaceChildren(); v.painted = null;
  const tl = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: v.text, viewport: pvp });
  v.textLayer = tl;
  try { await tl.render(); } catch (err) { console.warn('text layer', err); }
  if (!v.pdfAnnots) { try { v.pdfAnnots = await page.getAnnotations({ intent: 'display' }); } catch { v.pdfAnnots = []; } }
  if (stale()) { v.dirty = true; return; }   // zoom or rotation changed during the awaits above
  buildPdfLayer(pageByKey(key) || p, v, vp);
  v.rendered = { scale, rot };
  if (S.search.results.length) { paintSearch(p, v); if (S.search.scrollPending === key) scrollToCurrentMatch(v); }
}
const CANVAS_PIXEL_BUDGET = 120e6, CANVAS_MAX = 24;   // keeps memory bounded at high zoom on big documents
function trimCanvases() {
  const px = v => { const c = v.cv.firstChild; return c ? c.width * c.height : 0; };
  const rendered = [...views.entries()].filter(([, v]) => v.cv.firstChild);
  let total = rendered.reduce((s, [, v]) => s + px(v), 0), count = rendered.length;
  if (total <= CANVAS_PIXEL_BUDGET && count <= CANVAS_MAX) return;
  const dist = k => Math.abs(indexOfKey(k) - S.cur);
  for (const [, v] of rendered.filter(([, v]) => !v.visible && !v.busy).sort((a, b) => dist(b[0]) - dist(a[0]))) {
    if (total <= CANVAS_PIXEL_BUDGET && count <= CANVAS_MAX) break;
    total -= px(v); count--;
    v.cv.replaceChildren(); v.text.replaceChildren(); v.form.replaceChildren(); v.textLayer = null; v.painted = null; v.rendered = null; v.dirty = true;
  }
}

/* ---------- things that live inside the PDF: form fields, links, comments ---------- */
// only plain https links, and none that hide the real host behind "user@" text
function safeHttpsUrl(s) { if (typeof s !== 'string') return false; try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; } }
const MAX_PDF_ANNOTS = 3000;   // a hostile file with huge annotation counts should not freeze the tab
function widgetIds(d, name) { const f = S.docs[d]?.fields?.[name]; return Array.isArray(f) ? f.filter(x => x && x.id && !x.kidIds).map(x => x.id) : []; }
function buildPdfLayer(p, v, vp) {
  v.form.replaceChildren();
  const doc = S.docs[p.doc]; if (!doc) return;
  const storage = doc.pdf.annotationStorage, sc = vp.scale;
  for (const a of (v.pdfAnnots || []).slice(0, MAX_PDF_ANNOTS)) {
    if (!Array.isArray(a.rect) || !a.rect.every(Number.isFinite)) continue;
    const [x0, y0] = vp.toView(a.rect[0], a.rect[1]), [x1, y1] = vp.toView(a.rect[2], a.rect[3]);
    const left = Math.min(x0, x1), top = Math.min(y0, y1), hh = Math.abs(y1 - y0);
    const pos = { left: left + 'px', top: top + 'px', width: Math.abs(x1 - x0) + 'px', height: hh + 'px' };
    if (a.annotationType === AT.LINK) {
      if (safeHttpsUrl(a.url)) {
        v.form.append(h('a', { class: 'lnk', href: a.url, target: '_blank', rel: 'noopener noreferrer', title: a.url, 'aria-label': 'Open link: ' + a.url, style: pos }));
      } else if (a.dest) {
        v.form.append(h('button', { class: 'lnk', type: 'button', 'aria-label': 'Go to linked page', title: 'Go to linked page', style: pos, onclick: () => goToDest(p.doc, a.dest) }));
      }
      continue;
    }
    if (a.annotationType === AT.TEXT) {
      if (a.inReplyTo) continue;   // a reply shows in the comments list, under the comment it answers
      const body = a.contentsObj?.str || '', who = a.titleObj?.str || '';
      const pin = h('button', { class: 'note-pin from-file', type: 'button', 'aria-label': 'Comment in this PDF' + (who ? ' by ' + who : ''), style: { left: pos.left, top: pos.top } }, icon('note'));
      pin.addEventListener('click', () => showFileNote(p.key, left, top, who, body));
      v.form.append(pin);
      continue;
    }
    // read-only fields and push buttons are already drawn on the canvas with their own appearance
    if (a.annotationType !== AT.WIDGET || a.hidden || a.pushButton || (a.readOnly && a.fieldType !== 'Sig')) continue;
    const name = a.fieldName || '';
    const label = a.alternativeText || name || 'Form field';
    if (a.fieldType === 'Tx') {
      const inp = a.multiLine ? h('textarea', { class: 'fw', style: pos }) : h('input', { class: 'fw', type: 'text', style: pos });
      const dfs = a.defaultAppearanceData?.fontSize;
      inp.style.fontSize = Math.max(6, dfs > 0 ? dfs * sc : Math.min(hh * 0.66, 12 * sc)) + 'px';
      if (a.textAlignment === 1) inp.style.textAlign = 'center'; else if (a.textAlignment === 2) inp.style.textAlign = 'right';
      const val = storage.getValue(a.id, { value: a.fieldValue ?? '' }).value;
      inp.value = Array.isArray(val) ? val.join(', ') : String(val ?? '');
      if (a.maxLen > 0) inp.maxLength = a.maxLen;
      inp.disabled = !!a.readOnly;
      inp.setAttribute('aria-label', label);
      inp.dataset.doc = p.doc; inp.dataset.field = name; inp.dataset.wid = a.id;
      inp.addEventListener('input', () => setTextField(p.doc, name, a.id, inp.value));
      v.form.append(inp);
    } else if (a.fieldType === 'Btn' && (a.checkBox || a.radioButton)) {
      const isRadio = !!a.radioButton;
      const inp = h('input', { class: 'fw ' + (isRadio ? 'fw-radio' : 'fw-check'), type: isRadio ? 'radio' : 'checkbox', style: pos, 'aria-label': label });
      if (isRadio) inp.name = 'r' + p.doc + ':' + name;
      const on = isRadio ? a.fieldValue === a.buttonValue : (a.exportValue != null && a.fieldValue === a.exportValue);
      inp.checked = !!storage.getValue(a.id, { value: on }).value;
      inp.disabled = !!a.readOnly;
      inp.dataset.doc = p.doc; inp.dataset.field = name; inp.dataset.wid = a.id; inp.dataset.export = String(isRadio ? a.buttonValue : a.exportValue);
      inp.addEventListener('change', () => isRadio ? setRadio(p.doc, name, a.id) : setCheckbox(p.doc, name, a.id, inp.dataset.export, inp.checked));
      v.form.append(inp);
    } else if (a.fieldType === 'Ch') {
      const sel = h('select', { class: 'fw', style: pos, 'aria-label': label });
      sel.style.fontSize = Math.max(6, Math.min(hh * 0.62, 12 * sc)) + 'px';
      if (a.multiSelect) sel.multiple = true;
      const cur = storage.getValue(a.id, { value: a.fieldValue }).value;
      const curArr = Array.isArray(cur) ? cur : cur == null || cur === '' ? [] : [cur];
      if (!a.multiSelect && !curArr.length) sel.append(h('option', { value: '', text: '' }));
      for (const o of a.options || []) {
        const opt = h('option', { value: o.exportValue, text: o.displayValue ?? o.exportValue });
        opt.selected = curArr.includes(o.exportValue) || curArr.includes(o.displayValue);
        sel.append(opt);
      }
      sel.disabled = !!a.readOnly;
      sel.addEventListener('change', () => {
        const vals = [...sel.selectedOptions].map(o => o.value);
        storage.setValue(a.id, { value: sel.multiple ? vals : (vals[0] ?? '') });
        markDirty();
      });
      v.form.append(sel);
    } else if (a.fieldType === 'Sig') {
      const b = h('button', { class: 'sig-field', type: 'button', style: { ...pos, fontSize: Math.max(9, Math.min(hh * 0.4, 14 * sc)) + 'px' }, 'aria-label': 'Sign here: ' + label }, icon('sign'), 'Sign here');
      const rect = a.rect.slice();
      b.addEventListener('click', () => openSignature(res => placeInRect(p.key, rect, res)));
      v.form.append(b);
    }
  }
}
function setTextField(d, name, id, value) {
  const storage = S.docs[d].pdf.annotationStorage;
  const ids = widgetIds(d, name); if (!ids.includes(id)) ids.push(id);
  for (const wid of ids) storage.setValue(wid, { value });
  for (const inp of $$('.fw[data-field]', pagesEl)) if (inp.dataset.doc === String(d) && inp.dataset.field === name && inp.dataset.wid !== id && inp.value !== value) inp.value = value;
  markDirty();
}
function setCheckbox(d, name, id, exp, checked) {
  const storage = S.docs[d].pdf.annotationStorage;
  storage.setValue(id, { value: checked });
  for (const f of S.docs[d].fields?.[name] || []) {
    if (!f?.id || f.id === id || f.kidIds) continue;
    const val = checked ? String(f.exportValues ?? '') === exp : false;
    storage.setValue(f.id, { value: val });
    const inp = $$('.fw-check', pagesEl).find(x => x.dataset.wid === f.id); if (inp) inp.checked = val;
  }
  markDirty();
}
function setRadio(d, name, id) {
  const storage = S.docs[d].pdf.annotationStorage;
  const ids = widgetIds(d, name); if (!ids.includes(id)) ids.push(id);
  for (const wid of ids) storage.setValue(wid, { value: wid === id });
  markDirty();
}
async function goToDest(d, dest) {
  try {
    const pdf = S.docs[d].pdf;
    const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(explicit)) return;
    const ref = explicit[0];
    const pi = ref && typeof ref === 'object' ? await pdf.getPageIndex(ref) : Number.isInteger(ref) ? ref : null;
    if (pi == null) return;
    const i = S.pages.findIndex(p => p.doc === d && p.index === pi);
    if (i >= 0) goToPage(i); else toast('That page was removed from this document.');
  } catch { toast('That link points to a place this PDF does not have.'); }
}

/* ---------- comments and markup: saved as real PDF annotations (see writeComments) ---------- */
// Comment-type items carry an author, dates, an optional comment and replies, as PDF comments are meant to.
// Everything else (typed text, signatures, images, check marks, whiteout) is drawn into the page when saving.
function isComment(a) {
  return a.type === 'markup' || a.type === 'note' || a.type === 'ink' || a.type === 'line' || a.type === 'poly' || a.type === 'textbox'
    || (a.type === 'box' && (a.kind === 'rect' || a.kind === 'oval')) || (a.type === 'image' && !!a.stamp);
}
function authorName() { const n = lsGet('inkwell.author'); return typeof n === 'string' && n.trim() ? n.trim().slice(0, 80) : 'Inkwell user'; }
function commentMeta() { const t = new Date().toISOString(); return { author: authorName(), created: t, modified: t, comment: '', replies: [] }; }
const touched = a => isComment(a) ? { ...a, modified: new Date().toISOString() } : a;
// Text markup is stored as quads in page space: [ulx, uly, urx, ury, llx, lly, lrx, lry], the corners of a line of
// text in reading orientation, which is also the QuadPoints order PDF readers expect.
function viewRectToQuad(l, t, r, b, vp) { return [...vp.toPdf(l, t), ...vp.toPdf(r, t), ...vp.toPdf(l, b), ...vp.toPdf(r, b)].map(r2); }
const quadPts = q => [[q[0], q[1]], [q[2], q[3]], [q[4], q[5]], [q[6], q[7]]];
function makeMarkup(sub, quads, quote = '') {
  return { id: nid(), type: 'markup', sub, quads, color: sub === 'highlight' ? S.style.highlight.color : S.style.markup.color, quote: quote.replace(/\s+/g, ' ').trim().slice(0, 300), ...commentMeta() };
}
// The stroke of an underline, strikeout or squiggly, in the quad's own orientation: [from, to, thickness].
function markupLine(sub, [ul, ur, ll, lr]) {
  const hgt = Math.hypot(ul[0] - ll[0], ul[1] - ll[1]);
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const t = sub === 'strikeout' ? 0.55 : 0.9;
  return [lerp(ul, ll, t), lerp(ur, lr, t), Math.max(0.6, hgt * 0.07)];
}
function squigglePts([x0, y0], [x1, y1], amp) {
  const len = Math.hypot(x1 - x0, y1 - y0); if (len < 0.5) return [[x0, y0], [x1, y1]];
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len, nx = -uy, ny = ux, step = Math.max(1, amp * 2), out = [];
  for (let d = 0, i = 0; d < len + step; d += step, i++) { const dd = Math.min(d, len), k = i % 2 ? amp : -amp; out.push([x0 + ux * dd + nx * k, y0 + uy * dd + ny * k]); }
  return out;
}
const pathOf = (pts, close) => pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join(' ') + (close ? ' Z' : '');
// An open arrowhead at p1 for a line from p0, sized to the stroke width.
function arrowHead(p0, p1, w) {
  const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), len = Math.max(7, w * 4.5), spread = Math.PI / 7;
  const a = [p1[0] - len * Math.cos(ang - spread), p1[1] - len * Math.sin(ang - spread)], b = [p1[0] - len * Math.cos(ang + spread), p1[1] - len * Math.sin(ang + spread)];
  return [a, p1, b];
}
// A cloud: the polygon's edges as a chain of outward bumps, as an SVG path in whatever space the points are in.
function cloudPath(pts, r) {
  if (pts.length < 2) return '';
  let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const sweep = area > 0 ? 0 : 1;
  const nodes = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / (r * 1.6)));
    for (let k = 0; k < n; k++) nodes.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  let d = `M${nodes[0][0].toFixed(2)} ${nodes[0][1].toFixed(2)}`;
  for (let i = 1; i <= nodes.length; i++) { const q = nodes[i % nodes.length], pr = nodes[i - 1], rr = Math.max(1, Math.hypot(q[0] - pr[0], q[1] - pr[1]) * 0.62); d += ` A${rr.toFixed(2)} ${rr.toFixed(2)} 0 0 ${sweep} ${q[0].toFixed(2)} ${q[1].toFixed(2)}`; }
  return d + ' Z';
}

/* ---------- the user's own annotations ---------- */
function inkPath(a, vp) { return a.pts.map((pt, i) => { const [x, y] = vp.toView(pt[0], pt[1]); return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1); }).join(' ') + (a.pts.length === 1 ? ' l0.01 0' : ''); }
function renderOverlays(p) {
  const v = views.get(p.key); if (!v) return;
  if (S.editing?.key === p.key) return;
  const vp = pageVP(p), sc = vp.scale;
  v.hl.replaceChildren(); v.sh.replaceChildren(); v.ann.replaceChildren();
  for (const x of v.pop.querySelectorAll('.sel-bar, .sel-handle')) x.remove();
  for (const a of p.annots) {
    if (a.type === 'box' && a.kind === 'oval') {
      const [l, t, r, b] = boxView(a, vp), sw = a.sw * sc;
      const e = { cx: (l + r) / 2, cy: (t + b) / 2, rx: Math.max(1, (r - l) / 2 - sw / 2), ry: Math.max(1, (b - t) / 2 - sw / 2), 'data-aid': a.id };
      v.sh.append(sv('ellipse', { ...e, fill: a.fill || 'none', stroke: a.stroke, 'stroke-width': sw, 'stroke-opacity': a.opacity ?? 1 }));
      v.sh.append(sv('ellipse', { ...e, class: 'strokehit', 'stroke-width': Math.max(10, sw + 8) }));
    } else if (a.type === 'box' && MARKS.has(a.kind)) {
      const [l, t, r, b] = boxView(a, vp);
      const { d, fill } = markPath(a.kind, [l, t], [r, b], (b - t) * 0.12);
      v.sh.append(sv('path', { d, fill: fill ? a.stroke : 'none', stroke: a.stroke, 'stroke-width': Math.max(1, (b - t) * 0.12), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      v.sh.append(sv('rect', { x: l, y: t, width: r - l, height: b - t, class: 'fillhit', fill: 'transparent', 'data-aid': a.id }));
    } else if (a.type === 'box' && BOX_TOOLS.has(a.kind)) {
      const [l, t, r, b] = boxView(a, vp);
      v.sh.append(sv('rect', { x: l, y: t, width: r - l, height: b - t, class: 'k-' + a.kind, 'data-aid': a.id }));
      if (a.kind !== 'redact' && b - t > 12) { const tx = sv('text', { x: l + 4, y: t + 11, class: 'k-label' }); tx.textContent = a.kind === 'link' ? (a.url || (a.page ? 'Page ' + a.page : 'Link')) : a.name; v.sh.append(tx); }
      v.sh.append(sv('rect', { x: l, y: t, width: r - l, height: b - t, class: 'fillhit', fill: 'transparent', 'data-aid': a.id }));
    } else if (a.type === 'box') {
      const [l, t, r, b] = boxView(a, vp);
      const layer = a.blend === 'multiply' ? v.hl : v.sh;
      layer.append(sv('rect', {
        x: l, y: t, width: r - l, height: b - t, 'data-aid': a.id,
        fill: a.fill || 'none', 'fill-opacity': a.fill ? (a.opacity ?? 1) : null,
        stroke: a.stroke || 'none', 'stroke-width': a.stroke ? a.sw * sc : null, 'stroke-opacity': a.stroke ? (a.opacity ?? 1) : null,
        class: a.fill ? 'fillhit' : null,
      }));
      if (!a.fill) v.sh.append(sv('rect', { x: l, y: t, width: r - l, height: b - t, 'data-aid': a.id, class: 'strokehit', 'stroke-width': Math.max(10, a.sw * sc + 8) }));
    } else if (a.type === 'markup') {
      for (const q of a.quads) {
        const P = quadPts(q).map(([x, y]) => vp.toView(x, y)), poly = [P[0], P[1], P[3], P[2]].map(pt => pt.map(n => n.toFixed(1)).join(',')).join(' ');
        if (a.sub === 'highlight') { v.hl.append(sv('polygon', { points: poly, fill: a.color, 'fill-opacity': 0.45, class: 'fillhit', 'data-aid': a.id })); continue; }
        const [p0, p1, w] = markupLine(a.sub, P);
        const d = a.sub === 'squiggly' ? pathOf(squigglePts(p0, p1, w * 0.9)) : pathOf([p0, p1]);
        v.sh.append(sv('path', { d, fill: 'none', stroke: a.color, 'stroke-width': w, 'stroke-linejoin': 'round' }));
        v.sh.append(sv('polygon', { points: poly, class: 'quadhit', 'data-aid': a.id }));
      }
    } else if (a.type === 'line' || a.type === 'poly') {
      const P = a.pts.map(([x, y]) => vp.toView(x, y)), w = a.width * sc;
      let d;
      if (a.type === 'line') d = pathOf(P) + (a.arrow ? ' ' + pathOf(arrowHead(P[0], P[1], w)) : '');
      else d = a.cloud ? cloudPath(P, Math.max(6, 10 * sc)) : pathOf(P, a.closed);
      if (a.measure && a.type === 'line') d += ' ' + measureTicks(P[0], P[1], 5 * sc).map(t => pathOf(t)).join(' ');
      v.sh.append(sv('path', { d, fill: a.fill || 'none', stroke: a.color, 'stroke-width': w, 'stroke-opacity': a.opacity ?? 1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-aid': a.id }));
      v.sh.append(sv('path', { d, class: 'strokehit', 'stroke-width': Math.max(12, w + 8), 'stroke-linecap': 'round', 'data-aid': a.id }));
      if (a.measure) { const [x, y] = labelAt(a, P); const tx = sv('text', { x, y, class: 'm-label', fill: a.color, 'text-anchor': 'middle', 'font-size': 10 * sc }); tx.textContent = measureLabel(a, pageByKey(p.key)); v.sh.append(tx); }
    } else if (a.type === 'ink') {
      const d = inkPath(a, vp);
      v.sh.append(sv('path', { d, fill: 'none', stroke: a.color, 'stroke-width': a.width * sc, 'stroke-opacity': a.opacity ?? 1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-aid': a.id }));
      v.sh.append(sv('path', { d, class: 'strokehit', 'stroke-width': Math.max(12, a.width * sc + 8), 'stroke-linecap': 'round', 'data-aid': a.id }));
    } else if (a.type === 'text') {
      const [x, y] = vp.toView(a.x, a.y);
      v.ann.append(h('div', { class: 't-annot', 'data-aid': a.id, text: a.text, style: { left: x + 'px', top: y + 'px', fontSize: a.size * sc + 'px', color: a.color, fontFamily: FONT_CSS[a.font] || FONT_CSS.helv, transform: `rotate(${rotDelta(vp, a)}deg)` } }));
    } else if (a.type === 'textedit' && a.v === 2) {
      teRender2(v, p, vp, a);
    } else if (a.type === 'textedit') {
      const [l, t, r, b] = boxView({ x0: a.box[0], y0: a.box[1], x1: a.box[2], y1: a.box[3] }, vp);
      v.ann.append(h('div', { class: 'te-mask', style: { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px', background: a.bg } }));
      const L = teLayout(a, p), [x, y] = vp.toView(...L.top);   // the size and line breaks it is saved with
      v.ann.append(h('div', { class: 't-annot te-annot', 'data-aid': a.id, text: L.lines.join('\n'), style: { left: x + 'px', top: y + 'px', fontSize: L.size * sc + 'px', color: a.color, fontFamily: FONT_CSS[a.font] || FONT_CSS.helv, fontWeight: a.bold ? '700' : '400', fontStyle: a.italic ? 'italic' : 'normal', transform: `rotate(${rotDelta(vp, a)}deg)` } }));
    } else if (a.type === 'textbox') {
      const [x, y] = vp.toView(a.x, a.y), dg = rotDelta(vp, a);
      v.ann.append(h('div', { class: 't-annot tb-annot', 'data-aid': a.id, text: a.text, style: { left: x + 'px', top: y + 'px', width: a.w * sc + 'px', minHeight: a.h * sc + 'px', padding: 3 * sc + 'px', fontSize: a.size * sc + 'px', color: a.color, fontFamily: FONT_CSS[a.font] || FONT_CSS.helv, background: a.fill || 'transparent', transform: `rotate(${dg}deg)` } }));
      if (a.callout) {
        const tip = vp.toView(a.callout.x, a.callout.y), end = nearestOnPoly(tip, textboxPoly(a, vp));
        if (end) v.sh.append(sv('path', { d: pathOf([end, tip]) + ' ' + pathOf(arrowHead(end, tip, sc)), fill: 'none', stroke: a.color, 'stroke-width': Math.max(1, sc), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      }
    } else if (a.type === 'image') {
      const [x, y] = vp.toView(a.x, a.y);
      v.ann.append(h('img', { class: 'i-annot', 'data-aid': a.id, src: a.src, alt: a.sig ? 'Signature' : 'Inserted image', draggable: 'false', style: { left: x + 'px', top: y + 'px', width: a.w * sc + 'px', height: a.h * sc + 'px', transform: `rotate(${rotDelta(vp, a)}deg)` } }));
    } else if (a.type === 'note') {
      const [x, y] = vp.toView(a.x, a.y);
      const pin = h('button', { class: 'note-pin', type: 'button', 'data-aid': a.id, 'aria-label': 'Comment: ' + (a.text || 'empty'), title: a.text || 'Comment', style: { left: x + 'px', top: y + 'px' } }, icon('note'));
      pin.addEventListener('click', e => { if (e.detail === 0) openNote(p.key, a.id); });
      v.ann.append(pin);
    }
  }
  if (S.compare) drawCompare(p, v, vp);
  drawSelection(p, v, vp);
}
function annotBounds(a, vp, v) {
  const sc = vp.scale;
  if (a.type === 'box') { const b = boxView(a, vp); const pad = a.stroke ? a.sw * sc / 2 : 0; return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]; }
  if (a.type === 'ink' || a.type === 'line' || a.type === 'poly') { const b = boundsOf(a.pts.map(p => vp.toView(p[0], p[1]))); const pad = a.width * sc / 2 + (a.arrow ? Math.max(7, a.width * sc * 4.5) : 0) + (a.cloud ? 10 * sc : 0); return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]; }
  if (a.type === 'markup') return boundsOf(a.quads.flatMap(q => quadPts(q).map(([x, y]) => vp.toView(x, y))));
  if (a.type === 'textbox') { const pts = textboxPoly(a, vp, v); if (a.callout) pts.push(vp.toView(a.callout.x, a.callout.y)); return boundsOf(pts); }
  if (a.type === 'textedit' && a.v === 2) { const el = v.ann.querySelector(`[data-aid="${a.id}"]`); if (el) return [el.offsetLeft, el.offsetTop, el.offsetLeft + el.offsetWidth, el.offsetTop + el.offsetHeight]; }
  const [ax, ay] = vp.toView(a.x, a.y);
  if (a.type === 'note') return [ax, ay, ax + 26, ay + 26];
  let w, hh;
  if (a.type === 'image') { w = a.w * sc; hh = a.h * sc; }
  else { const el = v.ann.querySelector(`[data-aid="${a.id}"]`); w = el ? el.offsetWidth : 40; hh = el ? el.offsetHeight : a.size * sc * 1.2; }
  const dg = rotDelta(vp, a);
  return boundsOf([[0, 0], [w, 0], [0, hh], [w, hh]].map(([x, y]) => { const [rx, ry] = rotVec(x, y, dg); return [ax + rx, ay + ry]; }));
}
// The handles of a selected item, in view pixels: [which, x, y]. A box's corners and edges pull its sides (a form
// mark keeps its proportions); a picture keeps its proportions from any corner; a text box grows right and down; a
// line's ends move on their own; text, ink and polygons scale from their top-left corner.
function imageCorners(a, vp) {
  const [ax, ay] = vp.toView(a.x, a.y), dg = rotDelta(vp, a), W = a.w * vp.scale, H = a.h * vp.scale;
  const at = (x, y) => { const [rx, ry] = rotVec(x, y, dg); return [ax + rx, ay + ry]; };
  return { nw: at(0, 0), ne: at(W, 0), sw: at(0, H), se: at(W, H) };
}
function handlesOf(a, vp, v) {
  if (a.type === 'box') {
    const [l, t, r, b] = boxView(a, vp), mx = (l + r) / 2, my = (t + b) / 2, c = [['nw', l, t], ['ne', r, t], ['sw', l, b], ['se', r, b]];
    return MARKS.has(a.kind) ? c : [...c, ['n', mx, t], ['s', mx, b], ['w', l, my], ['e', r, my]];
  }
  if (a.type === 'image') { const q = imageCorners(a, vp); return ['nw', 'ne', 'sw', 'se'].map(k => [k, ...q[k]]); }
  if (a.type === 'textbox') { const [, p1, p2, p3] = textboxPoly(a, vp); return [['se', ...p2], ['e', (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2], ['s', (p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2]]; }
  if (a.type === 'line' && !a.measure) return a.pts.map(([x, y], i) => ['p' + i, ...vp.toView(x, y)]);
  if (a.type === 'text' || a.type === 'ink' || (a.type === 'poly' && !a.measure)) { const b = annotBounds(a, vp, v); return [['se', b[2], b[3]]]; }
  return [];
}
function drawSelection(p, v, vp) {
  // with the Select tool; with another tool, the item it just placed, so it can be sized straight away
  if (S.selected?.key !== p.key || S.editing || (S.tool !== 'select' && !S.selected.placed)) return;
  const a = p.annots.find(x => x.id === S.selected.id); if (!a) return;
  const b = annotBounds(a, vp, v), pad = 4;
  v.ann.append(h('div', { class: 'sel', 'aria-hidden': 'true', style: { left: b[0] - pad + 'px', top: b[1] - pad + 'px', width: b[2] - b[0] + 2 * pad + 'px', height: b[3] - b[1] + 2 * pad + 'px' } }));
  const bar = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': 'Selected item', style: { left: b[0] - pad + 'px', top: b[1] - pad + 'px' } });
  if (a.type === 'text' || a.type === 'textbox' || a.type === 'textedit') bar.append(h('button', { class: 'btn sm', type: 'button', text: 'Edit text', onclick: () => editText(p.key, a.id) }));
  if (a.type === 'note') bar.append(h('button', { class: 'btn sm', type: 'button', text: 'Open', onclick: () => openNote(p.key, a.id) }));
  else if (isComment(a)) bar.append(h('button', { class: 'btn sm', type: 'button', text: a.comment ? 'Comment \u2022' : 'Comment', title: 'Add or edit a comment on this item', onclick: () => openNote(p.key, a.id) }));
  if (a.type === 'textedit' && a.v === 2 && teLayout2(a, p).over) bar.append(h('button', { class: 'btn sm', type: 'button', text: 'Shrink to fit', title: 'Make the text smaller so that it fits above what is below it', onclick: () => teShrink(p.key, a.id) }));
  if (a.type === 'textedit') bar.append(h('button', { class: 'btn sm', type: 'button', text: 'Restore original', title: 'Put the original text back', onclick: () => deleteAnnot(p.key, a.id) }));
  else bar.append(h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Delete', title: 'Delete (Del)', onclick: () => deleteAnnot(p.key, a.id) }, icon('trash')));
  v.pop.append(bar);   // the bar and the handles sit above the tools' drawing layer
  for (const [which, x, y] of handlesOf(a, vp, v)) v.pop.append(h('div', { class: 'sel-handle', 'data-h': which, 'aria-hidden': 'true', title: which[0] === 'p' ? 'Drag to move this end' : 'Drag to resize', style: { left: x + 'px', top: y + 'px' } }));
}
const selAnnot = () => { if (!S.selected) return null; const p = pageByKey(S.selected.key); return p?.annots.find(a => a.id === S.selected.id) || null; };
function selectAnnot(key, id) {
  const prev = S.selected; S.selected = { key, id }; refreshComments();
  if (prev && prev.key !== key) { const pp = pageByKey(prev.key); if (pp) renderOverlays(pp); }
  const p = pageByKey(key); if (p) renderOverlays(p);
  updateOptions();
}
function deselect() { if (!S.selected) return; const p = pageByKey(S.selected.key); S.selected = null; if (p) renderOverlays(p); updateOptions(); }
function deleteAnnot(key, id) { if (S.selected?.id === id) S.selected = null; commitAnnots(key, p => { p.annots = p.annots.filter(a => a.id !== id); }); }
function translateAnnot(a, dx, dy, vp) {
  const [ox, oy] = vp.toPdf(0, 0), [tx, ty] = vp.toPdf(dx, dy); const ddx = tx - ox, ddy = ty - oy;
  if (a.type === 'box') return { ...a, x0: r2(a.x0 + ddx), x1: r2(a.x1 + ddx), y0: r2(a.y0 + ddy), y1: r2(a.y1 + ddy) };
  if (a.type === 'ink' || a.type === 'line' || a.type === 'poly') return { ...a, pts: a.pts.map(([x, y]) => [r2(x + ddx), r2(y + ddy)]) };
  if (a.type === 'markup') return { ...a, quads: a.quads.map(q => q.map((n, i) => r2(n + (i % 2 ? ddy : ddx)))) };
  return { ...a, x: r2(a.x + ddx), y: r2(a.y + ddy) };
}
// The item as it would be after its handle `hd` moved by (dx, dy) view pixels. b0: its bounds when the drag began.
function resizeAnnot(a, dx, dy, vp, hd = 'se', b0 = null) {
  if (a.type === 'box') {
    let [l, t, r, b] = boxView(a, vp);
    if (MARKS.has(a.kind)) {   // from the opposite corner, keeping the mark's proportions
      const w0 = r - l, h0 = b - t, ox = hd.includes('w') ? r : l, oy = hd.includes('n') ? b : t;
      const k = Math.max(6 / Math.min(w0, h0), 1 + ((hd.includes('w') ? -dx : dx) / w0 + (hd.includes('n') ? -dy : dy) / h0) / 2);
      [l, r] = hd.includes('w') ? [ox - w0 * k, ox] : [ox, ox + w0 * k];
      [t, b] = hd.includes('n') ? [oy - h0 * k, oy] : [oy, oy + h0 * k];
    } else {
      if (hd.includes('w')) l = Math.min(r - 4, l + dx);
      if (hd.includes('e')) r = Math.max(l + 4, r + dx);
      if (hd.includes('n')) t = Math.min(b - 4, t + dy);
      if (hd.includes('s')) b = Math.max(t + 4, b + dy);
    }
    return { ...a, ...viewRectToBox(l, t, r, b, vp) };
  }
  if (a.type === 'image') {   // the opposite corner stays put; the picture keeps its proportions
    const dg = rotDelta(vp, a), W = a.w * vp.scale, H = a.h * vp.scale;
    const L = { nw: [0, 0], ne: [W, 0], sw: [0, H], se: [W, H] }, opp = { nw: 'se', ne: 'sw', sw: 'ne', se: 'nw' };
    const c = L[hd] || L.se, o = L[opp[hd] || 'nw'], d = [c[0] - o[0], c[1] - o[1]];
    const [lx, ly] = rotVec(dx, dy, -dg), e = [d[0] + lx, d[1] + ly], dd = d[0] * d[0] + d[1] * d[1];
    if (!(dd > 0)) return a;   // a picture with no size has no direction to grow in
    const k = Math.max(0.05, (e[0] * d[0] + e[1] * d[1]) / dd);
    const [ax, ay] = vp.toView(a.x, a.y), [rx, ry] = rotVec(o[0] * (1 - k), o[1] * (1 - k), dg), [nx, ny] = vp.toPdf(ax + rx, ay + ry);
    return { ...a, x: r2(nx), y: r2(ny), w: r2(a.w * k), h: r2(a.h * k) };
  }
  if (a.type === 'textbox') { const [tx, ty] = rotVec(dx, dy, -rotDelta(vp, a)); return { ...a, w: r2(Math.max(24, a.w + (hd === 's' ? 0 : tx / vp.scale))), h: r2(Math.max(14, a.h + (hd === 'e' ? 0 : ty / vp.scale))) }; }
  if (a.type === 'line' && hd[0] === 'p') {
    const i = +hd.slice(1), [vx, vy] = vp.toView(...a.pts[i]), q = vp.toPdf(vx + dx, vy + dy).map(r2);
    return { ...a, pts: a.pts.map((pt, j) => j === i ? q : pt) };
  }
  if ((a.type === 'text' || a.type === 'ink' || a.type === 'poly') && b0) {
    const w0 = Math.max(4, b0[2] - b0[0]), h0 = Math.max(4, b0[3] - b0[1]);
    const k = clamp(((w0 + dx) / w0 + (h0 + dy) / h0) / 2, 0.2, 8);
    const [ox, oy] = b0;
    if (a.type === 'text') {   // its anchor scales about the top-left corner, so that corner stays and the handle follows
      const kk = clamp(a.size * k, 4, 144) / a.size, [vx, vy] = vp.toView(a.x, a.y), [nx, ny] = vp.toPdf(ox + (vx - ox) * kk, oy + (vy - oy) * kk);
      return { ...a, size: r2(a.size * kk), x: r2(nx), y: r2(ny) };
    }
    return { ...a, pts: a.pts.map(([x, y]) => { const [vx, vy] = vp.toView(x, y); return vp.toPdf(ox + (vx - ox) * k, oy + (vy - oy) * k).map(r2); }) };
  }
  return a;
}
function beginAnnotDrag(e, key, id, mode) {
  const p0 = pageByKey(key); const a0 = p0?.annots.find(x => x.id === id); if (!a0) return;
  e.preventDefault();
  const vp = pageVP(p0), sx = e.clientX, sy = e.clientY, before = snapshot();
  const hd = mode.startsWith('resize') ? mode.slice(7) || 'se' : null, b0 = hd ? annotBounds(a0, vp, views.get(key)) : null;
  let moved = false;
  const onMove = ev => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    const p = pageByKey(key); if (!p) return;
    const na = touched(hd ? resizeAnnot(a0, dx, dy, vp, hd, b0) : translateAnnot(a0, dx, dy, vp));
    p.annots = p.annots.map(x => x.id === id ? na : x);
    renderOverlays(p);
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
    if (moved) { pushHistory(before); markDirty(); }
    else if (a0.type === 'note' && mode === 'move') openNote(key, id);
  };
  window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp);
}

/* ---------- text boxes ---------- */
function editText(key, id, opts = {}) {
  const p = pageByKey(key); const a = p?.annots.find(x => x.id === id); if (!a) return;
  const before = opts.before || snapshot();
  S.selected = { key, id }; S.editing = null; renderOverlays(p);
  const v = views.get(key);
  const el = v.ann.querySelector(`.t-annot[data-aid="${id}"]`); if (!el) return;
  v.ann.querySelector('.sel')?.remove(); v.ann.querySelector('.sel-bar')?.remove();
  S.editing = { key, id, before, isNew: !!opts.isNew, el };
  viewer.dataset.editing = '';
  el.classList.add('editing');
  el.contentEditable = 'plaintext-only';
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.setAttribute('role', 'textbox'); el.setAttribute('aria-multiline', 'true'); el.setAttribute('aria-label', 'Text box');
  if (a.type === 'textedit' && a.v === 2) {   // the paragraph's words with their looks, set as it will be
    el.contentEditable = 'true';
    teEditor2(el, a, p);
    const badge = h('div', { class: 'te-align', 'aria-hidden': 'true', text: TE_ALIGN_NAME[a.para.align] + (a.fit < 1 ? `, ${Math.round(a.fit * 100)}%` : ''), style: { left: el.style.left, top: `calc(${el.style.top} - 22px)` } });
    v.pop.append(badge);
    el.setAttribute('aria-description', `${TE_ALIGN_NAME[a.para.align]}. Press Enter to finish.`);
    const over = () => { const r = teReadEditor(el, a), L = teLayout2({ ...a, ...r }, p); el.classList.toggle('te-over', L.over); badge.classList.toggle('te-over', L.over); badge.textContent = TE_ALIGN_NAME[a.para.align] + (L.over ? ': runs over what is below' : ''); };
    el.addEventListener('input', over); over();
    el.addEventListener('drop', ev => ev.preventDefault());
    el.addEventListener('blur', () => badge.remove(), { once: true });
  } else if (a.type === 'textedit') {   // the typed text, not the line breaks it was shown with; it is fitted as it changes
    el.textContent = a.text; teFit(el, a, p);
    el.addEventListener('input', () => teFit(el, { ...a, text: el.innerText.replace(/\r/g, '').replace(/\n$/, '') }, p));
  }
  el.focus({ preventScroll: true });
  const range = document.createRange(); range.selectNodeContents(el); range.collapse(false);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  el.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey || a.type === 'textedit'))) { ev.preventDefault(); el.blur(); }
    // (the words keep the looks they have: no bold, italic or underline from the keyboard in an edited paragraph)
    else if (a.v === 2 && (ev.ctrlKey || ev.metaKey) && /^[biu]$/i.test(ev.key)) ev.preventDefault();
  });
  el.addEventListener('paste', ev => {
    if (el.contentEditable === 'true') { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain')); }
  });
  el.addEventListener('blur', () => finishEdit(el), { once: true });
  updateOptions();
}
function finishEdit(el) {
  const ed = S.editing; if (!ed || ed.el !== el) return;
  S.editing = null; delete viewer.dataset.editing;
  const p = pageByKey(ed.key); if (!p) return;
  const a = p.annots.find(x => x.id === ed.id);
  if (!a) { renderOverlays(p); return; }
  if (a.type === 'textedit' && a.v === 2) { teFinish2(p, a, ed, el); return; }
  const text = el.innerText.replace(/\r/g, '').replace(/\n$/, '');
  if (a.type === 'textedit' && ed.isNew && text === a.orig) {   // opened, but nothing changed
    p.annots = p.annots.filter(x => x !== a); S.selected = null;
  } else if (!text.trim() && a.type !== 'textedit') {
    p.annots = p.annots.filter(x => x !== a);
    if (!ed.isNew) { pushHistory(ed.before); markDirty(); }
    S.selected = null;
  } else if (ed.isNew || text !== a.text || a.type === 'textbox') {
    const grown = a.type === 'textbox' ? { h: r2(Math.max(a.h, el.offsetHeight / pageVP(p).scale)) } : {};
    if (ed.isNew || text !== a.text || grown.h !== a.h) {
      p.annots = p.annots.map(x => x === a ? touched({ ...a, text, ...grown }) : x); pushHistory(ed.before); markDirty();
      if (a.type === 'textedit' && teLayout({ ...a, text }, p).lines.length > 1) toast('The text is too long for its line, so it wraps onto the lines below and may cover what follows. Shorten it to keep it on one line.');
    }
  }
  renderOverlays(p); updateOptions();
}
// The end of a paragraph's edit: its new words and looks kept (or the edit dropped, if nothing changed), and, when the
// text now runs over what is below it, the question: Shrink to fit, or keep it at its size.
async function teFinish2(p, a, ed, el) {
  const { text, spans } = teReadEditor(el, a);
  if (ed.isNew && text === a.orig) { p.annots = p.annots.filter(x => x !== a); S.selected = null; renderOverlays(p); updateOptions(); return; }
  if (!ed.isNew && text === a.text && JSON.stringify(spans) === JSON.stringify(a.spans)) { renderOverlays(p); updateOptions(); return; }
  const na = touched({ ...a, text, spans: spans.length ? spans : [[0, 0, teLookAt(a.spans, 0)]] });
  p.annots = p.annots.map(x => (x === a ? na : x)); pushHistory(ed.before); markDirty();
  renderOverlays(p); updateOptions();
  await teLoadFaces(p, na);
  renderOverlays(p);
  if (!p.annots.includes(na) || !teLayout2(na, p).over) return;
  const v = await dialog({ title: 'The text runs over', body: h('p', { text: 'The new text is longer than its paragraph’s room and covers what is below it. Inkwell keeps its size unless you shrink it.' }),
    buttons: [{ label: 'Keep its size', value: false }, { label: 'Shrink to fit', value: true, primary: true }] });
  if (v === true) teShrink(p.key, na.id);
}
// Makes an edited paragraph just small enough to fit above what is below it, as one step that Undo takes back.
function teShrink(key, id) {
  const p = pageByKey(key), a = p?.annots.find(x => x.id === id); if (!a) return;
  const fit = teShrinkFit({ ...a, fit: 1 }, p); if (fit >= (a.fit || 1)) return;
  pushHistory(snapshot());
  p.annots = p.annots.map(x => (x === a ? touched({ ...a, fit }) : x)); markDirty(); renderOverlays(p);
  toast(`The text is set at ${Math.round(fit * 100)}% of its size, to fit.`);
}
function createText(key, [x, y], preset) {
  const p = pageByKey(key); const vp = pageVP(p); const st = preset || S.style.text;
  const before = snapshot();
  const [ax, ay] = vp.toPdf(x, y - st.size * vp.scale * 0.6);
  const a = { id: nid(), type: 'text', x: r2(ax), y: r2(ay), rot: vp.rotation, text: preset?.text || '', size: st.size, color: st.color, font: st.font };
  p.annots = [...p.annots, a];
  if (preset) { pushHistory(before); markDirty(); renderOverlays(p); return a; }
  renderOverlays(p);
  editText(key, a.id, { isNew: true, before });
  return a;
}

/* ---------- comments (sticky notes) ---------- */
function createNote(key, [x, y]) {
  const p = pageByKey(key); const vp = pageVP(p);
  const before = snapshot();
  const [ax, ay] = vp.toPdf(x - 6, y - 6);
  const a = { id: nid(), type: 'note', x: r2(ax), y: r2(ay), rot: vp.rotation, text: '', ...commentMeta() };
  p.annots = [...p.annots, a];
  setTool('select');
  renderOverlays(p);
  openNote(key, a.id, { isNew: true, before });
}
// The comment popover: a sticky note's text, or the comment attached to a highlight, shape or other markup.
const commentField = a => a.type === 'note' ? 'text' : 'comment';
function openNote(key, id, opts = {}) {
  if (S.notePop) closeNote();
  closeFilePop();
  const p = pageByKey(key); const a = p?.annots.find(x => x.id === id); if (!a) return;
  const v = views.get(key), vp = pageVP(p), isNote = a.type === 'note';
  const [x, y] = isNote ? vp.toView(a.x, a.y) : (([l, t, r]) => [r - 26, t])(annotBounds(a, vp, v));
  const ta = h('textarea', { id: 'noteText', rows: '4', placeholder: 'Write a comment', 'aria-label': 'Comment text' });
  ta.value = a[commentField(a)] || '';
  const pop = h('div', { class: 'popover', role: 'dialog', 'aria-label': 'Comment' },
    h('div', { class: 'pop-head' }, h('span', { class: 'pop-title', text: a.author || 'Comment' }),
      h('button', { class: 'btn sm danger', type: 'button', text: isNote ? 'Delete' : 'Remove', title: isNote ? 'Delete the comment' : 'Remove the comment text', onclick: () => closeNote(true) }),
      h('button', { class: 'btn sm primary', type: 'button', text: 'Done', onclick: () => closeNote() })),
    ta);
  const left = x + 34 + 250 > vp.width ? Math.max(4, x - 258) : x + 34;
  Object.assign(pop.style, { left: left + 'px', top: y + 'px' });
  ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') closeNote(); });
  v.pop.append(pop);
  S.notePop = { key, id, before: opts.before || snapshot(), isNew: !!opts.isNew, ta, pop };
  ta.focus({ preventScroll: true });
}
function closeNote(remove = false) {
  const np = S.notePop; if (!np) return;
  S.notePop = null; np.pop.remove();
  const p = pageByKey(np.key); const a = p?.annots.find(x => x.id === np.id); if (!p || !a) return;
  const text = np.ta.value.trim() ? np.ta.value : '';
  const field = commentField(a);
  if (a.type === 'note' && (remove || !text)) {
    p.annots = p.annots.filter(x => x.id !== np.id);
    if (!np.isNew) { pushHistory(np.before); markDirty(); }
    if (S.selected?.id === np.id) S.selected = null;
  } else if (remove ? a[field] : np.isNew || text !== (a[field] || '')) {
    p.annots = p.annots.map(x => x.id === np.id ? touched({ ...a, [field]: remove ? '' : text }) : x);
    pushHistory(np.before); markDirty();
  }
  renderOverlays(p); refreshComments();
}
let filePop = null;
function showFileNote(key, x, y, who, body) {
  closeFilePop(); if (S.notePop) closeNote();
  const v = views.get(key), vp = pageVP(pageByKey(key));
  const pop = h('div', { class: 'popover', role: 'dialog', 'aria-label': 'Comment from the PDF' },
    h('div', { class: 'pop-head' }, h('span', { class: 'pop-title', text: who || 'Comment' }), h('button', { class: 'btn sm', type: 'button', text: 'Close', onclick: closeFilePop })),
    h('div', { class: 'pop-meta', text: 'Saved in the original PDF' }),
    h('div', { class: 'pop-body', text: body || '(empty)' }));
  const left = x + 34 + 250 > vp.width ? Math.max(4, x - 258) : x + 34;
  Object.assign(pop.style, { left: left + 'px', top: y + 'px' });
  v.pop.append(pop); filePop = pop;
}
function closeFilePop() { filePop?.remove(); filePop = null; }

/* ---------- the comments list ---------- */
// Lists the document's comments page by page: the ones made here (editable) and the ones already in the file
// (read-only, but they can take replies). Replies are listed under the comment they answer.
const FILE_COMMENT = new Set(['Text', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'FreeText', 'Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Ink', 'Stamp', 'Caret', 'FileAttachment']);
const FILE_KIND = { Text: 'Note', Highlight: 'Highlight', Underline: 'Underline', StrikeOut: 'Strikethrough', Squiggly: 'Squiggly underline', FreeText: 'Text box', Square: 'Rectangle', Circle: 'Oval', Line: 'Line', Polygon: 'Polygon', PolyLine: 'Connected lines', Ink: 'Drawing', Stamp: 'Stamp', Caret: 'Insert text', FileAttachment: 'Attached file' };
function kindLabel(a) {
  switch (a.type) {
    case 'markup': return { highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikethrough', squiggly: 'Squiggly underline' }[a.sub];
    case 'note': return 'Note';
    case 'box': return a.kind === 'oval' ? 'Oval' : 'Rectangle';
    case 'line': return a.measure ? 'Distance' : a.arrow ? 'Arrow' : 'Line';
    case 'poly': return a.measure ? (a.closed ? 'Area' : 'Perimeter') : a.cloud ? 'Cloud' : a.closed ? 'Polygon' : 'Connected lines';
    case 'ink': return 'Drawing';
    case 'textbox': return a.callout ? 'Callout' : 'Text box';
    case 'image': return 'Stamp';
  }
  return 'Comment';
}
const fileAnnotCache = new Map();   // "doc:index" -> promise of that page's annotations, from pdf.js
function fileAnnots(p) {
  if (p.doc === null) return Promise.resolve([]);
  const k = p.doc + ':' + p.index;
  if (!fileAnnotCache.has(k)) fileAnnotCache.set(k, Promise.resolve(getProxy(p)).then(pg => pg.getAnnotations({ intent: 'display' })).catch(() => []));
  return fileAnnotCache.get(k);
}
function pdfDateIso(s) { try { const d = pdfjsLib.PDFDateString.toDateObject(s); return d ? d.toISOString() : ''; } catch { return ''; } }
function fmtDate(iso) { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
async function collectComments() {
  const out = [];
  for (const [i, p] of S.pages.entries()) {
    for (const a of p.annots) if (isComment(a)) out.push({ own: true, page: i, key: p.key, id: a.id, a, author: a.author, date: a.modified || a.created, text: [a.measure ? measureLabel(a, p) : '', a[commentField(a)] || (a.type === 'textbox' ? a.text : '')].filter(Boolean).join(' \u2014 '), kind: kindLabel(a), quote: a.quote || '', color: a.color || a.stroke || a.fill, replies: (a.replies || []).map(r => ({ ...r, own: true, parentId: a.id })) });
    const fa = await fileAnnots(p);
    const added = p.annots.filter(a => a.type === 'reply');
    for (const x of fa) {
      if (!FILE_COMMENT.has(x.subtype) || x.inReplyTo) continue;
      const replies = [
        ...fa.filter(r => r.inReplyTo === x.id).map(r => ({ id: r.id, author: r.titleObj?.str || '', date: pdfDateIso(r.modificationDate || r.creationDate), text: r.contentsObj?.str || '' })),
        ...added.filter(r => r.parent === x.id).map(r => ({ id: r.id, author: r.author, date: r.created, text: r.text, own: true, fileReply: true })),
      ];
      const c = x.color ? '#' + [...x.color].map(n => n.toString(16).padStart(2, '0')).join('') : null;
      out.push({ own: false, page: i, key: p.key, id: x.id, rect: x.rect, author: x.titleObj?.str || '', date: pdfDateIso(x.modificationDate || x.creationDate), text: x.contentsObj?.str || '', kind: FILE_KIND[x.subtype] || x.subtype, quote: '', color: c, replies });
    }
  }
  return out;
}
let commentsOpen = false, commentsTimer = 0, commentsToken = 0, commentEditing = null;
function refreshComments() {
  if (!commentsOpen) return;
  clearTimeout(commentsTimer);
  commentsTimer = setTimeout(renderComments, 120);
}
function setCommentsOpen(on) {
  if (on && toolsOpen) setToolsOpen(false, false);   // one panel on the right at a time
  if (on && translateOpen) setTranslateOpen(false);
  commentsOpen = on; $('#commentsPanel').hidden = !on; $('#btnComments').setAttribute('aria-pressed', String(on));
  if (on) { $('#commentAuthor').textContent = authorName(); renderComments(); }
}
async function renderComments() {
  const token = ++commentsToken;
  if (commentEditing) return;   // never replace a box someone is typing in; it re-renders when they finish
  const all = await collectComments(); if (token !== commentsToken) return;
  const q = $('#commentFilter').value.trim().toLowerCase();
  const list = q ? all.filter(c => [c.author, c.text, c.kind, c.quote, ...c.replies.flatMap(r => [r.author, r.text])].join(' ').toLowerCase().includes(q)) : all;
  $('#commentCount').textContent = all.length ? String(all.length) : '';
  const box = $('#commentList'), nodes = [];
  let page = -1;
  for (const c of list) {
    if (c.page !== page) { page = c.page; nodes.push(h('div', { class: 'cp-page', text: `Page ${page + 1}` })); }
    nodes.push(commentItem(c));
  }
  if (!nodes.length) nodes.push(h('p', { class: 'cp-empty', text: all.length ? 'No comments match the filter.' : 'No comments yet. Select text to highlight it, or use Comment, Highlight, Draw or Shapes.' }));
  box.replaceChildren(...nodes);
}
function metaRow(author, date, color) {
  return h('div', { class: 'cp-meta' }, color ? h('span', { class: 'dot', style: { background: color } }) : null, h('span', { class: 'who', text: author || 'Unknown author' }), h('span', { text: fmtDate(date) }));
}
function commentItem(c) {
  const isSel = c.own && S.selected?.id === c.id;
  const item = h('div', { class: 'cp-item' + (isSel ? ' current' : ''), 'data-cid': c.id });
  item.append(h('button', { class: 'cp-main', type: 'button', 'aria-label': `${c.kind} on page ${c.page + 1} by ${c.author || 'unknown author'}`, onclick: () => showComment(c) },
    metaRow(c.author, c.date, c.color),
    h('div', { class: 'cp-kind', text: c.kind + (c.own ? '' : ' · in the original PDF') }),
    c.quote ? h('div', { class: 'cp-quote', text: '“' + c.quote + '”' }) : null,
    c.text ? h('div', { class: 'cp-text', text: c.text }) : null));
  if (c.replies.length) item.append(h('div', { class: 'cp-replies' }, ...c.replies.map(r => h('div', { class: 'cp-reply' },
    metaRow(r.author, r.date), h('div', { class: 'cp-text', text: r.text }),
    r.own ? h('button', { class: 'linkbtn', type: 'button', text: 'Delete reply', onclick: () => deleteReply(c, r) }) : null))));
  const acts = h('div', { class: 'cp-actions' },
    h('button', { class: 'btn sm', type: 'button', text: 'Reply', onclick: () => editInPanel(item, c, 'reply') }),
    c.own && c.a.type !== 'textbox' ? h('button', { class: 'btn sm', type: 'button', text: c.text ? 'Edit' : 'Add comment', onclick: () => editInPanel(item, c, 'edit') }) : null,
    c.own ? h('button', { class: 'btn sm danger', type: 'button', text: 'Delete', onclick: () => { commentEditing = null; if (pageByKey(c.key)) deleteAnnot(c.key, c.id); } }) : null);
  item.append(acts);
  return item;
}
function editInPanel(item, c, mode) {
  for (const box of $$('#commentList .cp-edit')) box.remove();   // one reply or edit box at a time
  const ta = h('textarea', { 'aria-label': mode === 'reply' ? 'Reply' : 'Comment', placeholder: mode === 'reply' ? 'Write a reply' : 'Write a comment' });
  if (mode === 'edit') ta.value = c.text || '';
  const finish = () => { commentEditing = null; renderComments(); };
  const save = () => {
    const text = ta.value.trim();
    commentEditing = null;
    if (mode === 'reply' && text) addReply(c, text);
    else if (mode === 'edit' && text !== (c.text || '')) commitAnnots(c.key, p => { p.annots = p.annots.map(x => x.id === c.id ? touched({ ...x, [commentField(x)]: text }) : x); });
    finish();
  };
  ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') finish(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); });
  item.append(h('div', { class: 'cp-edit' }, ta, h('div', { class: 'row' }, h('div', { class: 'spacer' }),
    h('button', { class: 'btn sm', type: 'button', text: 'Cancel', onclick: finish }),
    h('button', { class: 'btn sm primary', type: 'button', text: mode === 'reply' ? 'Reply' : 'Save', onclick: save }))));
  commentEditing = c.id; ta.focus();
}
function addReply(c, text) {
  const r = { id: nid('r'), author: authorName(), date: new Date().toISOString(), text };
  if (c.own) commitAnnots(c.key, p => { p.annots = p.annots.map(x => x.id === c.id ? { ...x, replies: [...(x.replies || []), r] } : x); });
  else commitAnnots(c.key, p => { p.annots = [...p.annots, { id: r.id, type: 'reply', parent: c.id, rect: c.rect, author: r.author, created: r.date, text }]; });
}
function deleteReply(c, r) {
  if (r.fileReply) commitAnnots(c.key, p => { p.annots = p.annots.filter(x => x.id !== r.id); });
  else commitAnnots(c.key, p => { p.annots = p.annots.map(x => x.id === c.id ? { ...x, replies: (x.replies || []).filter(y => y.id !== r.id) } : x); });
}
// Shows a comment on its page: selects it if it was made here, otherwise outlines it for a moment.
function showComment(c) {
  const i = S.pages.findIndex(p => p.key === c.key); if (i < 0) return;
  goToPage(i);
  if (c.own) { setTool('select'); selectAnnot(c.key, c.id); return; }
  const p = S.pages[i], v = views.get(c.key); if (!v || !c.rect) return;
  const vp = pageVP(p), [l, t, r, b] = boxView({ x0: c.rect[0], y0: c.rect[1], x1: c.rect[2], y1: c.rect[3] }, vp);
  const fl = h('div', { class: 'cp-flash', style: { left: l - 3 + 'px', top: t - 3 + 'px', width: r - l + 6 + 'px', height: b - t + 6 + 'px' } });
  v.pop.append(fl); setTimeout(() => fl.remove(), 1500);
}
async function changeAuthor() {
  const inp = h('input', { class: 'field-input', type: 'text', value: authorName(), maxlength: '80', 'aria-label': 'Your name' });
  const v = await dialog({ title: 'Your name on comments', body: h('div', { class: 'stack' }, h('p', { text: 'New comments and replies are signed with this name. Comments you already made keep theirs.' }), inp), buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }], onOpen: () => setTimeout(() => { inp.focus(); inp.select(); }, 0) });
  if (v === 'ok' && inp.value.trim()) { lsSet('inkwell.author', inp.value.trim().slice(0, 80)); $('#commentAuthor').textContent = authorName(); }
}
$('#btnComments').addEventListener('click', () => setCommentsOpen(!commentsOpen));
$('#commentsClose').addEventListener('click', () => setCommentsOpen(false));
$('#commentFilter').addEventListener('input', debounce(renderComments, 150));
$('#commentFilter').addEventListener('keydown', e => e.stopPropagation());
$('#commentAuthorChange').addEventListener('click', changeAuthor);

/* ================= tools ================= */
const placing = label => S.tool === 'place' && S.pending?.label === label;   // that item is waiting to be placed
function setTool(t) {
  if (t !== 'edittext') $$('.te-hover').forEach(x => x.remove());
  if (S.poly && t !== (S.poly.kind.startsWith('measure-') ? 'measure' : 'shape')) finishPoly();
  if (t !== 'place') { S.pending = null; hideGhost(); }
  S.tool = t; viewer.dataset.tool = t;
  for (const b of $$('#tools [data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  $('#btnSign').setAttribute('aria-pressed', String(t === 'place' && S.pending?.label === 'signature'));
  $('#btnImage').setAttribute('aria-pressed', String(t === 'place' && S.pending?.label === 'image'));
  $('#btnDate').setAttribute('aria-pressed', String(t === 'place' && S.pending?.label === 'date'));
  $('#btnStamp').setAttribute('aria-pressed', String(t === 'place' && S.pending?.label === 'stamp'));
  $('#btnMarquee').setAttribute('aria-pressed', String(t === 'marquee'));
  $('#btnInitials').setAttribute('aria-pressed', String(t === 'place' && S.pending?.label === 'initials'));
  $('#btnMoreTools').setAttribute('aria-pressed', String(['measure', 'crop', 'link', 'redact', 'field'].includes(t) || (t === 'place' && S.pending?.label === 'date')));
  if (typeof syncToolTiles === 'function') syncToolTiles();
  if (t !== 'select') { deselect(); hideSelMenu(); }
  updateOptions();
}
function localPt(e, key) { const r = views.get(key).el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function makeBox(kind, box) {
  if (kind === 'highlight') return { id: nid(), type: 'box', kind, ...box, fill: S.style.highlight.color, opacity: 0.4, blend: 'multiply' };
  if (kind === 'rect' || kind === 'oval') return { id: nid(), type: 'box', kind, ...box, stroke: S.style.rect.color, sw: S.style.rect.width, opacity: 1, ...commentMeta() };
  if (kind === 'whiteout') return { id: nid(), type: 'box', kind, ...box, fill: '#FFFFFF', opacity: 1 };
  if (kind === 'redact') return { id: nid(), type: 'box', kind, ...box };
  if (kind === 'field') return { id: nid(), type: 'box', kind, ...box, ftype: S.fieldKind || 'text', name: nextFieldName(S.fieldKind || 'text') };
  if (kind === 'link') return { id: nid(), type: 'box', kind, ...box, url: '', page: 0 };
  if (MARKS.has(kind)) return { id: nid(), type: 'box', kind, ...box, stroke: S.style.mark.color, sw: 1, opacity: 1 };
  return { id: nid(), type: 'box', kind, ...box, fill: S.style.draw.color, opacity: 1 }; // underline, strike
}
function onOverlayDown(e, key) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.stopPropagation();
  if (S.editing) finishEdit(S.editing.el);   // normally the click has already blurred it; make sure
  const p = pageByKey(key); if (!p) return;
  const v = views.get(key), vp = pageVP(p), tool = S.tool;
  if (S.notePop) { closeNote(); if (tool === 'note') return; }
  closeFilePop();
  e.preventDefault();
  if (tool === 'hand') return beginPan(e);
  if (tool === 'edittext') return beginTextEdit(key, localPt(e, key));
  if (tool === 'marquee') return beginMarquee(e, key);
  const start = localPt(e, key);
  if (tool === 'place') return placePending(key, start);
  if (tool === 'mark') return placeMark(key, start);
  if (tool === 'text') return createText(key, start);
  if (tool === 'note') return createNote(key, start);
  if (tool === 'shape' && ['polygon', 'polyline', 'cloud'].includes(S.shape)) return addPolyPoint(key, start, e.detail);
  if (tool === 'measure' && S.measureKind !== 'distance') return addPolyPoint(key, start, e.detail, 'measure-' + S.measureKind);
  const ovl = v.ovl;
  try { ovl.setPointerCapture(e.pointerId); } catch { /* capture is a nicety; drawing still works without it */ }
  let onMove, onEnd;
  if (tool === 'draw') {
    const st = { ...S.style.draw }; const pts = [start];
    const path = sv('path', { fill: 'none', stroke: st.color, 'stroke-width': st.width * vp.scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    v.sh.append(path);
    const upd = () => path.setAttribute('d', pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' ') + (pts.length === 1 ? ' l0.01 0' : ''));
    upd();
    onMove = ev => {
      const list = ev.getCoalescedEvents?.() || [];
      for (const ce of (list.length ? list : [ev])) { const q = localPt(ce, key), l = pts[pts.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) >= 1.5) pts.push(q); }
      upd();
    };
    onEnd = ev => {
      path.remove(); if (ev.type === 'pointercancel') return;
      const pdfPts = pts.map(q => vp.toPdf(q[0], q[1]).map(r2));
      commitAnnots(key, pg => { pg.annots = [...pg.annots, { id: nid(), type: 'ink', pts: pdfPts, color: st.color, width: st.width }]; });
    };
  } else if (tool === 'textbox') {
    const callout = S.tbKind === 'callout';
    const prev = callout ? sv('path', { fill: 'none', stroke: S.style.textbox.color, 'stroke-width': Math.max(1, vp.scale), 'stroke-dasharray': '4 3' }) : h('div', { class: 'drag-rect k-rect' });
    (callout ? v.sh : v.pop).append(prev);
    let last = start;
    const upd = q => { last = q; if (callout) prev.setAttribute('d', pathOf([start, q])); else Object.assign(prev.style, { left: Math.min(start[0], q[0]) + 'px', top: Math.min(start[1], q[1]) + 'px', width: Math.abs(q[0] - start[0]) + 'px', height: Math.abs(q[1] - start[1]) + 'px' }); };
    upd(start);
    onMove = ev => upd(localPt(ev, key));
    onEnd = ev => { prev.remove(); if (ev.type === 'pointercancel') return; createTextbox(key, start, ev.type === 'pointerup' ? localPt(ev, key) : last, callout); };
  } else if ((tool === 'shape' && (S.shape === 'line' || S.shape === 'arrow')) || tool === 'measure') {
    const st = { ...S.style.rect }, arrow = tool === 'shape' && S.shape === 'arrow', measure = tool === 'measure' ? { kind: 'distance', ...measurePrefs() } : null;
    const path = sv('path', { fill: 'none', stroke: st.color, 'stroke-width': st.width * vp.scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    v.sh.append(path);
    let last = start;
    const upd = q => { last = q; path.setAttribute('d', pathOf([start, q]) + (arrow ? ' ' + pathOf(arrowHead(start, q, st.width * vp.scale)) : '')); };
    upd(start);
    onMove = ev => upd(localPt(ev, key));
    onEnd = ev => {
      path.remove(); if (ev.type === 'pointercancel') return;
      const q = ev.type === 'pointerup' ? localPt(ev, key) : last;
      if (Math.hypot(q[0] - start[0], q[1] - start[1]) < 4) return;
      const a = { id: nid(), type: 'line', pts: [vp.toPdf(...start).map(r2), vp.toPdf(...q).map(r2)], arrow, color: st.color, width: st.width, ...(measure ? { measure } : {}), ...commentMeta() };
      commitAnnots(key, pg => { pg.annots = [...pg.annots, a]; });
    };
  } else {
    const prev = h('div', { class: 'drag-rect k-' + (tool === 'shape' ? S.shape : tool) }); v.pop.append(prev);
    let last = start;
    const upd = q => { last = q; Object.assign(prev.style, { left: Math.min(start[0], q[0]) + 'px', top: Math.min(start[1], q[1]) + 'px', width: Math.abs(q[0] - start[0]) + 'px', height: Math.abs(q[1] - start[1]) + 'px' }); };
    upd(start);
    onMove = ev => upd(localPt(ev, key));
    onEnd = ev => {
      prev.remove(); if (ev.type === 'pointercancel') return;
      const q = ev.type === 'pointerup' ? localPt(ev, key) : last;
      const l = Math.min(start[0], q[0]), t = Math.min(start[1], q[1]), r = Math.max(start[0], q[0]), b = Math.max(start[1], q[1]);
      if (r - l < 3 || b - t < 3) return;
      if (tool === 'crop') { cropTo(key, viewRectToBox(l, t, r, b, vp)); return; }
      const a = tool === 'highlight' ? makeMarkup('highlight', [viewRectToQuad(l, t, r, b, vp)])
        : makeBox(tool === 'shape' ? S.shape : tool, viewRectToBox(l, t, r, b, vp));
      commitAnnots(key, pg => { pg.annots = [...pg.annots, a]; });
      if (tool === 'field' || tool === 'link') editBoxProps(key, a.id, true);
    };
  }
  const end = ev => { ovl.removeEventListener('pointermove', onMove); ovl.removeEventListener('pointerup', end); ovl.removeEventListener('pointercancel', end); onEnd(ev); };
  ovl.addEventListener('pointermove', onMove); ovl.addEventListener('pointerup', end); ovl.addEventListener('pointercancel', end);
}

/* ---------- editing the document's own text ---------- */
// Edit text changes a line of the document's own text, the way a PDF editor does: the text-showing operations that
// draw the line are taken out of the page's content stream (each leaves its advance behind, so whatever follows on the
// same line stays put) and the new text is drawn in their place, at the same size and colour, in the closest standard
// font (smaller, or wrapped, when it is too long for the line: teLayout). Text inside forms (form XObjects: a page
// pulled in from another PDF, such as a LaTeX cover page, or a header drawn on every page) is edited too, in a copy of
// the form used only where the line was clicked. Invisible text (the OCR layer of scanned pages), Type 3 fonts and
// slanted or vertical text are not editable this way; for those, Whiteout and Text cover and replace.

// A content stream as operators with their operands and the byte range each occupies (operands included).
const isWsB = c => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelimB = c => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
function parseContent(b) {
  const n = b.length, ops = []; let i = 0, args = [], argStart = -1;
  const skipWs = () => { for (;;) { while (i < n && isWsB(b[i])) i++; if (b[i] === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; } else return; } };
  function value(depth = 0) {
    const c = b[i];
    if (c === 40) {   // (literal string)
      i++; let d = 1; const out = [];
      while (i < n) {
        const ch = b[i++];
        if (ch === 92) {
          const e = b[i++];
          if (e === 110) out.push(10); else if (e === 114) out.push(13); else if (e === 116) out.push(9); else if (e === 98) out.push(8); else if (e === 102) out.push(12);
          else if (e === 13) { if (b[i] === 10) i++; } else if (e === 10) { /* line continuation */ }
          else if (e >= 48 && e <= 55) { let v = e - 48; for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + b[i++] - 48; out.push(v & 255); }
          else out.push(e);
        } else if (ch === 40) { d++; out.push(ch); } else if (ch === 41) { if (--d === 0) break; out.push(ch); } else out.push(ch);
      }
      return { str: Uint8Array.from(out) };
    }
    if (c === 60 && b[i + 1] === 60) {   // <<dictionary>>
      i += 2; const d = {};
      for (;;) { skipWs(); if (i >= n) break; if (b[i] === 62 && b[i + 1] === 62) { i += 2; break; } const k = value(depth + 1); skipWs(); const v = value(depth + 1); if (k && k.name) d[k.name] = v; else if (k == null && v == null) break; }
      return { dict: d };
    }
    if (c === 60) {   // <hex string>
      i++; let hex = '';
      while (i < n && b[i] !== 62) { const ch = b[i++]; if (!isWsB(ch)) hex += String.fromCharCode(ch); }
      i++; if (hex.length % 2) hex += '0';
      const out = new Uint8Array(hex.length / 2); for (let k = 0; k < out.length; k++) out[k] = parseInt(hex.substr(k * 2, 2), 16) || 0;
      return { str: out };
    }
    if (c === 91) { i++; const arr = []; for (;;) { skipWs(); if (i >= n) break; if (b[i] === 93) { i++; break; } const v = value(depth + 1); if (v === undefined) break; arr.push(v); } return arr; }
    if (c === 47) {   // /Name
      i++; let s = '';
      while (i < n && !isWsB(b[i]) && !isDelimB(b[i])) { if (b[i] === 35 && i + 2 < n) { s += String.fromCharCode(parseInt(String.fromCharCode(b[i + 1], b[i + 2]), 16) || 0); i += 3; } else s += String.fromCharCode(b[i++]); }
      return { name: s };
    }
    let s = ''; while (i < n && !isWsB(b[i]) && !isDelimB(b[i])) s += String.fromCharCode(b[i++]);
    if (!s) { i++; return null; }   // a stray delimiter
    const m = /^([+-]*)(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.exec(s);
    if (m) { const v = Number(m[2] + (m[3] || '')); return (m[1].split('-').length - 1) % 2 ? -v : v; }
    if (s === 'true') return true; if (s === 'false') return false; if (s === 'null') return null;
    return depth ? null : { op: s };
  }
  for (;;) {
    skipWs(); if (i >= n) break;
    const at = i, v = value();
    if (v && v.op) {
      const start = argStart >= 0 ? argStart : at;
      if (v.op === 'BI') {   // an inline image: its dictionary, ID, then binary data up to EI
        for (;;) { skipWs(); if (i >= n) break; const t = value(); if (t && t.op === 'ID') break; }
        i++;
        while (i < n && !(isWsB(b[i - 1]) && b[i] === 69 && b[i + 1] === 73 && (i + 2 >= n || isWsB(b[i + 2]) || isDelimB(b[i + 2])))) i++;
        i = Math.min(n, i + 2);
      }
      ops.push({ op: v.op, args, start, end: i }); args = []; argStart = -1;
    } else { if (argStart < 0) argStart = at; args.push(v); }
  }
  return ops;
}
// The closest standard font to an embedded one, from its name: family, bold, italic.
function fontStyleOf(base) {
  const n = String(base || '').replace(/^[A-Z]{6}\+/, '');
  const family = /courier|mono|consol|menlo|code/i.test(n) ? 'cour' : /times|serif|roman|georgia|garamond|cambria|book|minion|palatino|caslon/i.test(n) && !/sans/i.test(n) ? 'times' : 'helv';
  return { family, bold: /bold|black|heavy|semibold|demi/i.test(n), italic: /italic|oblique/i.test(n) };
}
const STD_NAMES = { helv: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'], times: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'], cour: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'] };
const stdName = st => (STD_NAMES[st.family] || STD_NAMES.helv)[(st.bold ? 1 : 0) + (st.italic ? 2 : 0)];
// The standard fonts' metrics, for simple fonts that carry no /Widths and for laying out edited lines (stdFontsNow
// once they are read, since the editor lays text out as it is typed).
let stdFontsP = null, stdFontsNow = null;
function stdFonts() {
  if (!stdFontsP) stdFontsP = (async () => { const d = await PDFDocument.create(), out = {}; for (const list of Object.values(STD_NAMES)) for (const nm of list) out[nm] = await d.embedFont(nm); return (stdFontsNow = out); })();
  return stdFontsP;
}
// What the reader needs from a font: bytes per character code, glyph widths (1/1000 em) and the nearest standard style.
function fontInfo(ctx, fd, std) {
  const nm = k => { const v = fd.lookup(PDFName.of(k)); return v instanceof PDFName ? v.toString().slice(1) : ''; };   // a CMap stream or anything else: ''
  const sub = nm('Subtype'), base = nm('BaseFont'), style = fontStyleOf(base);
  if (sub === 'Type0') {
    const enc = nm('Encoding'), arr = fd.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
    const df = arr ? ctx.lookupMaybe(arr.get(0), PDFDict) : null;
    const dw = df?.lookupMaybe(PDFName.of('DW'), PDFNumber)?.asNumber() ?? 1000, widths = new Map();
    const W = (df?.lookupMaybe(PDFName.of('W'), PDFArray)?.asArray() || []).map(x => ctx.lookup(x));
    for (let i = 0; i < W.length;) {
      const first = W[i]?.asNumber?.(), next = W[i + 1];
      if (first === undefined) break;
      if (next instanceof PDFArray) { next.asArray().forEach((w, j) => widths.set(first + j, ctx.lookup(w)?.asNumber?.() ?? dw)); i += 2; }
      else { const last = next?.asNumber?.(), w = W[i + 2]?.asNumber?.(); if (last === undefined || w === undefined) break; for (let c = first; c <= last && c - first < 65536; c++) widths.set(c, w); i += 3; }
    }
    return { two: true, ok: enc === 'Identity-H', width: c => widths.get(c) ?? dw, style, base };
  }
  const first = fd.lookupMaybe(PDFName.of('FirstChar'), PDFNumber)?.asNumber() ?? 0;
  const ws = fd.lookupMaybe(PDFName.of('Widths'), PDFArray)?.asArray().map(x => ctx.lookup(x)?.asNumber?.() ?? 0);
  const desc = fd.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict), missing = desc?.lookupMaybe(PDFName.of('MissingWidth'), PDFNumber)?.asNumber() ?? 0;
  if (ws) return { two: false, ok: sub !== 'Type3', width: c => ws[c - first] ?? missing, style, base };
  if (/symbol|dingbat/i.test(base)) return { two: false, ok: false, width: () => 600, style, base };   // no Latin metrics to measure them by
  const f = std[stdName(style)];
  return { two: false, ok: sub !== 'Type3', width: c => { try { return f.widthOfTextAtSize(String.fromCharCode(c), 1000); } catch { return 556; } }, style, base };
}
const mulM = (m, k) => [m[0] * k[0] + m[1] * k[2], m[0] * k[1] + m[1] * k[3], m[2] * k[0] + m[3] * k[2], m[2] * k[1] + m[3] * k[3], m[4] * k[0] + m[5] * k[2] + k[4], m[4] * k[1] + m[5] * k[3] + k[5]];
// Every text-showing operation on a page, including those inside the forms (form XObjects) it draws, however deeply
// nested: where each starts and ends in page space, its size, colour, font and bytes. Each run notes the content stream
// it is in (`sk`: '' for the page's own content; for a form, the byte offsets of the Do operations that reached it, so
// two uses of one form are two streams). The returned array's `streams` map says how each use of a form was reached,
// so saving can change that one use and leave the others alone. Each form is decoded and read once however often it is
// drawn; forms with no text and no forms of their own (symbols, plot markers) are not entered, and a page entering more
// than FORM_USES forms stops there (`capped`), so a hostile or map-heavy page cannot stall the reader. With `gfx`, the
// array's `gfx` also lists what the page paints besides text, as boxes in page space (rules, frames, fills, pictures):
// a translated copy lays its text out around them.
const FORM_DEPTH = 8, FORM_USES = 400, SHOW_OPS = new Set(['Tj', 'TJ', "'", '"']);
const PAINT_OPS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const dictIn = (res, key) => { try { const d = res?.lookup(PDFName.of(key)); return d instanceof PDFDict ? d : null; } catch { return null; } };
function textRuns(ctx, node, bytes, std, opts = {}) {
  const runs = [], streams = new Map(), fontCache = new Map();   // font dictionary -> what the reader needs from it
  const forms = new Map();   // form stream -> { bytes, ops, worth } once read, or null if it cannot be decoded
  const formOf = xo => {
    if (!forms.has(xo)) {
      let v = null;
      try { const b = PDFLib.decodePDFRawStream(xo).decode(), ops = parseContent(b); v = { bytes: b, ops, worth: ops.some(o => SHOW_OPS.has(o.op) || o.op === 'Do') }; }
      catch { /* a filter pdf-lib cannot undo: its text stays as it is */ }
      forms.set(xo, v);
    }
    return forms.get(xo);
  };
  let entered = 0;
  runs.streams = streams; runs.capped = false;
  const gfx = opts.gfx ? (runs.gfx = []) : null;
  // a painted shape's box: its points (curves by their control points, which hold the curve) in page space
  const paint = (pts, ctm, kind) => {
    if (!pts.length) return;
    const P = pts.map(([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]);
    const b = boundsOf(P); if (b.every(Number.isFinite)) gfx.push({ x0: b[0], y0: b[1], x1: b[2], y1: b[3], kind });
  };
  const walk = (ops, res, g0, sk, outer, seen) => {
    const fonts = new Map(), fontsDict = dictIn(res, 'Font'), spaces = dictIn(res, 'ColorSpace'), xobjects = dictIn(res, 'XObject');
    const fontOf = name => {
      if (!fonts.has(name)) {
        let info = null;
        try {
          const fd = fontsDict?.lookup(PDFName.of(name));
          if (fd instanceof PDFDict) { if (!fontCache.has(fd)) fontCache.set(fd, { ...fontInfo(ctx, fd, std), fd }); info = fontCache.get(fd); }
        } catch (e) { console.warn('font', name, e); }
        fonts.set(name, info);
      }
      return fonts.get(name);
    };
    // Which components a colour space's values have: 1 gray, 3 RGB, 4 CMYK. Anything else (spot colours, patterns,
    // indexed) counts as black, since the replacement is drawn in a plain colour.
    const spaceKind = name => {
      if (name === 'DeviceGray' || name === 'CalGray') return 1;
      if (name === 'DeviceRGB' || name === 'CalRGB') return 3;
      if (name === 'DeviceCMYK') return 4;
      try {
        const cs = spaces?.lookup(PDFName.of(name)), arr = cs instanceof PDFArray ? cs.asArray().map(x => ctx.lookup(x)) : null;
        const fam = arr?.[0] instanceof PDFName ? arr[0].toString().slice(1) : cs instanceof PDFName ? cs.toString().slice(1) : '';
        if (fam === 'ICCBased') { const n = arr[1]?.dict?.lookup(PDFName.of('N')); return n instanceof PDFNumber ? n.asNumber() : 0; }
        if (fam && fam !== name && /^(Device|Cal)/.test(fam)) return spaceKind(fam);
      } catch { /* unknown: black */ }
      return 0;
    };
    let g = { ...g0 }, Tm = [1, 0, 0, 1, 0, 0], Tlm = Tm, path = [];
    const stack = [], marks = [];   // marks: the open marked-content sequences (BDC/BMC), for /ActualText
    const spelled = () => [...outer, ...marks.filter(mk => mk && mk.props?.dict && 'ActualText' in mk.props.dict)];
    const nextLine = (tx, ty) => { Tlm = mulM([1, 0, 0, 1, tx, ty], Tlm); Tm = Tlm; };
    for (const o of ops) {
      const a = o.args;
      switch (o.op) {
        case 'q': stack.push({ ...g }); break;
        case 'Q': if (stack.length) g = stack.pop(); break;
        case 'cm': if (a.length === 6) g.ctm = mulM(a.map(num), g.ctm); break;
        case 'g': g.space = 1; g.fill = [num(a[0]), num(a[0]), num(a[0])]; break;
        case 'rg': g.space = 3; g.fill = [num(a[0]), num(a[1]), num(a[2])]; break;
        case 'k': g.space = 4; g.fill = cmyk(a.map(num)); break;
        case 'cs': g.space = spaceKind(a[0]?.name); g.fill = [0, 0, 0]; break;   // a newly set colour space starts at black
        case 'sc': case 'scn': {
          const v = a.filter(x => typeof x === 'number');
          if (g.space === 1 && v.length === 1) g.fill = [v[0], v[0], v[0]];
          else if (g.space === 3 && v.length === 3) g.fill = v;
          else if (g.space === 4 && v.length === 4) g.fill = cmyk(v);
          else g.fill = [0, 0, 0];
          break;
        }
        case 'BDC': marks.push({ start: o.start, end: o.end, tag: a[0], props: a[1], sk }); break;
        case 'BMC': marks.push(null); break;
        case 'EMC': marks.pop(); break;
        case 'BT': Tm = Tlm = [1, 0, 0, 1, 0, 0]; break;
        case 'Tc': g.Tc = num(a[0]); break;
        case 'Tw': g.Tw = num(a[0]); break;
        case 'Tz': g.Th = num(a[0]) / 100; break;
        case 'TL': g.TL = num(a[0]); break;
        case 'Ts': g.Ts = num(a[0]); break;
        case 'Tr': g.Tr = num(a[0]); break;
        case 'Tf': g.font = a[0]?.name ?? null; g.size = num(a[1]); break;
        case 'Td': nextLine(num(a[0]), num(a[1])); break;
        case 'TD': g.TL = -num(a[1]); nextLine(num(a[0]), num(a[1])); break;
        case 'Tm': if (a.length === 6) Tlm = Tm = a.map(num); break;
        case 'T*': nextLine(0, -g.TL); break;
        case 'Tj': case 'TJ': case "'": case '"': {
          if (o.op === '"') { g.Tw = num(a[0]); g.Tc = num(a[1]); }
          if (o.op === "'" || o.op === '"') nextLine(0, -g.TL);
          const f = g.font ? fontOf(g.font) : null, sc = g.size * g.Th;
          const parts = o.op === 'TJ' ? (Array.isArray(a[0]) ? a[0] : []) : [a[a.length - 1]];
          const trm = mulM(mulM([sc, 0, 0, g.size, 0, g.Ts], Tm), g.ctm);
          let adv = 0;
          for (const part of parts) {
            if (typeof part === 'number') adv -= part / 1000 * sc;
            else if (part?.str) {
              const s = part.str, two = !!f?.two;
              for (let i = 0; i < s.length; i += two ? 2 : 1) {
                const code = two ? (s[i] << 8) | (s[i + 1] ?? 0) : s[i];
                adv += ((f ? f.width(code) : 500) / 1000 * g.size + g.Tc + (!two && code === 32 ? g.Tw : 0)) * g.Th;
              }
            }
          }
          Tm = mulM([1, 0, 0, 1, adv, 0], Tm);
          const end = mulM(mulM([sc, 0, 0, g.size, 0, g.Ts], Tm), g.ctm);
          const flat = Math.abs(trm[1]) < 1e-3 * Math.abs(trm[0]) && Math.abs(trm[2]) < 1e-3 * Math.abs(trm[3]) && trm[0] > 0 && trm[3] > 0;
          runs.push({ op: o.op, args: a, start: o.start, end: o.end, x0: trm[4], y0: trm[5], x1: end[4], y1: end[5], size: Math.hypot(trm[2], trm[3]), flat,
            fill: g.fill.slice(), style: f?.style || fontStyleOf(''), ok: !!f?.ok, Tr: g.Tr, adv, sc, sk, actual: spelled(), font: f,
            // what drawing it again needs (a translated copy re-emits formulas and figures' text glyph by glyph)
            ...(gfx ? { tm: trm, tfs: g.size, Tc: g.Tc, Tw: g.Tw, fontRef: g.font ? fontsDict?.get(PDFName.of(g.font)) : null } : {}) });
          break;
        }
        case 'm': case 'l': if (gfx && a.length >= 2) path.push([num(a[0]), num(a[1])]); break;
        case 'c': case 'v': case 'y': if (gfx) for (let k = 0; k + 1 < a.length; k += 2) path.push([num(a[k]), num(a[k + 1])]); break;
        case 're': if (gfx && a.length === 4) { const [x, y, w, hh] = a.map(num); path.push([x, y], [x + w, y], [x + w, y + hh], [x, y + hh]); } break;
        case 'n': path = []; break;   // a clipping path only: nothing is painted
        case 'BI': if (gfx) paint([[0, 0], [1, 1]], g.ctm, 'image'); break;
        // A form draws its own content, with its own resources (or those around it, if it has none), placed by its
        // /Matrix. Images and anything this reader cannot decode are passed over; a form already being drawn (a loop)
        // or nested too deep is not entered again.
        case 'Do': {
          const name = a[0]?.name; if (!name) break;
          let xo = null; try { xo = xobjects?.lookup(PDFName.of(name)); } catch { /* a broken reference */ }
          if (!(xo instanceof PDFLib.PDFRawStream) || seen.includes(xo)) break;
          let sub = null; try { sub = xo.dict.lookup(PDFName.of('Subtype')); } catch { /* none */ }
          if (gfx && sub instanceof PDFName && sub.toString() === '/Image') paint([[0, 0], [1, 1]], g.ctm, 'image');
          if (!(sub instanceof PDFName) || sub.toString() !== '/Form') break;
          const form = formOf(xo);
          if (!form?.worth) {   // a form with no text (a logo, a chart): its box is what it covers
            if (gfx) try {
              const bb = xo.dict.lookupMaybe(PDFName.of('BBox'), PDFArray)?.asArray().map(x => ctx.lookup(x)?.asNumber?.());
              const mx = xo.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray)?.asArray().map(x => ctx.lookup(x)?.asNumber?.());
              if (bb?.length === 4 && bb.every(Number.isFinite)) paint([[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]], mulM(mx?.length === 6 && mx.every(Number.isFinite) ? mx : [1, 0, 0, 1, 0, 0], g.ctm), 'form');
            } catch { /* no box: nothing to keep clear of */ }
            break;
          }
          if (seen.length >= FORM_DEPTH || ++entered > FORM_USES) { runs.capped = true; break; }
          let own = null, m = [1, 0, 0, 1, 0, 0];
          try { own = xo.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) || null; } catch { /* not a dictionary: use the surrounding ones */ }
          try { const mx = xo.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray)?.asArray().map(x => ctx.lookup(x)?.asNumber?.()); if (mx?.length === 6 && mx.every(Number.isFinite)) m = mx; } catch { /* identity */ }
          const fk = sk + '/' + o.start, scope = own || res;
          streams.set(fk, { parent: sk, at: o.start, end: o.end, name, stream: xo, bytes: form.bytes, ops: form.ops, scope, inherits: !own });
          walk(form.ops, scope, { ...g, ctm: mulM(m, g.ctm) }, fk, spelled(), [...seen, xo]);
          break;
        }
        default:
          if (PAINT_OPS.has(o.op)) { if (gfx) paint(path, g.ctm, /^[Ss]$/.test(o.op) ? 'stroke' : 'fill'); path = []; }
      }
    }
  };
  const num = v => typeof v === 'number' && isFinite(v) ? v : 0, cmyk = ([c, m, y, k]) => [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
  walk(parseContent(bytes), node.Resources(), { ctm: [1, 0, 0, 1, 0, 0], fill: [0, 0, 0], space: 1, Tc: 0, Tw: 0, Th: 1, TL: 0, font: null, size: 0, Ts: 0, Tr: 0 }, '', [], []);
  return runs;
}
function pdfToken(v) {   // a parsed operand written back
  if (typeof v === 'number') return String(+v.toFixed(6));
  if (v === true || v === false || v === null) return String(v);
  if (Array.isArray(v)) return '[' + v.map(pdfToken).join(' ') + ']';
  if (v?.name !== undefined) return '/' + [...v.name].map(ch => /[A-Za-z0-9_.\-]/.test(ch) ? ch : '#' + ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  if (v?.str) return '<' + [...v.str].map(b => b.toString(16).padStart(2, '0')).join('') + '>';
  if (v?.dict) return '<<' + Object.entries(v.dict).map(([k, x]) => pdfToken({ name: k }) + ' ' + pdfToken(x)).join(' ') + '>>';
  return 'null';
}
// Taking a run out of its stream: an empty TJ that moves the text position as the run did, so text drawn after it in
// the same text object does not shift. Marked content that spelled the run out (/ActualText) loses that entry.
function runEdit(r) {
  const fx = v => +(+v || 0).toFixed(4), nAdv = r.sc ? -r.adv / r.sc * 1000 : 0, tj = Math.abs(nAdv) > 1e-6 ? `[${fx(nAdv)}] TJ` : '';
  return { start: r.start, end: r.end, text: r.op === "'" ? `T* ${tj}` : r.op === '"' ? `${fx(r.args[0])} Tw ${fx(r.args[1])} Tc T* ${tj}` : tj };
}
function actualTextEdit(mk) { const { ActualText, ...rest } = mk.props.dict; return { start: mk.start, end: mk.end, text: `${pdfToken(mk.tag)} ${pdfToken({ dict: rest })} BDC` }; }
// A content stream with byte ranges replaced. The first edit given for an offset wins, and one that would overlap a
// range already replaced is left out.
function applyEdits(bytes, list) {
  const enc = new TextEncoder(), parts = [], byStart = new Map(); let at = 0;
  for (const e of list) if (!byStart.has(e.start)) byStart.set(e.start, e);
  for (const e of [...byStart.values()].sort((a, b) => a.start - b.start)) {
    if (e.start < at) continue;
    parts.push(bytes.subarray(at, e.start), enc.encode(' ' + e.text + ' ')); at = e.end;
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}
function pageContentBytes(ctx, node) {
  const c = node.Contents(); if (!c) return new Uint8Array(0);
  const list = c instanceof PDFArray ? c.asArray().map(r => ctx.lookup(r)) : [c], chunks = [];
  for (const s of list) { if (!(s instanceof PDFLib.PDFRawStream)) return null; chunks.push(PDFLib.decodePDFRawStream(s).decode(), Uint8Array.of(10)); }
  const out = new Uint8Array(chunks.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of chunks) { out.set(x, o); o += x.length; }
  return out;
}
const teCache = new Map();   // "doc:index" -> { items, runs } read from the open document
function libDocOf(d) { const doc = S.docs[d]; if (!doc.libP) doc.libP = libLoad(d, doc.bytes).catch(e => { doc.libP = null; throw e; }); return doc.libP; }   // (asked again after a Cancel)
async function lineSources(p) {
  const k = p.doc + ':' + p.index;
  if (!teCache.has(k)) teCache.set(k, (async () => {
    const tc = await (await getProxy(p)).getTextContent();
    const items = tc.items.filter(it => it.str && it.transform && Math.abs(it.transform[1]) < 1e-3 && Math.abs(it.transform[2]) < 1e-3 && it.transform[0] > 0 && it.transform[3] > 0);
    let lib;
    try { lib = await libDocOf(p.doc); } catch (e) { throw e instanceof UserError ? e : new UserError('Inkwell could not read this page’s content.'); }
    const pg = lib.getPage(p.index), bytes = pageContentBytes(lib.context, pg.node);
    if (!bytes) throw new UserError('This page’s content is stored in a way Inkwell cannot edit.');
    return { items, tc, runs: textRuns(lib.context, pg.node, bytes, await stdFonts(), { gfx: true }) };
  })());
  const pr = teCache.get(k); pr.catch(() => teCache.delete(k));
  return pr;
}
// The document's line under a point (page space): the clicked text, grown to every run that draws part of it.
function lineAt(src, [px, py]) {
  // words before blank items: a reader reports the gap between two pieces of text on one line as a blank item, which
  // can reach the point too (two names on one line of a cover page)
  const under = it => { const [, , , d, x, y] = it.transform, hh = it.height || d; return px >= x - 1 && px <= x + it.width + 1 && py >= y - hh * 0.3 && py <= y + hh; };
  const hit = src.items.find(it => it.str.trim() && under(it)) || src.items.find(under);
  if (!hit) return null;
  const base = hit.transform[5], hh = hit.height || hit.transform[3], near = y => Math.abs(y - base) < hh * 0.35;
  const items = src.items.filter(it => near(it.transform[5])), runs = src.runs.filter(r => r.flat && near(r.y0));
  // A piece belongs to the line when it really overlaps it, not when it merely touches it: neighbouring runs meet at a
  // shared edge, and readers report the space between them as an item of its own that can poke into the next run.
  const overlaps = (a, b, x0, x1) => Math.min(b, x1) - Math.max(a, x0) > Math.min(hh * 0.25, (b - a) * 0.5);
  const drawnHere = it => runs.some(r => overlaps(it.transform[4], it.transform[4] + it.width, r.x0, r.x1));   // not from a graphic
  let x0 = hit.transform[4], x1 = x0 + hit.width;
  for (let pass = 0; pass < 8; pass++) {   // whatever is taken out must also be put back
    const was = x0 + ':' + x1;
    for (const r of runs) if (overlaps(r.x0, r.x1, x0, x1)) { x0 = Math.min(x0, r.x0); x1 = Math.max(x1, r.x1); }
    for (const it of items) { const a = it.transform[4], b = a + it.width; if (it.str.trim() && drawnHere(it) && overlaps(a, b, x0, x1)) { x0 = Math.min(x0, a); x1 = Math.max(x1, b); } }
    if (was === x0 + ':' + x1) break;
  }
  const chosen = runs.filter(r => overlaps(r.x0, r.x1, x0, x1));
  const parts = items.filter(it => { const mid = it.transform[4] + it.width / 2; return mid > x0 && mid < x1; }).sort((a, b) => a.transform[4] - b.transform[4]);
  const mixed = parts.some(it => it.str.trim() && !drawnHere(it));   // part of the line belongs to a graphic
  let text = '', last = null;
  for (const it of parts) { if (last !== null && it.transform[4] - last > hh * 0.15 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' '; text += it.str; last = it.transform[4] + it.width; }
  return { base, hh, x0, x1, chosen, mixed, text: text.replace(/\s+$/, '') };
}
function sampleBackground(p, box) {
  const v = views.get(p.key), c = v?.cv.querySelector('canvas'); if (!c || !v.el.offsetWidth) return '#ffffff';
  const [l, t, r, b] = boxView({ x0: box[0], y0: box[1], x1: box[2], y1: box[3] }, pageVP(p)), kx = c.width / v.el.offsetWidth, ky = c.height / v.el.offsetHeight;
  const g = c.getContext('2d'), counts = new Map();
  for (const [x, y] of [[l - 3, (t + b) / 2], [r + 3, (t + b) / 2], [(l + r) / 2, t - 2], [(l + r) / 2, b + 2], [l + 1, t + 1], [r - 1, b - 1]]) {
    const d = g.getImageData(clamp(Math.round(x * kx), 0, c.width - 1), clamp(Math.round(y * ky), 0, c.height - 1), 1, 1).data;
    const hex = '#' + [d[0], d[1], d[2]].map(n => n.toString(16).padStart(2, '0')).join('');
    counts.set(hex, (counts.get(hex) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}
// An edited line keeps to the room the line had: from its left edge to the page's right text margin, taken as its left
// margin mirrored, never narrower than the line was and never past the page's edge. New text too wide for that is
// first made smaller, down to TE_MIN of its size, then wrapped at its spaces onto lines below, at that size and the
// usual 1.2 line spacing, with the first line on the old baseline. The editor on screen and the saved page follow this
// one layout, measured by the standard font that draws it, so what is seen is what is saved.
const TE_MIN = 0.7, floor2 = x => Math.floor(x * 100 + 1e-6) / 100;   // sizes to 1/100 pt, rounded down to stay in the room
function teLayout(a, p) {
  const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = vpR.toView(a.x, a.y);   // the line's own upright frame, in user units
  const right = Math.max(vpR.toView(a.box[0], a.box[1])[0], vpR.toView(a.box[2], a.box[3])[0]);
  const room = Math.max(1, Math.min(vpR.width - ax, Math.max(vpR.width - 2 * ax, right - ax)));
  const bl = BASELINE[a.font] || BASELINE.helv, base = ay + bl * a.size;
  const text = String(a.text || '').replace(/\t/g, '    '), paras = text.split('\n');
  const std = teFont(a, paras), width = std ? stdWidth(std) : rasterMeasure(a);
  const widest = Math.max(0, ...paras.map(t => width(t.trimEnd())));   // spaces at the end hang, as they do on screen
  let size = a.size, lines = paras;
  if (widest * size > room) {
    size = floor2(room / widest);
    if (size < floor2(a.size * TE_MIN)) {
      // smaller than TE_MIN (down to 4 pt) only when the wrapped lines would otherwise run off the foot of the page
      for (size = floor2(a.size * TE_MIN); ; size = floor2(size * 0.9)) {
        lines = wrapText(text, width, room / size);
        if (size <= 4 || base + ((lines.length - 1) * 1.2 + 0.25) * size <= vpR.height) break;
      }
    }
  }
  return { size, lines, room, std, top: size === a.size ? [a.x, a.y] : vpR.toPdf(ax, base - bl * size), baseline: i => vpR.toPdf(ax, base + i * 1.2 * size) };
}
// The standard font that draws an edited line, if it can encode every character; if not, the line is drawn as a picture.
function teFont(a, paras) {
  const f = stdFontsNow?.[stdName({ family: a.font, bold: a.bold, italic: a.italic })]; if (!f) return null;
  try { for (const l of paras) f.encodeText(l); return f; } catch { return null; }
}
// Text widths at size 1 as drawText draws them: the sum of the glyphs' own widths. pdf-lib's widthOfTextAtSize also
// counts the font's kerning, which drawText does not apply, so it measures lines narrower than they are drawn.
const glyphWidths = new WeakMap();
function stdWidth(f) {
  let m = glyphWidths.get(f); if (!m) glyphWidths.set(f, m = new Map());
  return t => { let w = 0; for (const ch of t) { let c = m.get(ch); if (c === undefined) m.set(ch, c = f.widthOfTextAtSize(ch, 1)); w += c; } return w; };
}
// The editor of an edited line follows the layout while it is typed in: the size, its place on the baseline and the
// width it wraps at (CSS wraps the typed text there; the pixel spare keeps rounding from wrapping a line that fits).
function teFit(el, a, p) {
  const L = teLayout(a, p), vp = pageVP(p), [x, y] = vp.toView(...L.top);
  Object.assign(el.style, { left: x + 'px', top: y + 'px', fontSize: L.size * vp.scale + 'px', maxWidth: L.room * vp.scale + 1 + 'px' });
  return L;
}
// Opens a paragraph (or a line) the page model found, as an edit: its words with their looks, its shape, the runs
// that draw it (taken out when saving), and a mask of each of its lines in the page's background colour.
async function openParagraph(p, g, before) {
  const P = g.para, boxes = g.lines.map(l => [r2(l.x0 - 1), r2(l.y - l.size * 0.3), r2(l.x1 + 1), r2(l.y + l.size * 0.95)]);
  const box = [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])), Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))];
  const main = g.looks[teLookAt(g.spans, 0)] || g.looks[0];
  const a = { id: nid(), type: 'textedit', v: 2, x: box[0], y: box[3], rot: 0, text: g.text, orig: g.text, spans: g.spans, looks: g.looks, para: P, fit: 1,
    size: main.size, color: main.color, font: main.family, bold: main.bold, italic: main.italic, box, boxes, bg: sampleBackground(p, box),
    runs: g.runs.map(r => [r2(r.x0), r2(r.y0), r2(r.size), r.start, r2(r.adv), r.sk]) };
  await teLoadFaces(p, a);
  $$('.te-hover').forEach(x => x.remove());
  p.annots = [...p.annots, a];
  renderOverlays(p);
  editText(p.key, a.id, { isNew: true, before });
}
async function beginTextEdit(key, pt) {
  if (!stdFontsNow) await stdFonts().catch(() => {});   // the edited line is laid out by their metrics (else by the screen's)
  const p = pageByKey(key); if (!p) return;
  const vp = pageVP(p), [px, py] = vp.toPdf(pt[0], pt[1]);
  const inside = (a, b) => px >= b[0] && px <= b[2] && py >= b[1] && py <= b[3];
  const prev = p.annots.find(a => a.type === 'textedit' && (inside(a, a.box) || (a.v === 2 && (() => { const L = teLayout2(a, p); return inside(a, [Math.min(...L.lines.map(l => l.x)), L.bottom, Math.max(...L.lines.map(l => l.x + l.w)), L.top]); })())));
  if (prev) { editText(key, prev.id); return; }   // a line already changed: change it again
  if (p.doc === null) { toast('This page has no text of its own. Use Text to add some.'); return; }
  const read = ocrResult(p);   // a scanned page whose text was recognised (text recognition, below)
  const ocrLine = read && ocrLineAt(read, [px, py]);
  if (ocrLine) { openOcrLine(p, ocrLine); return; }
  let src;
  try { src = await lineSources(p); } catch (e) { toast(e instanceof UserError ? e.message : `Couldn't read the text. ${e?.message || ''}`, 'error'); return; }
  const line = lineAt(src, [px, py]);
  if (looksScanned(src, line) && await drawsImage(p)) { offerRecognition(p, [px, py]); return; }
  if (!line) { toast('Click on a line of the document’s text to change it.'); return; }
  if (!line.chosen.length || line.mixed) { toast('This text is part of a graphic, so it cannot be edited here. Whiteout and Text can cover and replace it.', 'error'); return; }
  if (line.chosen.some(r => r.Tr === 3 || r.Tr === 7)) { toast('This is the hidden text layer of a scanned page. The words you see are an image, so they cannot be edited.', 'error'); return; }
  if (line.chosen.some(r => !r.ok)) { toast('This line uses a kind of font Inkwell cannot edit. Whiteout and Text can cover and replace it.', 'error'); return; }
  const before0 = snapshot(), para = teParagraphAt(p, src, line, [px, py]);
  if (para && para.runs.every(r => r.ok && r.Tr !== 3 && r.Tr !== 7 && r.flat)) { await openParagraph(p, para, before0); return; }
  const r0 = line.chosen.reduce((a, b) => (a.x0 <= b.x0 ? a : b)), size = r2(r0.size), st = r0.style;
  const box = [r2(line.x0 - 1), r2(line.base - size * 0.3), r2(line.x1 + 1), r2(line.base + size * 0.95)];
  const color = '#' + r0.fill.map(c => Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  const before = snapshot();
  const a = { id: nid(), type: 'textedit', x: r2(r0.x0), y: r2(line.base + (BASELINE[st.family] || BASELINE.helv) * size), rot: 0, text: line.text, orig: line.text,
    size, color, font: st.family, bold: st.bold, italic: st.italic, box, bg: sampleBackground(p, box), runs: line.chosen.map(r => [r2(r.x0), r2(r.y0), r2(r.size), r.start, r2(r.adv), r.sk]) };
  $$('.te-hover').forEach(x => x.remove());
  p.annots = [...p.annots, a];
  renderOverlays(p);
  editText(key, a.id, { isNew: true, before });
}
// While the tool is on, the line under the pointer is outlined (once the page's text has been read).
function teHover(key, pt) {
  const p = pageByKey(key), v = views.get(key); if (!p || !v || p.doc === null) return;
  const read = ocrResult(p), ocrLine = read && ocrLineAt(read, pageVP(p).toPdf(pt[0], pt[1]));
  if (ocrLine) {
    $$('.te-hover').forEach(x => x.remove());
    if (S.tool !== 'edittext' || S.editing) return;
    const [l, t, r, b] = boxView({ x0: ocrLine.box[0], y0: ocrLine.box[1], x1: ocrLine.box[2], y1: ocrLine.box[3] }, pageVP(p));
    v.pop.append(h('div', { class: 'te-hover', style: { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' } }));
    return;
  }
  const src = teCache.get(p.doc + ':' + p.index);
  if (!src) { lineSources(p).catch(() => {}); return; }
  src.then(s => {
    $$('.te-hover').forEach(x => x.remove());
    if (S.tool !== 'edittext' || S.editing) return;
    const vp = pageVP(p), line = lineAt(s, vp.toPdf(pt[0], pt[1])); if (!line) return;
    const [l, t, r, b] = boxView({ x0: line.x0, y0: line.base - line.hh * 0.3, x1: line.x1, y1: line.base + line.hh * 0.95 }, vp);
    v.pop.append(h('div', { class: 'te-hover', style: { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' } }));
  }, () => {});
}
// Saving: the edited lines' runs are found again in the page being saved and taken out of its content. A line whose
// runs cannot be found (which should not happen) is covered in its background colour instead, so it is never doubled.
// A recognised line of a scanned page is part of a picture: the most that can be done is to paint over it in its
// background colour, after the content edits (which need the page's content as it was).
async function removeEditedText(doc, pg, all) {
  const edits = all.filter(e => e.source !== 'ocr'), painted = all.filter(e => e.source === 'ocr');
  const ctx = doc.context, bytes = edits.length ? pageContentBytes(ctx, pg.node) : null, missing = [];
  if (!edits.length) { /* only recognised lines */ } else if (bytes) {
    const runs = textRuns(ctx, pg.node, bytes, await stdFonts()), take = new Set();
    for (const e of edits) {
      let found = 0;
      for (const [x, y, s, at, adv, sk] of e.runs) {   // sk: the stream the run was read from (two uses of a form can overlap)
        const near = q => !take.has(q) && Math.abs(q.x0 - x) < 0.6 && Math.abs(q.y0 - y) < 0.6 && Math.abs(q.size - s) < 0.6;
        const same = q => sk === undefined || q.sk === sk, sized = q => q.adv !== 0 && Math.abs(q.adv - adv) < 0.5;
        const r = runs.find(q => near(q) && same(q) && q.start === at) || runs.find(q => near(q) && same(q) && sized(q)) || runs.find(q => near(q) && sized(q));
        if (r) { take.add(r); found++; }
        // (an edited paragraph's looks are drawn in their own fonts, found again here through the runs they came from)
        if (r && e.v === 2) e.looks.forEach((lk, k) => { if (lk.ref && Math.abs(lk.ref[0] - x) < 0.01 && Math.abs(lk.ref[1] - y) < 0.01 && lk.ref[3] === at && r.font?.fd) { if (!teSaveFonts.has(e)) teSaveFonts.set(e, new Map()); teSaveFonts.get(e).set(k, r.font.fd); } });
      }
      if (found < e.runs.length) missing.push(e);
    }
    if (take.size) rewriteStreams(ctx, pg, bytes, runs, [...take]);
  } else missing.push(...edits);
  for (const e of missing) { console.warn('edited text not found in the page content; covering it', e.id); pg.drawRectangle({ x: e.box[0], y: e.box[1], width: e.box[2] - e.box[0], height: e.box[3] - e.box[1], color: toRgb(e.bg) }); }
  for (const e of painted) pg.drawRectangle({ x: e.box[0], y: e.box[1], width: e.box[2] - e.box[0], height: e.box[3] - e.box[1], color: toRgb(e.bg) });
}
// Takes the runs out of the streams they are in. The page's own content is replaced. A form is never changed in
// place, since other pages, or other places on this page, may draw it too: this use of it draws a changed copy under a
// new name instead, and so does every form on the way to it from the page. A form nothing draws any more leaves the
// file when it is saved (purgeRemovedPages), and the old words with it.
function rewriteStreams(ctx, pg, pageBytes, runs, take) {
  const streams = runs.streams, edits = new Map(), add = (k, e) => { if (!edits.has(k)) edits.set(k, []); edits.get(k).push(e); };
  for (const r of take) { add(r.sk, runEdit(r)); for (const mk of r.actual || []) add(mk.sk, actualTextEdit(mk)); }
  const todo = new Set();   // the forms with edits, and the forms that draw them
  for (let k of [...edits.keys()]) while (k && !todo.has(k)) { todo.add(k); k = streams.get(k).parent; }
  const added = new Map();   // stream key -> [[new name, ref, old name]]: the changed copies its content now draws
  // A resource dictionary that names the changed copies. The name each replaced goes, so the old form can leave the
  // file, unless something still draws it: the new content (a header drawn twice on a page keeps its unchanged copy),
  // or a form with no resources of its own, which looks its names up here. A page whose forms were not all read keeps
  // every name.
  const drawsIn = ops => ops.filter(o => o.op === 'Do' && o.args[0]?.name).map(o => o.args[0].name);
  const withAdded = (scope, list, content) => {
    const res = scope instanceof PDFDict ? scope.clone(ctx) : ctx.obj({}), xo = dictIn(scope, 'XObject')?.clone(ctx) || ctx.obj({});
    const drawn = new Set(drawsIn(parseContent(content)));
    for (const s of streams.values()) if (s.inherits && s.scope === scope) for (const nm of drawsIn(s.ops)) drawn.add(nm);
    for (const [nm, ref, old] of list) { xo.set(PDFName.of(nm), ref); if (!drawn.has(old) && !runs.capped) xo.delete(PDFName.of(old)); }
    res.set(PDFName.of('XObject'), xo);
    return res;
  };
  const SKIP = new Set(['/Length', '/Filter', '/DecodeParms', '/DL']), depth = k => k.split('/').length;
  for (const k of [...todo].sort((a, b) => depth(b) - depth(a))) {   // the deepest first, so each parent knows its children's new names
    const st = streams.get(k), content = applyEdits(st.bytes, edits.get(k) || []), copy = ctx.flateStream(content);
    for (const [key, v] of st.stream.dict.entries()) if (!SKIP.has(key.toString())) copy.dict.set(key, v);
    if (added.has(k)) copy.dict.set(PDFName.of('Resources'), withAdded(st.scope, added.get(k), content));
    const ref = ctx.register(copy), siblings = added.get(st.parent) || [];
    const names = dictIn(st.parent ? streams.get(st.parent).scope : pg.node.Resources(), 'XObject');
    let nm, n = 1; do nm = `${st.name}_ink${n++}`; while (siblings.some(([s]) => s === nm) || names?.has(PDFName.of(nm)));
    add(st.parent, { start: st.at, end: st.end, text: `${pdfToken({ name: nm })} Do` });
    added.set(st.parent, [...siblings, [nm, ref, st.name]]);
  }
  if (!edits.has('')) return;
  const content = applyEdits(pageBytes, edits.get(''));
  pg.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(content)));
  if (added.has('')) pg.node.set(PDFName.of('Resources'), withAdded(pg.node.Resources(), added.get(''), content));
}

/* ---------- Edit text as a word processor does it: paragraphs, their alignment and their own fonts ---------- */
// Edit text opens the paragraph that was clicked, read with the translated copy's engine (trLines, trElements): its
// lines, its left and right edges, first-line or hanging indent, line pitch and alignment (left, centred, right or
// justified), and the look of each of its words (font, size, colour, character spacing). The new text is set again as
// a word processor would set it: centred on the same axis, ending at the same right edge, justified to the same width
// with a ragged last line, or from the same left edge with the same indents; at the same size and pitch, from the first
// line's baseline down, wrapped at the paragraph's width (teLayout2). Each look keeps its font: the PDF's own when it
// holds every character typed (its glyphs are the ones the page already draws), else the same font installed on this
// computer, by PostScript or full name, else one of the same design or metrics (trStandIns), and a standard PDF font
// only when none of those can draw the text (teFaceFor). Text never gets smaller by itself: text that no longer fits
// above whatever is below the paragraph is shown as running over, and Shrink to fit makes it smaller on request.
// A paragraph with formulas, or one whose words are drawn together with other text, is edited a line at a time, as
// before, but still keeps its alignment and fonts.

const teFaces = new Map();   // face key -> face, or null when it cannot be had (see teFace*)
const TE_ALIGN_NAME = { left: 'Aligned left', center: 'Centred', right: 'Aligned right', justify: 'Justified' };

// The page as the translated copy reads it: lines, columns and paragraphs with their shapes. Kept with the page's text.
function tePage(p, src) {
  if (src.model !== undefined) return src.model;
  try {
    const P = { i: p.index, crop: { x0: p.view[0], y0: p.view[1], x1: p.view[2], y1: p.view[3] }, decor: [], annots: [] };
    const big = (P.crop.x1 - P.crop.x0) * (P.crop.y1 - P.crop.y0) * 0.85;
    P.gfx = (src.runs.gfx || []).filter(g => (g.x1 - g.x0) * (g.y1 - g.y0) < big);
    P.items = trItems(src.tc, src.runs);
    for (const it of P.items) { it.size = it.main?.size || it.s; it.cls = trClass(it); }
    P.upright = P.items.filter(it => it.main && it.main.Tr < 3 && Math.abs(it.uy) < 0.02 && it.ux > 0);
    P.gutter = trGutter(P.upright, P.crop);
    P.lines = trLines(P.upright, P.gutter);
    const n = new Map(); for (const l of P.lines) { const k = Math.round(l.size * 10) / 10; n.set(k, (n.get(k) || 0) + l.text.length); }
    P.body = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
    P.pitchFor = s => 1.2 * s;
    P.cols = trColumns(P);
    P.els = P.lines.length ? trElements(P) : [];
    src.model = P;
  } catch (e) { console.warn('edit text: the page could not be read as paragraphs', e); src.model = null; }
  return src.model;
}

// The words of some lines with their looks: one character after another, each with its look (an index in `looks`):
// a space where pieces stand apart, the lines joined by a space, a word broken by a hyphen at a line's end joined.
function teWords(lines, lookOf) {
  const chars = [], tabs = [];
  const push = (t, k) => { for (const c of t) chars.push([c, k]); };
  const space = k => { if (chars.length && !/\s/.test(chars.at(-1)[0])) chars.push([' ', chars.at(-1)?.[1] ?? k]); };
  lines.forEach((l, li) => {
    const ink = l.items.filter(it => it.str.trim());
    if (li && ink.length) {
      const nextWord = ink[0].str.trimStart();
      if (chars.length >= 2 && chars.at(-1)[0] === '-' && /\p{Ll}/u.test(chars.at(-2)[0]) && /^\p{Ll}/u.test(nextWord)) chars.pop();
      else space(lookOf(ink[0]));
    }
    let prevEnd = null;
    for (const it of l.items) {
      if (!it.str.trim()) { if (prevEnd !== null) space(chars.at(-1)?.[1] ?? 0); continue; }
      const k = lookOf(it);
      // (a gap much wider than a space is a tab: the words after it keep their place, as at a tab stop)
      if (prevEnd !== null && li === 0 && it.x - prevEnd > 0.9 * l.size && chars.length) { tabs.push(r2(it.x)); chars.push(['\t', k]); prevEnd = it.x + it.w; push(it.str.trimStart(), k); continue; }
      if (prevEnd !== null && it.x - prevEnd > 0.15 * l.size) space(k);
      push(/\s$/.test(chars.at(-1)?.[0] || ' ') ? it.str.trimStart() : it.str, k);
      prevEnd = it.x + it.w;
    }
  });
  while (chars.length && /\s/.test(chars.at(-1)[0])) chars.pop();
  // whitespace as one space (a tab stays a tab)
  const out = []; for (const ch of chars) { if (ch[0] === '\t') { if (out.at(-1)?.[0] === ' ') out.pop(); out.push(ch); } else if (/\s/.test(ch[0])) { if (out.length && /\s/.test(out.at(-1)[0])) continue; out.push([' ', ch[1]]); } else out.push(ch); }
  return { ...teSpansOf(out), tabs };
}
// [[char, look]...] as { text, spans: [[from, to, look]...] }
function teSpansOf(chars) {
  let text = ''; const spans = [];
  for (const [c, k] of chars) { const last = spans.at(-1); if (last && last[2] === k) last[1] += c.length; else spans.push([text.length, text.length + c.length, k]); text += c; }
  return { text, spans };
}
const teLookAt = (spans, i) => { for (const s of spans) if (i >= s[0] && i < s[1]) return s[2]; return spans.at(-1)?.[2] ?? 0; };

// What Edit text opens at a point of a page: a paragraph, or a line of one ({ lines, runs, text, spans, looks, para }),
// or a reason it cannot. `line` is the line found the old way (lineAt), for what the page model does not cover.
function teParagraphAt(p, src, line, [px, py]) {
  const P = tePage(p, src);
  const looks = [], lookIdx = new Map();
  const lookOf = it => {
    const r = it.main, key = trLook(it) + '|' + (Math.round((r?.size || it.size) * 100) / 100) + '|' + (r?.Tc || 0) + '|' + (r?.sc && r?.tfs ? r.sc / r.tfs : 1);
    if (!lookIdx.has(key)) {
      const f = r?.font, st = f?.style || fontStyleOf('');
      lookIdx.set(key, looks.length);
      looks.push({ size: r2(r?.size || it.size), color: trHex(r?.fill || [0, 0, 0]), ps: trBase(f) || '', family: st.family, bold: !!st.bold, italic: !!st.italic,
        Tc: r?.Tc || 0, Th: r?.sc && r?.tfs ? r2(r.sc / r.tfs) : 1, ref: r ? [r2(r.x0), r2(r.y0), r2(r.size), r.start, r2(r.adv), r.sk] : null, own: !!f?.fd });
    }
    return lookIdx.get(key);
  };
  const within = (l, x, y) => y >= l.y - 0.35 * l.size && y <= l.y + 1.0 * l.size && x >= l.x0 - 1 && x <= l.x1 + 1;
  let q = P?.els.find(e => e.type === 'para' && e.lines.some(l => within(l, px, py)));
  // a paragraph whose words take in formulas, a label drawn with its text, or pieces drawn by runs that also draw
  // words outside it, is edited a line at a time
  const itemsOf = ls => ls.flatMap(l => l.items);
  const clean = qq => {
    const its = itemsOf(qq.lines), set = new Set(its);
    if (its.some(it => it.str.trim() && (!it.main || it.cls !== 'text'))) return false;
    const runs = new Set(its.flatMap(it => it.runs));
    return P.items.every(it => set.has(it) || !it.str.trim() || !it.runs.some(r => runs.has(r)));
  };
  // (a line with words far apart on it, two names on a cover page, is edited a piece at a time)
  const apart = l => { const ink = l.items.filter(it => it.str.trim()); return ink.some((it, k) => k && it.x - (ink[k - 1].x + ink[k - 1].w) > 2.2 * l.size); };
  let lines;
  if (q && clean(q) && !q.lines.some(apart)) lines = q.lines;
  else {
    // the clicked line alone: the pieces of the page model's line that the old way took (lineAt), as a paragraph of one
    const L = P?.lines.find(l => within(l, px, py));
    if (!P || !L) return null;
    const pick = L.items.filter(it => { const mid = it.x + it.w / 2; return mid > line.x0 - 0.5 && mid < line.x1 + 0.5; });
    if (!pick.length || pick.some(it => it.str.trim() && (!it.main || it.cls !== 'text'))) return null;
    const one = { ...L, items: pick, x0: Math.min(...pick.filter(it => it.str.trim()).map(it => it.x)), x1: Math.max(...pick.filter(it => it.str.trim()).map(it => it.x + it.w)) };
    const col = P.cols.find(c => one.x0 >= c.x0 - 4 && one.x0 <= c.x1) || P.cols[0];
    q = trParaShape(P, { lines: [one], x1: one.x1, left: one.x0, pitch: null, col }, col);
    q.label = null; q.alone = true;
    lines = [one];
  }
  const runs = [...new Set(itemsOf(lines).flatMap(it => it.runs))];
  const { text, spans, tabs } = teWords(lines, lookOf);
  // the room: the column the paragraph is in, and on its own line, up to the next words beside it
  const col = q.col >= 0 && P.cols[q.col] ? P.cols[q.col] : { x0: P.cols[0].x0, x1: P.cols.at(-1).x1 };
  let colL = Math.min(col.x0, q.x0), colR = Math.max(col.x1, q.x1);
  // (on a page of one column, the right margin is at least the left one mirrored: a page of a few short lines does not
  // show where its margin is)
  if (P.cols.length === 1) colR = Math.max(colR, p.view[2] - (P.cols[0].x0 - p.view[0]));
  if (colR - colL < 40) { colL = Math.min(colL, p.view[0] + 36); colR = Math.max(colR, p.view[2] - 36); }
  const mine = new Set(itemsOf(lines));
  for (const l of lines) for (const it of P.lines.find(o => Math.abs(o.y - l.y) < 0.3 * l.size)?.items || []) {
    if (mine.has(it) || !it.str.trim()) continue;
    if (it.x >= l.x1 - 0.5) colR = Math.min(colR, it.x - 0.6 * l.size);
    else if (it.x + it.w <= l.x0 + 0.5) colL = Math.max(colL, it.x + it.w + 0.6 * l.size);
  }
  // A line alone is centred or set to the right when other lines of the page share its middle or its end and start
  // elsewhere (a title page's lines, centred between margins the page does not show).
  let align = q.align;
  if (lines.length === 1 && align === 'left') {
    const l = lines[0], mid = (l.x0 + l.x1) / 2, others = P.lines.filter(o => o !== l && !o.items.some(it => mine.has(it)) && o.text.trim().length > 1);
    if (others.some(o => Math.abs((o.x0 + o.x1) / 2 - mid) < 1.5 && Math.abs(o.x0 - l.x0) > 3)) align = 'center';
    else if (l.x0 > colL + 0.25 * (colR - colL) && others.some(o => Math.abs(o.x1 - l.x1) < 1.5 && Math.abs(o.x0 - l.x0) > 3)) align = 'right';
  }
  // the first thing below the paragraph, across its width: the new text may come down to it
  const last = lines.at(-1), x0 = Math.min(colL, q.x0), x1 = Math.max(colR, q.x1);
  let floor = p.view[1] + 0.5 * last.size;
  for (const o of P.lines) if (o.y < last.y - 0.3 * last.size && !o.items.some(it => mine.has(it)) && o.x1 > x0 && o.x0 < x1) floor = Math.max(floor, o.y + 0.8 * o.size);
  for (const g of P.gfx) if (g.y1 < last.y - 0.3 * last.size && g.x1 > x0 && g.x0 < x1 && g.y1 - g.y0 < 0.9 * (p.view[3] - p.view[1])) floor = Math.max(floor, g.y1);
  const n = lines.length, firstX = lines[0].x0;
  const para = {
    align, n, base: r2(lines[0].y), pitch: r2(n > 1 ? q.pitch : 1.2 * q.size), size: r2(q.size),
    left: r2(q.hang ? q.x0 + q.hangW : q.x0), first: r2(firstX), right: r2(align === 'justify' ? q.x1 : Math.max(q.x1, colR)),
    axis: r2(n > 1 ? median(lines.map(l => (l.x0 + l.x1) / 2)) : (lines[0].x0 + lines[0].x1) / 2), end: r2(q.x1),
    colL: r2(colL), colR: r2(colR), widest: r2(Math.max(...lines.map(l => l.x1 - l.x0))), floor: r2(floor), tabs,
  };
  if (align === 'right') para.right = r2(q.x1);
  return { lines, runs, text, spans, looks, para, q };
}

// ---- fonts for edited text

// The Unicode characters a PDF font can be asked to draw, each with its character code: from its ToUnicode map, or
// for a simple font with no such map, from the WinAnsi encoding it names.
function teCodeMap(ctx, fd, f) {
  const map = new Map();
  try {
    const tu = fd.lookup(PDFName.of('ToUnicode'));
    // (a hostile map is bounded: a stream too big to be a font's map is not read, and at most 200,000 codes are)
    if (tu instanceof PDFLib.PDFRawStream && tu.contents.length <= 1_000_000) {
      const s = new TextDecoder('latin1').decode(PDFLib.decodePDFRawStream(tu).decode()).slice(0, 2_000_000);
      const hex = h => parseInt(h, 16), uni = h => { let out = ''; for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(hex(h.slice(i, i + 4))); return out; };
      let budget = 200_000;
      const blocks = (open, close) => { const out = []; for (let at = s.indexOf(open); at >= 0;) { const end = s.indexOf(close, at); if (end < 0) break; out.push(s.slice(at + open.length, end)); at = s.indexOf(open, end); } return out; };
      for (const blk of blocks('beginbfchar', 'endbfchar')) for (const m of blk.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) { if (--budget < 0) return map; const u = uni(m[2]); if ([...u].length === 1 && !map.has(u)) map.set(u, hex(m[1])); }
      for (const blk of blocks('beginbfrange', 'endbfrange')) {
        for (const m of blk.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
          const lo = hex(m[1]), hi = Math.min(hex(m[2]), lo + 0xffff);
          if (m[3]) { const base = uni(m[3]); if ([...base].length !== 1) continue; const b0 = base.codePointAt(0); for (let c = lo; c <= hi && b0 + c - lo < 0x110000; c++) { if (--budget < 0) return map; const u = String.fromCodePoint(b0 + c - lo); if (!map.has(u)) map.set(u, c); } }
          else for (const [k, x] of [...m[4].matchAll(/<([0-9a-fA-F]+)>/g)].entries()) { if (--budget < 0) return map; const u = uni(x[1]); if ([...u].length === 1 && !map.has(u)) map.set(u, lo + k); }
        }
      }
      return map;
    }
  } catch { /* an unreadable map: as if there were none */ }
  if (f.two) return map;
  const enc = fd.lookup(PDFName.of('Encoding'));
  if (enc instanceof PDFName && enc.toString() === '/WinAnsiEncoding') {
    const win = stdFontsNow?.Helvetica?.embedder?.encoding;
    for (let c = 32; c < 256 && win; c++) { try { const ch = String.fromCharCode(c); const e = win.encodeUnicodeCodePoint(c); if (e?.code === c) map.set(ch, c); } catch { /* not in WinAnsi */ } }
    for (const [u, c] of [['€', 128], ['‚', 130], ['ƒ', 131], ['„', 132], ['…', 133], ['†', 134], ['‡', 135], ['ˆ', 136], ['‰', 137], ['Š', 138], ['‹', 139], ['Œ', 140], ['Ž', 142], ['‘', 145], ['’', 146], ['“', 147], ['”', 148], ['•', 149], ['–', 150], ['—', 151], ['˜', 152], ['™', 153], ['š', 154], ['›', 155], ['œ', 156], ['ž', 158], ['Ÿ', 159]]) map.set(u, c);
  }
  return map;
}
// The codes a page draws with a font (so the PDF's copy of the font has their glyphs, whatever it left out).
function teUsedCodes(runs, f) {
  const used = new Set();
  for (const r of runs) {
    if (r.font !== f) continue;
    const parts = r.op === 'TJ' ? (Array.isArray(r.args[0]) ? r.args[0] : []) : [r.args[r.args.length - 1]];
    for (const part of parts) if (part?.str) for (let i = 0; i < part.str.length; i += f.two ? 2 : 1) used.add(f.two ? (part.str[i] << 8) | (part.str[i + 1] ?? 0) : part.str[i]);
  }
  return used;
}
// The PDF's own font for a look: { kind: 'own', has(ch), adv(ch) in 1/1000 em, codes(text), css }.
async function teOwnFace(p, look, src) {
  const key = `own:${p.doc}:${look.ref?.join(',')}`;
  if (teFaces.has(key)) return teFaces.get(key);
  let face = null;
  try {
    const run = look.ref && src.runs.find(r => Math.abs(r.x0 - look.ref[0]) < 0.6 && Math.abs(r.y0 - look.ref[1]) < 0.6 && r.start === look.ref[3] && r.sk === look.ref[5]);
    const f = run?.font;
    if (f?.fd && f.ok) {
      const lib = await libDocOf(p.doc), map = teCodeMap(lib.context, f.fd, f), used = teUsedCodes(src.runs, f);
      const codeOf = ch => (map.has(ch) && used.has(map.get(ch)) ? map.get(ch) : null);
      face = { kind: 'own', ps: trBase(f), two: f.two, has: ch => codeOf(ch) !== null, adv: ch => f.width(codeOf(ch) ?? 32), codes: t => [...t].map(codeOf), fontKey: trFontId(f.fd), css: '' };
      // on screen, in the PDF's own program where the browser can draw it from Unicode
      const own = await trEmbedded({ faces: new Map(), loaded: [] }, lib.context, f).catch(() => null);
      if (own && [...'abcdefghijklmnopqrstuvwxyz'].some(ch => own.chars.has(ch.codePointAt(0)))) face.css = `"${own.name}"`;
    }
  } catch (e) { console.warn('edit text: own font', e); face = null; }
  teFaces.set(key, face);
  return face;
}
// The glyph table of an sfnt font: character -> glyph, advance widths, units per em, and whether it may be embedded.
function teSfnt(bytes) {
  const sf = sfntRead(bytes); if (!sf) return null;
  const t = sf.tables, head = t.get('head'), hhea = t.get('hhea'), hmtx = t.get('hmtx'), maxp = t.get('maxp'), os2 = t.get('OS/2');
  if (!head || !hhea || !hmtx || !maxp || !t.get('glyf') || !t.get('loca')) return null;   // TrueType outlines only (see teInstalledFace)
  const upm = dvOf(head).getUint16(18) || 1000, nh = dvOf(hhea).getUint16(34), ng = dvOf(maxp).getUint16(4), hv = dvOf(hmtx);
  const adv = g => { const x = Math.min(g, nh - 1); return nh > 0 && 4 * x + 2 <= hmtx.length ? hv.getUint16(4 * x) : upm / 2; };
  const cmap = sfntCmap(t); if (!cmap) return null;
  const fsType = os2 && os2.length >= 10 ? dvOf(os2).getUint16(8) : 0;
  const hd = dvOf(head), hh = dvOf(hhea);
  return { sf, cmap, adv, upm, ng, restricted: (fsType & 0x000f) === 0x0002,
    bbox: [hd.getInt16(36), hd.getInt16(38), hd.getInt16(40), hd.getInt16(42)].map(v => Math.round(v * 1000 / upm)),
    ascent: Math.round(hh.getInt16(4) * 1000 / upm), descent: Math.round(hh.getInt16(6) * 1000 / upm),
    italicAngle: (() => { const post = t.get('post'); return post && post.length >= 8 ? dvOf(post).getInt32(4) / 65536 : 0; })() };
}
// An installed font, by PostScript or full name, with TrueType outlines (a CFF font is converted by the desktop app):
// { kind: 'installed', ps, has, adv, gid(ch), sfnt, bytes, css }. Only the desktop app can look fonts up.
async function teInstalledFace(ps) {
  const key = `inst:${ps}`;
  if (teFaces.has(key)) return teFaces.get(key);
  let face = null;
  try {
    if (ps && /^[A-Za-z0-9][A-Za-z0-9._+, -]{0,126}$/.test(ps) && typeof native?.translation?.font === 'function') {
      const r = await native.translation.font(ps, { truetype: true });
      const s = r?.bytes && teSfnt(r.bytes);
      if (s && !s.restricted) {
        const name = `inkwell-te-${teFaces.size}`, ff = new FontFace(name, r.bytes);
        await ff.load(); document.fonts.add(ff);
        const gid = ch => { const g = s.cmap.get(ch.codePointAt(0)); return g != null && g < s.ng ? g : null; };
        face = { kind: 'installed', ps: r.name, has: ch => /\s/.test(ch) || gid(ch) !== null, adv: ch => Math.round(s.adv(gid(ch) ?? 0) * 1000 / s.upm), gid, sfnt: s, bytes: r.bytes, css: `"${name}"` };
      }
    }
  } catch (e) { console.warn('edit text: installed font', ps, e?.message); face = null; }
  teFaces.set(key, face);
  return face;
}
// A standard PDF font in the look's family, weight and slant: the last resort.
function teStdFace(look) {
  const name = stdName({ family: look.family, bold: look.bold, italic: look.italic }), f = stdFontsNow?.[name];
  if (!f) return null;
  const key = `std:${name}`;
  if (!teFaces.has(key)) teFaces.set(key, { kind: 'std', ps: name, std: f, has: ch => { try { f.encodeText(ch); return true; } catch { return false; } }, adv: ch => { try { return f.widthOfTextAtSize(ch, 1000); } catch { return 500; } }, css: FONT_CSS[look.family] || FONT_CSS.helv, weight: look.bold ? 700 : 400, italic: look.italic });
  return teFaces.get(key);
}
// The faces a look may be drawn in, best first, as far as they are known now (teLoadFaces fetches the rest).
function teCandidates(p, look) {
  const out = [];
  if (look.own && look.ref) out.push(`own:${p.doc}:${look.ref.join(',')}`);
  if (look.ps) { out.push(`inst:${look.ps}`); for (const c of trStandIns(look.ps, { bold: look.bold, italic: look.italic })) out.push(`inst:${c.ps}`); }
  return out;
}
// The face that draws a look's text: the first that can draw every character of it.
function teFaceFor(p, look, text) {
  for (const k of teCandidates(p, look)) { const f = teFaces.get(k); if (f && [...text].every(ch => /\s/.test(ch) || f.has(ch))) return f; }
  const std = teStdFace(look);
  return std && [...text].every(ch => /\s/.test(ch) || std.has(ch)) ? std : null;
}
// Fetches the faces a look's text needs, best first, stopping at the first that draws all of it.
async function teLoadFaces(p, a) {
  if (!stdFontsNow) await stdFonts().catch(() => {});
  let src = null; try { src = await lineSources(p); } catch { /* the page's text cannot be read: standard fonts */ }
  for (const [k, look] of a.looks.entries()) {
    const text = a.spans.filter(s => s[2] === k).map(s => a.text.slice(s[0], s[1])).join('') || 'a';
    for (const key of teCandidates(p, look)) {
      if (!teFaces.has(key)) {
        if (key.startsWith('own:')) { if (src) await teOwnFace(p, look, src); else teFaces.set(key, null); }
        else await teInstalledFace(key.slice(5));
      }
      const f = teFaces.get(key); if (f && [...text].every(ch => /\s/.test(ch) || f.has(ch))) break;
    }
  }
}

// ---- laying out an edited paragraph

// The paragraph's new lines: [{ x, y (baseline), w, words: [{ x, pieces: [{ text, look, face }] }] }], every position in
// page space; `size` the factor Shrink to fit set (1: the original sizes); `over` whether it runs past the room below.
function teLayout2(a, p) {
  const P = a.para, fit = a.fit || 1, text = String(a.text || '');
  const faceOf = new Map(a.looks.map((lk, k) => [k, null]));
  for (const k of faceOf.keys()) {
    const t = a.spans.filter(s => s[2] === k).map(s => text.slice(s[0], s[1])).join('');
    faceOf.set(k, teFaceFor(p, a.looks[k], t) || teStdFace(a.looks[k]));
  }
  const W = (ch, k) => { const lk = a.looks[k], f = faceOf.get(k); return ((f ? f.adv(ch) : 500) / 1000 * lk.size * fit + (lk.Tc || 0) * fit) * (lk.Th || 1); };
  // words: runs of characters between spaces (or line breaks), each a list of pieces of one look
  const words = []; let cur = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], k = teLookAt(a.spans, i);
    if (ch === '\n') { cur = null; words.push({ br: true }); continue; }
    if (ch === '\t') { cur = null; words.push({ tab: true, w: W(' ', k), k }); continue; }
    if (ch === ' ') { cur = null; words.push({ sp: true, w: W(' ', k), k }); continue; }
    if (!cur) words.push(cur = { pieces: [], w: 0 });
    const last = cur.pieces.at(-1);
    if (last && last.look === k) last.text += ch; else cur.pieces.push({ text: ch, look: k, face: faceOf.get(k) });
    cur.w += W(ch, k);
  }
  const room = i => {
    if (P.align === 'center') return Math.max(P.widest, 2 * Math.min(P.axis - P.colL, P.colR - P.axis));
    if (P.align === 'right') return Math.max(P.widest, P.right - P.colL);
    return P.right - (i ? P.left : P.first);
  };
  const lines = []; let line = { words: [], w: 0, hard: false }, pend = 0;
  const flush = hard => { line.hard = hard; lines.push(line); line = { words: [], w: 0, hard: false }; pend = 0; };
  let tabN = 0;
  const startOf = i => (P.align === 'center' || P.align === 'right' ? null : i ? P.left : P.first);
  for (const w of words) {
    if (w.br) { flush(true); continue; }
    // a tab goes on to the stop the original had (on the line it was on), or is a space
    if (w.tab) { const stop = P.tabs?.[tabN++], x0 = startOf(lines.length); if (line.words.length) pend += stop != null && x0 != null && x0 + line.w + pend < stop - 0.5 ? stop - (x0 + line.w) : w.w; continue; }
    if (w.sp) { if (line.words.length) pend += w.w; continue; }
    if (line.words.length && line.w + pend + w.w > room(lines.length) + 0.01) flush(false);
    if (line.words.length) { line.w += pend; }
    line.words.push({ ...w, gap: line.words.length ? pend : 0 }); line.w += w.w; pend = 0;
  }
  lines.push(line); line.hard = true;
  const size = P.size * fit, pitch = P.pitch * fit;
  const out = lines.map((l, i) => {
    const y = P.base - i * pitch, avail = room(i);
    let x = P.align === 'center' ? P.axis - l.w / 2 : P.align === 'right' ? P.right - l.w : i ? P.left : P.first;
    // justified: the room left over goes into the spaces, but for the paragraph's last line and lines ended by hand
    const extra = P.align === 'justify' && !l.hard && l.words.length > 1 ? (avail - l.w) / (l.words.length - 1) : 0;
    const placed = []; let at = x;
    l.words.forEach((w, j) => { if (j) at += w.gap + extra; placed.push({ x: at, pieces: w.pieces }); at += w.w; });
    return { x, y, w: l.w + extra * Math.max(0, l.words.length - 1), words: placed };
  });
  const bottom = out.at(-1).y - 0.28 * size;
  return { lines: out, size: fit, pitch, over: bottom < P.floor - 0.3, extra: out.length - P.n, top: P.base + 0.95 * size, bottom };
}
// The largest size factor, in hundredths, at which the text fits above what is below it (for Shrink to fit).
function teShrinkFit(a, p) {
  let lo = 0.3, hi = 1;
  if (!teLayout2({ ...a, fit: 1 }, p).over) return 1;
  for (let k = 0; k < 12; k++) { const mid = (lo + hi) / 2; if (teLayout2({ ...a, fit: mid }, p).over) hi = mid; else lo = mid; }
  return Math.floor(lo * 100) / 100;
}

// ---- on screen

// An edited paragraph on the page: its old lines covered in their background, the new lines drawn word by word where
// they will be saved (an SVG text per line: its baseline is exact), and a frame of the new text for selecting it.
function teRender2(v, p, vp, a) {
  for (const b of a.boxes) {
    const [l, t, r, bb] = boxView({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }, vp);
    v.ann.append(h('div', { class: 'te-mask', style: { left: l + 'px', top: t + 'px', width: r - l + 'px', height: bb - t + 'px', background: a.bg } }));
  }
  const L = teLayout2(a, p), sc = vp.scale, dg = rotDelta(vp, { rot: 0 });
  const svg = sv('svg', { class: 'te-svg', width: vp.width, height: vp.height, 'aria-hidden': 'true' });
  for (const ln of L.lines) {
    if (!ln.words.length) continue;
    const [ox, oy] = vp.toView(ln.x, ln.y);
    const txt = sv('text', { x: ox, y: oy, transform: dg ? `rotate(${dg} ${ox} ${oy})` : null, 'xml:space': 'preserve' });
    for (const w of ln.words) {
      let first = true;
      for (const pc of w.pieces) {
        const lk = a.looks[pc.look], f = pc.face;
        const sp = sv('tspan', { ...(first ? { x: ox + (w.x - ln.x) * sc } : {}), fill: lk.color, 'font-size': lk.size * (L.size) * sc, 'font-family': f?.css || FONT_CSS[lk.family] || FONT_CSS.helv,
          'font-weight': f?.kind === 'std' || !f?.css?.includes('inkwell') ? (lk.bold ? 700 : 400) : 400, 'font-style': (f?.kind === 'std' || !f?.css?.includes('inkwell')) && lk.italic ? 'italic' : 'normal' });
        sp.textContent = pc.text; txt.append(sp); first = false;
      }
    }
    svg.append(txt);
  }
  v.ann.append(svg);
  // the frame: the new text's box, which selects and opens it
  const x0 = Math.min(...L.lines.map(l => l.x)), x1 = Math.max(...L.lines.map(l => l.x + l.w), x0 + 4);
  const [l, t, r, b] = boxView({ x0, y0: L.bottom, x1, y1: L.top }, vp);
  v.ann.append(h('div', { class: 't-annot te-annot te2' + (L.over ? ' te-over' : ''), 'data-aid': a.id, title: L.over ? 'This text runs over what is below it. Select it for Shrink to fit.' : '', style: { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' } }));
}
// The editor of a paragraph: its words with their looks, set as the paragraph will be (alignment, width, indent, line
// pitch, size), with a note of the alignment it keeps. While typing, a frame shows when the text runs over.
function teEditor2(el, a, p) {
  const vp = pageVP(p), sc = vp.scale, P = a.para, main = a.looks[teLookAt(a.spans, 0)] || a.looks[0];
  const left = P.align === 'center' ? P.axis - teLayout2({ ...a, text: a.text }, p).lines.reduce((m, l) => Math.max(m, l.w), P.widest) / 2 : P.align === 'right' ? P.colL : Math.min(P.left, P.first);
  const right = P.align === 'center' ? 2 * P.axis - left : P.right;
  const k = a.fit || 1, [vx, vy] = vp.toView(left, P.base + (P.pitch / 2 + 0.34 * P.size) * k), f = teFaceFor(p, main, a.text) || teStdFace(main);
  el.replaceChildren();
  for (const [s, e, k] of a.spans) {
    const lk = a.looks[k], ff = teFaceFor(p, lk, a.text.slice(s, e)) || teStdFace(lk);
    el.append(h('span', { 'data-k': String(k), text: a.text.slice(s, e), style: { fontFamily: ff?.css || FONT_CSS[lk.family], fontWeight: ff?.css?.includes('inkwell') ? '400' : lk.bold ? '700' : '400', fontStyle: !ff?.css?.includes('inkwell') && lk.italic ? 'italic' : 'normal', color: lk.color, fontSize: lk.size * (a.fit || 1) * sc + 'px' } }));
  }
  Object.assign(el.style, { left: vx + 'px', top: vy + 'px', width: Math.max(20, (right - left) * sc) + 'px', height: 'auto', fontSize: main.size * (a.fit || 1) * sc + 'px', fontFamily: f?.css || FONT_CSS[main.family],
    lineHeight: P.pitch * (a.fit || 1) * sc + 'px', textAlign: P.align === 'justify' ? 'justify' : P.align, textIndent: P.align === 'left' || P.align === 'justify' ? (P.first - P.left) * sc + 'px' : '0', background: a.bg,
    tabSize: 4, padding: '0', minHeight: '0', transform: `rotate(${rotDelta(vp, { rot: 0 })}deg)` });
  el.dataset.align = P.align;
}
// The text and looks an editor holds now: each character takes the look of the piece it was typed in.
function teReadEditor(el, a) {
  const chars = [];
  const walk = (node, k) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) for (const ch of c.data.replace(/\r/g, '')) chars.push([ch, k]);
      else if (c.nodeName === 'BR') chars.push(['\n', k]);
      else if (c.nodeType === 1) walk(c, c.dataset?.k !== undefined && a.looks[+c.dataset.k] ? +c.dataset.k : k);
    }
  };
  walk(el, teLookAt(a.spans, 0));
  while (chars.length && chars.at(-1)[0] === '\n') chars.pop();
  return teSpansOf(chars.map(([c, k]) => [c === ' ' ? ' ' : c, k]));
}

// ---- saving

// An edited paragraph, drawn into its page: each word at its place, in its look's font. The PDF's own font is used by
// reference (its dictionary found again through the runs taken out: teSaveFonts); an installed font is embedded once
// for the whole file, with only the glyphs the edits use (teEmbedFonts); a standard font as pdf-lib embeds it.
const teSaveFonts = new WeakMap();   // edit -> Map(look -> the font dictionary of its own font, in the file being saved)
async function drawEditedText2(doc, pg, p, a, cache) {
  if (!a.text.trim()) return;
  await teLoadFaces(p, a);
  const L = teLayout2(a, p), ctx = doc.context, own = teSaveFonts.get(a) || new Map();
  const ops = [PDFLib.pushGraphicsState(), PDFLib.beginText()];
  const names = new Map();   // face (or own font dictionary) -> resource name on this page
  const resName = (key, ref, base) => { if (!names.has(key)) names.set(key, pg.node.newFontDictionary(base, ref)); return names.get(key); };
  let lastFont = '', lastFill = '', lastTc = null, lastTh = null;
  for (const ln of L.lines) for (const w of ln.words) {
    let x = w.x;
    for (const pc of w.pieces) {
      const lk = a.looks[pc.look], f = pc.face, size = lk.size * L.size;
      let name, hex;
      if (f?.kind === 'own' && own.has(pc.look)) {
        const fd = own.get(pc.look), ref = ctx.getObjectRef(fd) || ctx.register(fd);
        name = resName('own:' + ref.toString(), ref, 'InkE');
        hex = pc.text.split('').map(ch => { const c = f.codes(ch)[0] ?? 0; return c.toString(16).padStart(f.two ? 4 : 2, '0'); }).join('');
      } else if (f?.kind === 'installed') {
        const e = cache.teInst ??= new Map();
        if (!e.has(f.ps)) e.set(f.ps, { face: f, ref: ctx.nextRef(), gids: new Map() });
        const ent = e.get(f.ps);
        name = resName('inst:' + f.ps, ent.ref, 'InkE');
        hex = [...pc.text].map(ch => { const g = f.gid(ch) ?? 0; ent.gids.set(g, ch); return g.toString(16).padStart(4, '0'); }).join('');
      } else {
        const std = f?.kind === 'std' ? f : teStdFace(lk);
        if (!cache.fonts[std.ps]) cache.fonts[std.ps] = await doc.embedFont(std.ps);
        const font = cache.fonts[std.ps];
        name = resName('std:' + std.ps, font.ref, font.name);
        try { hex = font.encodeText(pc.text).toString().slice(1, -1); } catch { hex = ''; }
      }
      const fillKey = lk.color;
      if (name + size !== lastFont) { ops.push(PDFLib.setFontAndSize(name, size)); lastFont = name + size; }
      if (fillKey !== lastFill) { const c = toRgb(lk.color); ops.push(PDFLib.setFillingRgbColor(c.red, c.green, c.blue)); lastFill = fillKey; }
      if ((lk.Tc || 0) * L.size !== lastTc) { ops.push(PDFLib.setCharacterSpacing((lk.Tc || 0) * L.size)); lastTc = (lk.Tc || 0) * L.size; }
      if ((lk.Th || 1) !== lastTh) { ops.push(PDFLib.PDFOperator.of(PDFLib.PDFOperatorNames.SetTextHorizontalScaling, [PDFLib.PDFNumber.of((lk.Th || 1) * 100)])); lastTh = lk.Th || 1; }
      ops.push(PDFLib.setTextMatrix(1, 0, 0, 1, x, ln.y), PDFLib.showText(PDFLib.PDFHexString.of(hex)));
      x += [...pc.text].reduce((s, ch) => s + ((f ? f.adv(ch) : 500) / 1000 * size + (lk.Tc || 0) * L.size) * (lk.Th || 1), 0);
    }
  }
  ops.push(PDFLib.endText(), PDFLib.popGraphicsState());
  pg.pushOperators(...ops);
}
// The installed fonts the edits used, embedded as Type 0 fonts (Identity-H: a character code is a glyph number) with
// TrueType outlines, the glyphs the edits did not use emptied, widths, and a ToUnicode map so the words can be copied
// and searched.
function teEmbedFonts(doc, cache) {
  const ctx = doc.context;
  for (const [ps, { face, ref, gids }] of cache.teInst || []) {
    const s = face.sfnt, tag = Array.from({ length: 6 }, (_, k) => String.fromCharCode(65 + ((ps.length * 7 + k * 5 + gids.size) % 26))).join('');
    const base = `${tag}+${ps.replace(/[^A-Za-z0-9+-]/g, '')}`;
    const keep = new Set([0, ...gids.keys()]);
    const program = teSubsetGlyphs(s.sf, keep) || face.bytes;
    const file = ctx.flateStream(program, { Length1: program.length });
    const fdesc = ctx.obj({ Type: 'FontDescriptor', FontName: PDFName.of(base), Flags: 32, FontBBox: s.bbox, ItalicAngle: s.italicAngle, Ascent: s.ascent, Descent: s.descent, CapHeight: Math.round(s.ascent * 0.7), StemV: 80, FontFile2: ctx.register(file) });
    const W = []; for (const g of [...keep].sort((x, y) => x - y)) W.push(g, [Math.round(s.adv(g) * 1000 / s.upm)]);
    const cid = ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: PDFName.of(base), CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, FontDescriptor: ctx.register(fdesc), DW: 1000, W, CIDToGIDMap: 'Identity' });
    const hex4 = n => n.toString(16).padStart(4, '0');
    const pairs = [...gids].filter(([g]) => g).map(([g, ch]) => `<${hex4(g)}> <${[...ch].map(c => { const u = c.codePointAt(0); return u > 0xffff ? hex4(0xd800 + ((u - 0x10000) >> 10)) + hex4(0xdc00 + ((u - 0x10000) & 0x3ff)) : hex4(u); }).join('')}>`);
    let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
    for (let i = 0; i < pairs.length; i += 100) cmap += `${Math.min(100, pairs.length - i)} beginbfchar\n${pairs.slice(i, i + 100).join('\n')}\nendbfchar\n`;
    cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
    const tu = ctx.flateStream(new TextEncoder().encode(cmap));
    ctx.assign(ref, ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: PDFName.of(base), Encoding: 'Identity-H', DescendantFonts: [ctx.register(cid)], ToUnicode: ctx.register(tu) }));
  }
}
// A TrueType font with the glyphs not in `keep` emptied (their numbers stay, so codes still name the same glyphs); the
// parts a kept composite glyph is built of are kept too. null when its tables cannot be read.
function teSubsetGlyphs(sf, keep) {
  const t = sf.tables, head = t.get('head'), loca = t.get('loca'), glyf = t.get('glyf');
  if (!head || !loca || !glyf) return null;
  const long = dvOf(head).getInt16(50) === 1, lv = dvOf(loca), n = (long ? loca.length / 4 : loca.length / 2) - 1, gv = dvOf(glyf);
  const off = g => (long ? lv.getUint32(g * 4) : lv.getUint16(g * 2) * 2);
  const want = new Set([...keep].filter(g => g >= 0 && g < n)), todo = [...want];
  while (todo.length) {   // the parts of composite glyphs
    const g = todo.pop(), a = off(g), b = off(g + 1);
    if (b - a < 10 || b > glyf.length || gv.getInt16(a) >= 0) continue;
    let o = a + 10;
    for (let guard = 0; guard < 64 && o + 4 <= b; guard++) {
      const flags = gv.getUint16(o), part = gv.getUint16(o + 2);
      if (part < n && !want.has(part)) { want.add(part); todo.push(part); }
      o += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
      if (!(flags & 0x20)) break;
    }
  }
  const parts = []; let size = 0; const offs = new Uint32Array(n + 1);
  for (let g = 0; g < n; g++) {
    offs[g] = size;
    if (want.has(g)) { const a = off(g), b = Math.min(off(g + 1), glyf.length); if (b > a) { const d = glyf.subarray(a, b); parts.push(d); size += d.length; if (size % 4) { const pad = 4 - (size % 4); parts.push(new Uint8Array(pad)); size += pad; } } }
  }
  offs[n] = size;
  if (size > 32 * 1048576) return null;   // (overlapping offsets could make the subset bigger than any font)
  const newGlyf = new Uint8Array(size); let at = 0; for (const d of parts) { newGlyf.set(d, at); at += d.length; }
  const newLoca = new Uint8Array((n + 1) * 4), nl = new DataView(newLoca.buffer); for (let g = 0; g <= n; g++) nl.setUint32(g * 4, offs[g]);
  const newHead = head.slice(); new DataView(newHead.buffer).setInt16(50, 1); new DataView(newHead.buffer).setUint32(8, 0);
  const tables = new Map(t); tables.set('glyf', newGlyf); tables.set('loca', newLoca); tables.set('head', newHead);
  for (const tg of ['DSIG', 'hdmx', 'LTSH', 'VDMX', 'kern', 'GPOS', 'GSUB', 'GDEF', 'JSTF', 'BASE', 'morx', 'mort', 'feat', 'prop']) tables.delete(tg);   // (not needed to draw glyphs by number)
  const tags = [...tables.keys()].sort(), nt = tags.length, sel = Math.floor(Math.log2(nt));
  let total = 12 + nt * 16; const pos = tags.map(tg => { const o = total; total += (tables.get(tg).length + 3) & ~3; return o; });
  const out = new Uint8Array(total), v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000); v.setUint16(4, nt); v.setUint16(6, (1 << sel) * 16); v.setUint16(8, sel); v.setUint16(10, nt * 16 - (1 << sel) * 16);
  tags.forEach((tg, k) => {
    const d = tables.get(tg), o = 12 + k * 16;
    for (let c = 0; c < 4; c++) out[o + c] = tg.charCodeAt(c);
    out.set(d, pos[k]);
    let sum = 0; for (let q = 0; q < d.length; q += 4) sum = (sum + ((d[q] << 24) | ((d[q + 1] || 0) << 16) | ((d[q + 2] || 0) << 8) | (d[q + 3] || 0))) >>> 0;
    v.setUint32(o + 4, sum); v.setUint32(o + 8, pos[k]); v.setUint32(o + 12, d.length);
  });
  return out;
}

/* ---------- text recognition: editing scanned pages ---------- */
// A scanned or photographed page is a picture of text. With Edit text on, clicking such a page offers to recognise
// its text (tesseract.js, offline, from vendor/tesseract): the page is rendered at about 300 dpi, each recognised line
// becomes an outlined line that opens in the same editor as the document's own text, with its size taken from the
// height of its letters, its colour from their darkest pixels and its background from the light pixels around them.
// Saving paints the old line over in that background colour, which is all that can be done to a picture, and draws
// the new words on top in the closest standard font. These edits are { type: 'textedit', source: 'ocr' }, with no
// content-stream runs. Results are kept per page of the open document.
const OCR_LANGS = [['eng', 'English', 'en'], ['fra', 'French', 'fr'], ['deu', 'German', 'de'], ['spa', 'Spanish', 'es'], ['ita', 'Italian', 'it'], ['chi_sim', 'Chinese (Simplified)', 'zh'], ['rus', 'Russian', 'ru']];
const ocrStore = new WeakMap();   // pdf.js document -> Map(page index -> { job: Promise, res: result or null })
let ocrTool = null;   // { key: languages, worker: Promise, idle: timer }
let ocrShow = null;   // the status text for the recognition in progress
const ocrOk = () => !!localModels.ocr && typeof Worker === 'function' && typeof WebAssembly === 'object';
// The languages to recognise: the ones chosen in Preferences, or English plus the system's language when it is one of them.
function ocrLangs() {
  const have = localModels.ocr?.langs || [], saved = lsGet('inkwell.ocrLangs');
  const list = Array.isArray(saved) ? saved.filter(l => have.includes(l)) : [];
  if (list.length) return list;
  const [lang, ...rest] = String(navigator.language || '').toLowerCase().split('-');
  const sys = OCR_LANGS.find(l => l[2] === lang && !(lang === 'zh' && rest.some(x => ['tw', 'hk', 'mo', 'hant'].includes(x))));
  return ['eng', ...(sys && sys[0] !== 'eng' ? [sys[0]] : [])].filter(l => have.includes(l));
}
function ocrEntry(p) { const pdf = S.docs[p.doc]?.pdf; return (pdf && ocrStore.get(pdf)?.get(p.index)) || null; }
const ocrResult = p => (p.doc === null ? null : ocrEntry(p)?.res || null);
function ocrLineAt(res, [px, py]) {
  const hits = res.lines.filter(l => px >= l.box[0] - 1 && px <= l.box[2] + 1 && py >= l.box[1] - 1 && py <= l.box[3] + 1);
  return hits.sort((a, b) => (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) - (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]))[0] || null;
}
// A page that is a picture of text: next to no text of its own, or only the invisible text a scanner lays over the
// picture. Real, visible text under the pointer is always edited as such.
function looksScanned(src, line) {
  if (line && line.chosen.some(r => r.Tr !== 3 && r.Tr !== 7)) return false;
  const chars = src.items.reduce((n, it) => n + it.str.trim().length, 0);
  return chars < 20 || (src.runs.length > 0 && src.runs.every(r => r.Tr === 3 || r.Tr === 7));
}
// ...and draws a picture: a title page with a few words of real text and no image is not offered recognition.
const IMAGE_OPS = new Set([pdfjsLib.OPS.paintImageXObject, pdfjsLib.OPS.paintInlineImageXObject, pdfjsLib.OPS.paintImageXObjectRepeat, pdfjsLib.OPS.paintImageMaskXObject].filter(x => x !== undefined));
async function drawsImage(p) {
  try { return (await (await getProxy(p)).getOperatorList()).fnArray.some(f => IMAGE_OPS.has(f)); } catch { return false; }
}
// One tesseract.js worker for the chosen languages, kept for a while after use. `active` counts the recognitions using
// it: one with other languages replaces it, but the old one is only ended once nothing uses it any more.
function ocrEngine(langs) {
  const key = langs.join('+');
  if (ocrTool && ocrTool.key !== key) { const old = ocrTool; ocrTool = null; old.retired = true; ocrIdle(old); }
  if (!ocrTool) {
    const base = new URL('tesseract/', LOCAL_MODELS_URL).href;
    const worker = import(base + 'tesseract.esm.min.js').then(m => m.default.createWorker(langs, 1 /* LSTM only */, {
      workerPath: base + 'worker.min.js', corePath: base + 'core/', langPath: base + 'lang',
      workerBlobURL: false, cacheMethod: 'none', gzip: true,   // a plain worker from app:// (the CSP allows no blob: workers); the data is on disk already
      logger: m => {
        if (!ocrShow || !busyCount) return;
        $('#status').textContent = m.status === 'recognizing text' ? `${ocrShow} ${Math.round((m.progress || 0) * 100)}%` : `${ocrShow} (preparing)`;
      },
    }));
    const tool = ocrTool = { key, worker, active: 0, idle: null, retired: false };
    worker.catch(() => { if (ocrTool === tool) ocrTool = null; });
  }
  clearTimeout(ocrTool.idle);
  return ocrTool;
}
function ocrIdle(t) {   // the recogniser holds its language data in memory; let it go when it has not been used for a while
  clearTimeout(t.idle);
  if (t.active > 0) return;
  const end = () => { if (ocrTool === t) ocrTool = null; t.worker.then(w => w.terminate()).catch(() => {}); };
  if (t.retired) end(); else t.idle = setTimeout(end, 120000);
}
// The page as the scanner saw it, upright as it is shown (without the view's own rotation), at about 300 dpi.
async function renderForOcr(p) {
  const page = await getProxy(p), rot = totalRot(p), vp1 = page.getViewport({ scale: 1, rotation: rot });
  const scale = Math.min(300 / 72, Math.sqrt(36e6 / Math.max(1, vp1.width * vp1.height)));
  const vp = page.getViewport({ scale, rotation: rot });
  const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height));
  const g = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: g, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.DISABLE }).promise;
  return { canvas, g, scale, rot };
}
const hexOf = c => '#' + c.map(n => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0')).join('');
// A line's ink and paper colours: the pixels of the box around it split at the Otsu threshold of their brightness. The
// ink is the darker half of the dark pixels (their edges blend into the paper); the paper is the median light pixel.
function lineColors(g, x0, y0, x1, y1) {
  const w = Math.max(1, x1 - x0), hh = Math.max(1, y1 - y0), d = g.getImageData(x0, y0, w, hh).data, n = w * hh;
  const lum = new Uint8Array(n), hist = new Array(256).fill(0);
  for (let i = 0; i < n; i++) { const v = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]); lum[i] = v; hist[v]++; }
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let wB = 0, sumB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sumB += t * hist[t]; const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  const dark = [], light = [];
  for (let i = 0; i < n; i++) (lum[i] <= thr ? dark : light).push(i);
  if (dark.length < 12 || light.length < 12) return null;
  dark.sort((a, b) => lum[a] - lum[b]);
  const ink = [0, 0, 0], core = dark.slice(0, Math.max(1, dark.length >> 1));
  for (const i of core) for (let c = 0; c < 3; c++) ink[c] += d[i * 4 + c] / core.length;
  const paper = [0, 1, 2].map(c => { const vals = light.map(i => d[i * 4 + c]).sort((a, b) => a - b); return vals[vals.length >> 1]; });
  return { color: hexOf(ink), bg: hexOf(paper) };
}
async function recognisePage(p) {
  const { canvas, g, scale, rot } = await renderForOcr(p);
  const image = await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('The page could not be prepared.'))), 'image/png'));
  const tool = ocrEngine(ocrLangs());
  let data, timer;
  tool.active++;
  try {
    const job = tool.worker.then(w => w.recognize(image, {}, { blocks: true, text: false }));
    const late = new Promise((_, rej) => { timer = setTimeout(() => { tool.retired = true; rej(new Error('It took too long.')); }, 300000); });
    ({ data } = await Promise.race([job, late]));
  } finally { clearTimeout(timer); tool.active--; ocrIdle(tool); }
  const vp = makeVP(p.view, rot, scale, p.userUnit), unit = scale * (p.userUnit || 1), lines = [];
  for (const block of data.blocks || []) for (const para of block.paragraphs || []) for (const ln of para.lines || []) {
    const text = String(ln.text || '').replace(/\s+/g, ' ').trim(), b = ln.bbox;
    if (!text || !b || ln.confidence < 45 || b.y1 - b.y0 < 6 || b.x1 - b.x0 < 4) continue;
    const hh = b.y1 - b.y0, bl = ln.baseline;
    const base = bl && isFinite(bl.y0) && isFinite(bl.y1) && bl.x1 !== bl.x0 ? bl.y0 + (bl.y1 - bl.y0) * (b.x0 - bl.x0) / (bl.x1 - bl.x0) : b.y1 - hh * 0.2;
    const sizePx = clamp((base - b.y0) / 0.72, hh * 0.7, hh * 1.5);   // capitals and ascenders reach about 0.72 em above the baseline
    const m = Math.round(Math.max(3, hh * 0.25));
    const cols = lineColors(g, Math.max(0, b.x0 - m), Math.max(0, b.y0 - m), Math.min(canvas.width, b.x1 + m), Math.min(canvas.height, b.y1 + m));
    if (!cols) continue;
    const pad = Math.max(2, hh * 0.08);
    const box = viewRectToBox(b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad, vp);
    const size = r2(sizePx / unit), [x, y] = vp.toPdf(b.x0, base - (BASELINE.helv * sizePx));
    lines.push({ text, conf: ln.confidence, box: [box.x0, box.y0, box.x1, box.y1], x: r2(x), y: r2(y), rot, size, ...cols });
  }
  return { lines };
}
// Runs recognition on a page once; later calls get the same result.
function recognise(p) {
  const pdf = S.docs[p.doc]?.pdf; if (!pdf) return Promise.resolve(null);
  let m = ocrStore.get(pdf); if (!m) ocrStore.set(pdf, m = new Map());
  let entry = m.get(p.index);
  if (!entry) {
    const label = `Recognising the text on page ${indexOfKey(p.key) + 1}\u2026`;
    entry = { job: null, res: null };
    m.set(p.index, entry);
    entry.job = (async () => {
      ocrShow = label; setBusy(true, label);
      try { entry.res = await recognisePage(p); return entry.res; }
      finally { setBusy(false); if (ocrShow === label) ocrShow = null; }
    })();
    entry.job.catch(err => {
      if (m.get(p.index) === entry) m.delete(p.index);
      console.error('text recognition', err);
      toast(`Couldn't recognise the text. ${err?.message || ''}`, 'error');
    });
  }
  return entry.job.catch(() => null);
}
async function offerRecognition(p, at) {
  if (!ocrOk()) {
    toast(LOCAL_MODELS_URL ? 'This page is a picture of text. This copy of Inkwell has no text recognition to make it editable.' : 'This page is a picture of text. Text recognition, which makes it editable, is part of the Inkwell desktop app.', 'error');
    return;
  }
  const e = ocrEntry(p);
  if (e?.res) { toast('Click on one of the outlined lines to change it.'); return; }
  if (e?.job) { toast('The text on this page is being recognised.'); return; }
  const names = ocrLangs().map(l => OCR_LANGS.find(x => x[0] === l)?.[1] || l).join(', ');
  const ok = await confirmDialog({ title: 'Recognise the text on this page?', body: `This page is a picture of text, so its words cannot be changed directly. Inkwell can recognise them (${names}; other languages in Preferences) and make each line editable. This runs on this computer and takes a few seconds.`, ok: 'Recognise' });
  if (!ok) return;
  const res = await recognise(p);
  if (!res || !pageByKey(p.key)) return;
  teLinesRev++; drawTeLines();
  if (!res.lines.length) { toast('No text was found on this page.'); return; }
  const l = ocrLineAt(res, at);
  if (l && S.tool === 'edittext' && !S.editing) openOcrLine(pageByKey(p.key), l);
  else toast(`${res.lines.length} line${res.lines.length === 1 ? '' : 's'} recognised. Click one to change it.`);
}
function openOcrLine(p, l) {
  const before = snapshot();
  const a = { id: nid(), type: 'textedit', source: 'ocr', x: l.x, y: l.y, rot: l.rot, text: l.text, orig: l.text,
    size: l.size, color: l.color, font: 'helv', bold: false, italic: false, box: l.box.slice(), bg: l.bg };
  $$('.te-hover').forEach(x => x.remove());
  p.annots = [...p.annots, a];
  renderOverlays(p);
  editText(p.key, a.id, { isNew: true, before });
}
// Saving an edited line: its new words in the closest standard font, at the size and with the line breaks teLayout
// gives them, as they were shown. A recognised line of a scanned page is drawn upright in the orientation the page was
// recognised in (its old words were painted over in removeEditedText).
async function drawEditedText(doc, pg, p, a, cache) {
  if (!a.text) return;   // the line was emptied: its text is gone
  if (!stdFontsNow) await stdFonts();
  const L = teLayout(a, p);
  if (!L.std) {   // letters the standard fonts do not have (Cyrillic, Chinese): drawn as an image, laid out the same way
    const r = rasterText({ ...a, text: L.lines.join('\n'), size: L.size });
    await drawImageAnnot(doc, pg, p, { ...a, x: L.top[0], y: L.top[1], src: r.src, w: r.w, h: r.h }, cache); return;
  }
  const name = stdName({ family: a.font, bold: a.bold, italic: a.italic });
  if (!cache.fonts[name]) cache.fonts[name] = await doc.embedFont(name);
  const font = cache.fonts[name];
  L.lines.forEach((line, i) => { if (line) { const [x, y] = L.baseline(i); pg.drawText(line, { x, y, size: L.size, font, color: toRgb(a.color), rotate: degrees(a.rot || 0) }); } });
}
// Preferences rows: the languages to recognise.
function ocrPrefRows() {
  if (!localModels.ocr) return { nodes: [], save() {} };
  const cur = new Set(ocrLangs());
  const boxes = OCR_LANGS.filter(l => localModels.ocr.langs.includes(l[0])).map(([code, name]) => {
    const c = h('input', { type: 'checkbox', value: code }); c.checked = cur.has(code);
    return h('label', { class: 'check' }, c, name);
  });
  return {
    nodes: [h('div', { class: 'label', text: 'Text recognition' }), h('span', { text: 'Text recognition languages' }), h('div', { class: 'checks', role: 'group', 'aria-label': 'Text recognition languages' }, ...boxes)],
    save: () => { const v = boxes.map(b => b.querySelector('input')).filter(c => c.checked).map(c => c.value); lsSet('inkwell.ocrLangs', v.length ? v : ['eng']); },
  };
}

// While Edit text is on, every line that can be changed has a faint outline: the document's own lines, and the
// recognised lines of a scanned page. A page's outlines sit in its top layer, placed in percentages of the page so
// zooming carries them along; they are redrawn when the page is rendered again, recognised, or scrolled into view.
const teLineStore = new WeakMap();   // pdf.js document -> Map(page index -> Promise of line boxes in page space)
let teLinesRev = 0;   // bumps whenever a page is recognised
function editableLinesOf(src) {
  const boxes = [], found = [];
  for (const it of src.items) {
    if (!it.str.trim()) continue;
    const [, , , d, x, y] = it.transform, hh = it.height || d, mid = x + it.width / 2;
    if (found.some(l => Math.abs(y - l.base) < l.hh * 0.35 && mid > l.x0 && mid < l.x1)) continue;
    const line = lineAt(src, [x + Math.min(1, it.width / 2), y + hh * 0.3]);
    if (!line) continue;
    found.push(line);
    if (!line.chosen.length || line.mixed || line.chosen.some(r => !r.ok || r.Tr === 3 || r.Tr === 7)) continue;
    boxes.push([line.x0 - 1, line.base - line.hh * 0.3, line.x1 + 1, line.base + line.hh * 0.95]);
  }
  return boxes;
}
function editableBoxes(p) {
  const pdf = S.docs[p.doc]?.pdf; if (!pdf) return Promise.resolve([]);
  let m = teLineStore.get(pdf); if (!m) teLineStore.set(pdf, m = new Map());
  if (!m.has(p.index)) m.set(p.index, lineSources(p).then(editableLinesOf).catch(() => []));
  return m.get(p.index).then(own => [...own, ...(ocrResult(p)?.lines.map(l => l.box) || [])]);
}
function drawTeLines() {
  const on = S.tool === 'edittext';
  for (const [key, v] of views) {
    const old = v.pop.querySelector('.te-lines'), p = pageByKey(key);
    if (!on || !p || p.doc === null) { old?.remove(); continue; }
    if (!v.visible) continue;
    const stamp = `${dispRot(p)}:${teLinesRev}`;
    if (old?.dataset.stamp === stamp) continue;
    editableBoxes(p).then(boxes => {
      const v2 = views.get(key), p2 = pageByKey(key);
      if (S.tool !== 'edittext' || !v2 || !p2 || v2.pop.querySelector('.te-lines')?.dataset.stamp === stamp) return;
      const vp = pageVP(p2), pct = (n, of) => (n / of * 100).toFixed(3) + '%';
      const layer = h('div', { class: 'te-lines', 'aria-hidden': 'true', 'data-stamp': stamp });
      for (const b of boxes) {
        const [l, t, r, bt] = boxView({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }, vp);
        layer.append(h('div', { class: 'te-line', style: { left: pct(l, vp.width), top: pct(t, vp.height), width: pct(r - l, vp.width), height: pct(bt - t, vp.height) } }));
      }
      v2.pop.querySelector('.te-lines')?.remove();
      v2.pop.prepend(layer);
    }, () => {});
  }
}
const teLinesSoon = debounce(drawTeLines, 120);
const teLinesWatch = new MutationObserver(recs => { if (recs.some(r => r.target === pagesEl || r.target.classList?.contains('cv'))) teLinesSoon(); });
new MutationObserver(() => {   // the tool is switched on or off (setTool sets the viewer's data-tool)
  if (viewer.dataset.tool === 'edittext') { teLinesWatch.observe(pagesEl, { childList: true, subtree: true }); teLinesSoon(); }
  else { teLinesWatch.disconnect(); drawTeLines(); }
}).observe(viewer, { attributes: true, attributeFilter: ['data-tool'] });
viewer.addEventListener('scroll', () => { if (S.tool === 'edittext') teLinesSoon(); }, { passive: true });

/* ---------- text boxes and callouts (FreeText comments) ---------- */
// A text box is anchored at its top-left corner as seen when it was made (x, y in page space), with a width and
// height in points, like typed text. A callout adds the point its arrow names.
function textboxPoly(a, vp) {
  const [x, y] = vp.toView(a.x, a.y), dg = rotDelta(vp, a), s = vp.scale;
  return [[0, 0], [a.w, 0], [a.w, a.h], [0, a.h]].map(([cx, cy]) => { const [rx, ry] = rotVec(cx * s, cy * s, dg); return [x + rx, y + ry]; });
}
// A callout's leader in page space, from the point it names to the nearest edge of its box: [x1 y1 x2 y2].
function calloutLine(a, p) {
  const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = vpR.toView(a.x, a.y), tip = vpR.toView(a.callout.x, a.callout.y);
  const end = nearestOnPoly(tip, [[0, 0], [a.w, 0], [a.w, a.h], [0, a.h]].map(([x, y]) => [ax + x, ay + y])) || tip;
  return [a.callout.x, a.callout.y, ...vpR.toPdf(end[0], end[1])].map(r2);
}
function nearestOnPoly(pt, poly) {
  let best = null, bd = Infinity, inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi, dy = yj - yi, L = dx * dx + dy * dy || 1, t = clamp(((pt[0] - xi) * dx + (pt[1] - yi) * dy) / L, 0, 1);
    const q = [xi + t * dx, yi + t * dy], d = Math.hypot(q[0] - pt[0], q[1] - pt[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return inside ? null : best;
}
function wrapText(text, width, maxW) {
  const out = [];
  for (const para of text.replace(/\t/g, '    ').split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const t = line + word;
      if (line.trim() && word.trim() && width(t.trimEnd()) > maxW) { out.push(line.trimEnd()); line = word.trimStart(); }
      else line = t;
      // a single word wider than the box breaks anywhere; spaces after it do not count, as they hang at the break
      while (width(line.trimEnd()) > maxW && line.length > 1) {
        let k = line.length - 1; while (k > 1 && width(line.slice(0, k)) > maxW) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
function rasterWrapped(a, maxW) {
  const k = 4, c = document.createElement('canvas'); let g = c.getContext('2d');
  const font = `${a.size * k}px ${FONT_CSS[a.font] || FONT_CSS.helv}`; g.font = font;
  const lines = wrapText(a.text || '', t => g.measureText(t).width / k, maxW);
  c.width = Math.max(1, Math.ceil(maxW * k)); c.height = Math.max(1, Math.ceil(lines.length * a.size * 1.2 * k));
  g = c.getContext('2d'); g.font = font; g.fillStyle = a.color;
  lines.forEach((l, i) => g.fillText(l, 0, (BASELINE[a.font] || BASELINE.helv) * a.size * k + i * a.size * 1.2 * k));
  return { src: c.toDataURL('image/png'), w: c.width / k, h: c.height / k };
}
function createTextbox(key, start, end, callout) {
  const p = pageByKey(key); if (!p) return;
  const vp = pageVP(p), sc = vp.scale, st = S.style.textbox, before = snapshot();
  let box;
  if (callout) {
    const far = Math.hypot(end[0] - start[0], end[1] - start[1]) > 24;
    const o = far ? end : [start[0] + 40 * sc, start[1] - 60 * sc];
    box = [o[0], o[1], 160, 34];
  } else {
    const w = Math.abs(end[0] - start[0]) / sc, hh = Math.abs(end[1] - start[1]) / sc;
    box = w > 12 && hh > 8 ? [Math.min(start[0], end[0]), Math.min(start[1], end[1]), w, hh] : [start[0], start[1], 180, 34];
  }
  const [ax, ay] = vp.toPdf(box[0], box[1]);
  const a = { id: nid(), type: 'textbox', x: r2(ax), y: r2(ay), w: r2(box[2]), h: r2(box[3]), rot: vp.rotation, text: '', size: st.size, color: st.color, font: st.font, fill: null,
    callout: callout ? { x: r2(vp.toPdf(...start)[0]), y: r2(vp.toPdf(...start)[1]) } : null, ...commentMeta() };
  p.annots = [...p.annots, a];
  renderOverlays(p);
  editText(key, a.id, { isNew: true, before });
}

/* ---------- form marks: check, cross, dot, circle, line (form filling) ---------- */
const MARKS = new Set(['check', 'cross', 'dot', 'circle', 'fsline', 'star', 'square']);
// The mark's outline inside the box from tl to br, in a y-down space (view pixels, or page space with y negated).
function markPath(kind, [l, t], [r, b], sw) {
  const w = r - l, hh = b - t, i = sw / 2 + Math.min(w, hh) * 0.06;
  switch (kind) {
    case 'check': return { d: pathOf([[l + i, t + hh * 0.55], [l + w * 0.4, b - i], [r - i, t + i]]) };
    case 'cross': return { d: pathOf([[l + i, t + i], [r - i, b - i]]) + ' ' + pathOf([[r - i, t + i], [l + i, b - i]]) };
    case 'dot': { const cx = l + w / 2, cy = t + hh / 2, rr = Math.min(w, hh) * 0.28; return { d: `M${cx - rr} ${cy} A${rr} ${rr} 0 1 0 ${cx + rr} ${cy} A${rr} ${rr} 0 1 0 ${cx - rr} ${cy} Z`, fill: true }; }
    case 'circle': { const cx = l + w / 2, cy = t + hh / 2, rx = w / 2 - i, ry = hh / 2 - i; return { d: `M${cx - rx} ${cy} A${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z` }; }
    case 'star': {
      const cx = l + w / 2, cy = t + hh / 2, R = Math.min(w, hh) / 2 - sw / 2, pts = [];
      for (let k = 0; k < 10; k++) { const ang = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? R * 0.45 : R; pts.push([cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)]); }
      return { d: pathOf(pts, true), fill: true };
    }
    case 'square': { const s = Math.min(w, hh) * 0.62, cx = l + w / 2, cy = t + hh / 2; return { d: pathOf([[cx - s / 2, cy - s / 2], [cx + s / 2, cy - s / 2], [cx + s / 2, cy + s / 2], [cx - s / 2, cy + s / 2]], true), fill: true }; }
    default: return { d: pathOf([[l + i, t + hh / 2], [r - i, t + hh / 2]]) };   // line
  }
}
function placeMark(key, [x, y]) {
  const p = pageByKey(key); if (!p) return;
  const vp = pageVP(p), sc = vp.scale, kind = S.markKind;
  const k = (S.markSize || 14) / 14, [w, hh] = (kind === 'fsline' ? [48, 10] : kind === 'circle' ? [24, 24] : [14, 14]).map(n => n * k);
  const a = makeBox(kind, viewRectToBox(x - w * sc / 2, y - hh * sc / 2, x + w * sc / 2, y + hh * sc / 2, vp));
  commitAnnots(key, pg => { pg.annots = [...pg.annots, a]; });
}

/* ---------- colours: every hue in six shades, the recent ones, and any colour by its code ---------- */
// The shades are made in OKLCH, so each step looks as much lighter or darker as the next, in every hue; a shade a
// screen cannot show loses colourfulness until it can.
function oklchHex(L, C, H) {
  const hr = H * Math.PI / 180;
  const lin = c => {
    const a = c * Math.cos(hr), b = c * Math.sin(hr);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  };
  let c = C, v = lin(c);
  for (let i = 0; i < 40 && v.some(x => x < -1e-4 || x > 1.0001); i++) { c *= 0.92; v = lin(c); }
  const enc = x => { x = clamp(x, 0, 1); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; };
  return '#' + v.map(x => Math.round(enc(x) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}
const HUES = [['Red', 27], ['Orange', 55], ['Yellow', 95], ['Green', 145], ['Teal', 190], ['Sky', 230], ['Blue', 264], ['Violet', 295], ['Pink', 350]];
const SHADES = [['palest', 0.95, 0.05], ['pale', 0.87, 0.1], ['light', 0.76, 0.15], ['bright', 0.64, 0.17], ['dark', 0.5, 0.15], ['deepest', 0.36, 0.11]];
let colorRows = null;   // [shade][hue] -> [hex, name]; the last column is grey
function colorGrid() {
  colorRows ||= SHADES.map(([shade, L, C]) => [...HUES.map(([name, H]) => [oklchHex(L, C, H), `${name}, ${shade}`]), [oklchHex(L, 0.008, 260), `Grey, ${shade}`]]);
  return colorRows;
}
const recentColors = () => { const v = lsGet('inkwell.recentColors'); return Array.isArray(v) ? v.filter(x => typeof x === 'string' && HEX.test(x)).slice(0, 10) : []; };
let closeColorPicker = null;
function openColorPicker(anchor, current, onPick) {
  closeColorPicker?.();
  const cur = String(current || '').toUpperCase();
  const close = () => { panel.remove(); document.removeEventListener('pointerdown', outside, true); anchor.setAttribute('aria-expanded', 'false'); if (closeColorPicker === close) closeColorPicker = null; };
  const outside = e => { if (!panel.contains(e.target) && !anchor.contains(e.target)) close(); };
  const pick = hex => {
    hex = hex.toUpperCase(); close();
    lsSet('inkwell.recentColors', [hex, ...recentColors().filter(x => x.toUpperCase() !== hex)].slice(0, 10));
    onPick(hex); anchor.focus({ preventScroll: true });
  };
  const sw = ([hex, name]) => h('button', { class: 'sw', type: 'button', role: 'radio', 'aria-checked': String(hex.toUpperCase() === cur), 'aria-label': name, title: name, style: { background: hex }, onclick: () => pick(hex) });
  const code = h('input', { class: 'cpick-code', type: 'text', value: HEX.test(cur) ? cur : '', maxlength: 7, spellcheck: 'false', placeholder: '#2340B0', 'aria-label': 'Color code, such as #2340B0' });
  const wheel = h('input', { type: 'color', value: HEX.test(cur) ? cur.toLowerCase() : '#2340b0', 'aria-label': 'Choose any color', title: 'Choose any color' });
  const useCode = () => {
    const v = code.value.trim(), hex = /^#?[0-9a-f]{6}$/i.test(v) ? (v[0] === '#' ? v : '#' + v) : null;
    if (hex) pick(hex); else { toast('Type a color code of six digits and letters, such as #2340B0.', 'error'); code.focus(); }
  };
  code.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); useCode(); } });
  wheel.addEventListener('change', () => pick(wheel.value));
  const rec = recentColors();
  const panel = h('div', { class: 'cpick', role: 'dialog', 'aria-label': 'Colors' },
    h('div', { class: 'cpick-grid', role: 'radiogroup', 'aria-label': 'Colors in six shades' }, ...colorGrid().flat().map(sw)),
    rec.length ? h('div', { class: 'cpick-sec' }, h('span', { class: 'cpick-lbl', text: 'Recent' }), h('div', { class: 'cpick-row' }, ...rec.map(x => sw([x, 'Recent color ' + x.toUpperCase()])))) : null,
    h('div', { class: 'cpick-sec' }, h('span', { class: 'cpick-lbl', text: 'Any color' }),
      h('div', { class: 'cpick-row' }, wheel, code, h('button', { class: 'btn outline sm', type: 'button', text: 'Use', onclick: useCode }))));
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus({ preventScroll: true }); return; }
    const grid = $$('.cpick-grid .sw', panel), i = grid.indexOf(document.activeElement);
    if (i < 0 || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10 }[e.key];
    grid[clamp(i + n, 0, grid.length - 1)].focus();
  });
  document.body.append(panel);
  const r = anchor.getBoundingClientRect(), pw = panel.offsetWidth, ph = panel.offsetHeight;
  Object.assign(panel.style, { left: clamp(r.left, 8, innerWidth - pw - 8) + 'px', top: (r.bottom + 8 + ph > innerHeight - 8 ? Math.max(8, r.top - ph - 8) : r.bottom + 8) + 'px' });
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', outside, true);
  closeColorPicker = close;
  (panel.querySelector('.cpick-grid .sw[aria-checked="true"]') || panel.querySelector('.cpick-grid .sw')).focus();
}
$('#swMore').addEventListener('click', e => { if (optContext()) openColorPicker(e.currentTarget, $('#swatches').dataset.current, hex => applyStyle('color', hex)); });

/* ---------- the hand tool: drag to scroll (or hold Space with any tool) ---------- */
function beginPan(e) {
  e.preventDefault?.();
  const sx = e.clientX, sy = e.clientY, l0 = viewer.scrollLeft, t0 = viewer.scrollTop;
  viewer.classList.add('panning');
  const move = ev => { viewer.scrollLeft = l0 - (ev.clientX - sx); viewer.scrollTop = t0 - (ev.clientY - sy); };
  const up = () => { viewer.classList.remove('panning'); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
let spaceHand = null;   // the tool to return to when Space is released
document.addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat || spaceHand || modalStack.length || S.editing || S.notePop || !S.pages.length) return;
  if (e.target.closest?.('input, textarea, select, button, [contenteditable="true"], [contenteditable="plaintext-only"]')) return;
  e.preventDefault(); spaceHand = S.tool; if (S.tool !== 'hand') setTool('hand');
});
document.addEventListener('keyup', e => { if (e.code === 'Space' && spaceHand) { const t = spaceHand; spaceHand = null; if (S.tool === 'hand' && t !== 'hand') setTool(t); } });

/* ---------- stamps ---------- */
const STAMPS = [
  ['Approved', 'APPROVED', '#1D7A46'], ['NotApproved', 'NOT APPROVED', '#B3261E'], ['Draft', 'DRAFT', '#1F3A93'], ['Final', 'FINAL', '#1D7A46'],
  ['Confidential', 'CONFIDENTIAL', '#B3261E'], ['ForComment', 'FOR COMMENT', '#1F3A93'], ['Completed', 'COMPLETED', '#1D7A46'], ['Reviewed', 'REVIEWED', '#1F3A93'],
  ['Received', 'RECEIVED', '#1F3A93'], ['Expired', 'EXPIRED', '#B3261E'], ['Void', 'VOID', '#B3261E'], ['Revised', 'REVISED', '#C25E00'],
];
// Draws a stamp as a PNG: a rounded frame with the word, and with `who` a second line naming the person and time.
function stampImage(label, color, who, style = 'outline') {
  const k = 3, size = 26, sub = 10.5, padX = 14, padY = 8;
  const c = document.createElement('canvas'); let g = c.getContext('2d');
  const main = `700 ${size}px ${FONT_CSS.helv}`, small = `500 ${sub}px ${FONT_CSS.helv}`;   // logical sizes: the canvas is scaled by k below
  g.font = main; const mw = g.measureText(label).width; g.font = small; const sw2 = who ? g.measureText(who).width : 0;
  const w = Math.max(mw, sw2) + padX * 2, hh = size + padY * 2 + (who ? sub * 1.5 : 0);
  c.width = Math.ceil(w * k); c.height = Math.ceil(hh * k); g = c.getContext('2d'); g.scale(k, k);
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 2.5; g.globalAlpha = 0.9;
  const r = 7; g.beginPath(); g.roundRect(1.5, 1.5, w - 3, hh - 3, r);
  if (style === 'solid') { g.fill(); g.fillStyle = '#FFFFFF'; g.globalAlpha = 1; } else g.stroke();
  if (style === 'double') { g.lineWidth = 1.2; g.beginPath(); g.roundRect(5.5, 5.5, w - 11, hh - 11, r - 3); g.stroke(); }
  g.font = main; g.textBaseline = 'alphabetic'; g.textAlign = 'center'; g.fillText(label, w / 2, padY + size * 0.86);
  if (who) { g.font = small; g.fillText(who, w / 2, padY + size + sub * 1.15); }
  return { src: c.toDataURL('image/png'), w, h: hh };
}
const STAMP_STYLES = [['outline', 'Outline'], ['solid', 'Solid'], ['double', 'Double line']];
const STAMP_COLORS = [['#B3261E', 'Red'], ['#1D7A46', 'Green'], ['#1F3A93', 'Blue'], ['#C25E00', 'Orange'], ['#6B2FA3', 'Purple'], ['#1B1F2A', 'Black']];
// The stamps you made, kept on this device: [{ text, color, style }].
function myStamps() {
  const v = lsGet('inkwell.stamps');
  return Array.isArray(v) ? v.filter(s => s && typeof s.text === 'string' && s.text.trim() && s.text.length <= 40 && HEX.test(s.color) && STAMP_STYLES.some(([k]) => k === s.style)).slice(0, 24) : [];
}
async function openStamps() {
  if (!S.pages.length) return;
  endTransientEdits();
  const dyn = h('input', { type: 'checkbox' });
  const when = () => new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const who = () => dyn.checked ? `${authorName()}, ${when()}` : '';
  const stampBtn = (label, im, onclick, cls) => h('button', { class: cls || null, type: 'button', role: 'listitem', 'aria-label': label.toLowerCase() + ' stamp', title: label, onclick }, h('img', { src: im.src, alt: '' }));
  const grid = h('div', { class: 'stamp-grid', role: 'list' }), mine = h('div', { class: 'mystamp-grid', role: 'list' });
  const mineHead = h('h3', { class: 'stamp-sub', text: 'Your stamps' });
  const draw = () => {
    grid.replaceChildren(...STAMPS.map(([name, label, color]) => { const im = stampImage(label, color, who()); return stampBtn(label, im, () => pick(name, im)); }));
    const list = myStamps(); mineHead.hidden = mine.hidden = !list.length;
    mine.replaceChildren(...list.map((s, i) => {
      const im = stampImage(s.text, s.color, who(), s.style);
      return h('div', { class: 'mystamp' }, stampBtn(s.text, im, () => pick('Custom', im), 'use'),
        h('button', { class: 'btn icon sm rm', type: 'button', 'aria-label': `Delete the ${s.text} stamp`, title: 'Delete this stamp', onclick: () => { lsSet('inkwell.stamps', list.filter((_, j) => j !== i)); draw(); } }, icon('close')));
    }));
    refresh();
  };
  let done = null;
  const pick = (name, im) => { done?.('x'); startPlacement({ kind: 'image', src: im.src, ar: im.w / im.h, wPt: Math.min(220, im.w), label: 'stamp', stampName: name }); };
  // making a stamp: its words, colour and style, with a preview; it can be kept for next time or used once
  const mk = { color: '#1F3A93', style: 'outline' };
  const text = h('input', { class: 'field-input', type: 'text', maxlength: 40, placeholder: 'Stamp text, such as PAID', 'aria-label': 'Stamp text' });
  const caps = h('input', { type: 'checkbox', checked: true });
  const words = () => { const t = text.value.trim(); return caps.checked ? t.toUpperCase() : t; };
  const preview = h('img', { alt: 'Preview of the stamp' });
  const colors = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Stamp color' },
    ...STAMP_COLORS.map(([hex, name]) => h('button', { class: 'sw', type: 'button', role: 'radio', 'data-hex': hex, 'aria-label': name, title: name, style: { background: hex }, onclick: () => { mk.color = hex; refresh(); } })),
    h('button', { class: 'sw sw-more', type: 'button', 'aria-label': 'More colors', title: 'More colors', onclick: e => openColorPicker(e.currentTarget, mk.color, hex => { mk.color = hex; refresh(); }) }));
  const styles = h('div', { class: 'seg mini', role: 'group', 'aria-label': 'Stamp style' },
    ...STAMP_STYLES.map(([k, name]) => h('button', { class: 'btn', type: 'button', 'data-style': k, text: name, onclick: () => { mk.style = k; refresh(); } })));
  function refresh() {
    preview.src = stampImage(words() || 'YOUR STAMP', mk.color, who(), mk.style).src;
    for (const b of colors.querySelectorAll('[data-hex]')) b.setAttribute('aria-checked', String(b.dataset.hex === mk.color));
    for (const b of styles.children) b.setAttribute('aria-pressed', String(b.dataset.style === mk.style));
  }
  const need = () => { const t = words(); if (!t) { toast('Type the words for the stamp first.', 'error'); text.focus(); } return t; };
  const keep = () => {
    const t = need(); if (!t) return;
    const list = [{ text: t, color: mk.color, style: mk.style }, ...myStamps().filter(s => !(s.text === t && s.color === mk.color && s.style === mk.style))].slice(0, 24);
    if (!lsSet('inkwell.stamps', list)) toast('This device would not keep the stamp. You can still use it once.', 'error');
    text.value = ''; draw();
  };
  const useOnce = () => { const t = need(); if (t) pick('Custom', stampImage(t, mk.color, who(), mk.style)); };
  text.addEventListener('input', refresh); caps.addEventListener('change', refresh);
  text.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); keep(); } });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    try { const src = await readDataUrl(f); const im = await loadImg(src); done?.('x'); startPlacement({ kind: 'image', src, ar: im.naturalWidth / im.naturalHeight, wPt: 140, label: 'stamp', stampName: 'Custom' }); }
    catch (e) { toast(e.message, 'error'); }
  });
  dyn.addEventListener('change', draw); draw();
  await dialog({
    title: 'Stamps', size: '',
    body: h('div', { class: 'stack' }, mineHead, mine, h('h3', { class: 'stamp-sub', text: 'Standard stamps' }), grid,
      h('label', { class: 'check' }, dyn, 'Add my name, the date and the time'),
      h('h3', { class: 'stamp-sub', text: 'Make a stamp' }),
      h('div', { class: 'stamp-maker' },
        h('div', { class: 'row' }, text, h('label', { class: 'check' }, caps, 'Capitals')),
        h('div', { class: 'row' }, colors, styles),
        h('div', { class: 'stamp-preview-wrap' }, preview),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary sm', type: 'button', text: 'Save to your stamps', onclick: keep }),
          h('button', { class: 'btn outline sm', type: 'button', text: 'Use once', onclick: useOnce }),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn outline sm', type: 'button', text: 'Use an image…', onclick: () => file.click() }), file))),
    buttons: [],
    onOpen: (_, d) => { done = d; },
  });
}

// Polygons, polylines and clouds: each click adds a corner; double-click, Enter, or a click on the first corner
// finishes; Esc or Backspace undo.
function addPolyPoint(key, pt, clicks, kind = S.shape) {
  const p = pageByKey(key); if (!p) return;
  const vp = pageVP(p), sp = S.poly;
  if (sp && sp.key !== key) cancelPoly();
  if (!S.poly) { S.poly = { key, kind, pts: [pt], el: null }; drawPolyPreview(pt); return; }
  const pts = S.poly.pts, first = pts[0];
  const closes = polyClosed(S.poly.kind) && pts.length >= 3 && Math.hypot(pt[0] - first[0], pt[1] - first[1]) < 9;
  if (clicks >= 2 || closes) { finishPoly(); return; }
  pts.push(pt); drawPolyPreview(pt);
}
function drawPolyPreview(hover) {
  const sp = S.poly; if (!sp) return;
  const v = views.get(sp.key), p = pageByKey(sp.key); if (!v || !p) { S.poly = null; return; }
  const vp = pageVP(p), st = S.style.rect, pts = hover ? [...sp.pts, hover] : sp.pts;
  if (!sp.el) { sp.el = sv('path', { class: 'poly-preview', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }); v.sh.append(sp.el); }
  sp.el.setAttribute('stroke', st.color); sp.el.setAttribute('stroke-width', st.width * vp.scale);
  sp.el.setAttribute('d', sp.kind === 'cloud' && pts.length > 2 ? cloudPath(pts, Math.max(6, 10 * vp.scale)) : pathOf(pts, polyClosed(sp.kind) && pts.length > 2));
}
function finishPoly() {
  const sp = S.poly; if (!sp) return;
  S.poly = null; sp.el?.remove();
  const p = pageByKey(sp.key); if (!p) return;
  const pts = sp.pts.filter((q, i, arr) => i === 0 || Math.hypot(q[0] - arr[i - 1][0], q[1] - arr[i - 1][1]) > 2);
  if (pts.length < 2 || (polyClosed(sp.kind) && pts.length < 3)) return;
  const vp = pageVP(p), st = S.style.rect, measure = sp.kind.startsWith('measure-') ? { kind: sp.kind.slice(8), ...measurePrefs() } : null;
  const a = { id: nid(), type: 'poly', pts: pts.map(q => vp.toPdf(q[0], q[1]).map(r2)), closed: polyClosed(sp.kind), cloud: sp.kind === 'cloud', color: st.color, width: st.width, ...(measure ? { measure } : {}), ...commentMeta() };
  commitAnnots(sp.key, pg => { pg.annots = [...pg.annots, a]; });
}
function cancelPoly() { if (!S.poly) return; S.poly.el?.remove(); S.poly = null; }

/* ---------- placing images, signatures and date stamps ---------- */
let ghost = null;
function startPlacement(payload) {
  endTransientEdits();
  S.pending = payload;
  setTool('place');
  toast(`Click on a page to place the ${payload.label}. Press Esc to cancel.`);
}
function imageSize(p, pd) { const vp = pageVP(p); const w = Math.min(pd.wPt, (vp.width / vp.scale) * 0.6); return [w * vp.scale, w / pd.ar * vp.scale]; }
function onOverlayHover(e, key) {
  if (S.tool === 'edittext') { teHover(key, localPt(e, key)); return; }
  if (S.poly && S.poly.key === key) { drawPolyPreview(localPt(e, key)); return; }
  if (S.tool !== 'place' || !S.pending) return;
  const p = pageByKey(key); const v = views.get(key); const [x, y] = localPt(e, key);
  const pd = S.pending;
  if (!ghost || ghost.dataset.key !== key) {
    hideGhost();
    ghost = pd.kind === 'image' ? h('img', { class: 'ghost', src: pd.src, alt: '' }) : h('div', { class: 'ghost', text: pd.text });
    ghost.dataset.key = key; v.pop.append(ghost);
  }
  if (pd.kind === 'image') { const [w, hh] = imageSize(p, pd); Object.assign(ghost.style, { left: x - w / 2 + 'px', top: y - hh / 2 + 'px', width: w + 'px', height: hh + 'px' }); }
  else { const fs = pd.size * pageVP(p).scale; Object.assign(ghost.style, { left: x + 'px', top: y - fs * 0.6 + 'px', fontSize: fs + 'px', fontFamily: FONT_CSS[pd.font], color: pd.color }); }
}
function hideGhost() { ghost?.remove(); ghost = null; }
function placePending(key, [x, y]) {
  const pd = S.pending; if (!pd) { setTool('select'); return; }
  const p = pageByKey(key); const vp = pageVP(p);
  hideGhost();
  let id;
  if (pd.kind === 'image') {
    const [w, hh] = imageSize(p, pd);
    const [ax, ay] = vp.toPdf(x - w / 2, y - hh / 2);
    const a = { id: nid(), type: 'image', x: r2(ax), y: r2(ay), w: r2(w / vp.scale), h: r2(hh / vp.scale), rot: vp.rotation, src: pd.src, sig: pd.label === 'signature' || pd.label === 'initials', ...(pd.label === 'stamp' ? { stamp: true, stampName: pd.stampName, ...commentMeta() } : {}) };
    commitAnnots(key, pg => { pg.annots = [...pg.annots, a]; });
    id = a.id;
  } else {
    id = createText(key, [x, y], pd).id;
  }
  setTool('select'); selectAnnot(key, id);
}
function placeInRect(key, rect, res) {
  const p = pageByKey(key); if (!p) return;
  const vp = pageVP(p), sc = vp.scale;
  const [x0, y0] = vp.toView(rect[0], rect[1]), [x1, y1] = vp.toView(rect[2], rect[3]);
  const l = Math.min(x0, x1), t = Math.min(y0, y1), rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0);
  const ar = res.w / res.h; let w = rw * 0.94, hh = w / ar;
  if (hh > rh * 0.94) { hh = rh * 0.94; w = hh * ar; }
  const [ax, ay] = vp.toPdf(l + (rw - w) / 2, t + (rh - hh) / 2);
  const a = { id: nid(), type: 'image', x: r2(ax), y: r2(ay), w: r2(w / sc), h: r2(hh / sc), rot: vp.rotation, src: res.src, sig: true };
  commitAnnots(key, pg => { pg.annots = [...pg.annots, a]; });
  setTool('select'); selectAnnot(key, a.id);
}
async function startImageFromFile(file) {
  if (!file.type.startsWith('image/')) { toast(`${file.name} is not an image. Use a PNG, JPEG, WebP or GIF.`, 'error'); return; }
  try {
    const img = await loadImg(await readDataUrl(file));
    const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const src = c.toDataURL(/jpe?g/i.test(file.type) ? 'image/jpeg' : 'image/png', 0.92);
    startPlacement({ kind: 'image', src, ar: c.width / c.height, wPt: Math.min(img.naturalWidth * 0.75, 320), label: 'image' });
  } catch (e) { toast(e.message || 'That image could not be read.', 'error'); }
}
function startDateStamp() {
  if (!S.pages.length) return;
  const text = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  startPlacement({ kind: 'text', text, size: 11, font: S.style.text.font, color: S.style.text.color, label: 'date' });
}

/* ---------- options bar ---------- */
function optContext() {
  // a selected item takes the style controls; with the Text tool, the box just typed stays selected for them
  // ...and so does the item another tool just placed, with that tool's own choices still shown
  const placed = S.selected?.placed && S.tool !== 'select' ? selAnnot() : null;
  const flags = placed ? { shapes: S.tool === 'shape', marks: S.tool === 'mark', textbox: S.tool === 'textbox' } : {};
  const ctx = optContextFor(placed || ((S.tool === 'select' || S.tool === 'text' || S.tool === 'textbox' || S.tool === 'edittext') && S.selected ? selAnnot() : null), !!placed);
  return ctx === undefined ? optContextTool() : ctx && { ...ctx, ...flags };
}
function optContextFor(a, placed) {
  if (a && (placed || S.tool === 'select' || a.type === 'text' || a.type === 'textbox' || a.type === 'textedit')) {
    if (a.type === 'text') return { kind: 'text', a };
    if (a.type === 'textbox') return { kind: 'textbox', a };
    if (a.type === 'textedit') return { kind: 'text', a };
    if (a.type === 'ink') return { kind: 'draw', a };
    if (a.type === 'box' && BOX_TOOLS.has(a.kind)) return { kind: a.kind, plain: true, a };
    if (a.type === 'box') return a.kind === 'whiteout' ? null : { kind: a.kind === 'highlight' ? 'highlight' : a.kind === 'rect' || a.kind === 'oval' ? 'rect' : 'mark', a };
    if (a.type === 'line' || a.type === 'poly') return { kind: 'rect', a };
    if (a.type === 'markup') return { kind: a.sub === 'highlight' ? 'highlight' : 'markup', a };
    return null;
  }
  return undefined;   // no item takes them: the tool's own
}
function optContextTool() {
  if (['redact', 'field', 'link', 'crop'].includes(S.tool)) return { kind: S.tool, plain: true };
  if (S.tool === 'shape') return { kind: 'rect', shapes: true };
  if (S.tool === 'measure') return { kind: 'rect', measures: true };
  if (S.tool === 'textbox') return { kind: 'textbox', textbox: true };
  if (S.tool === 'mark') return { kind: 'mark', marks: true };
  return ['text', 'draw', 'highlight'].includes(S.tool) ? { kind: S.tool } : null;
}
const OPT_TITLES = { text: 'Text', textbox: 'Text box', draw: 'Pen', rect: 'Shape', highlight: 'Highlighter', markup: 'Text markup', mark: 'Form mark' };
const MARK_SIZES = [10, 14, 20, 28, 40];
// A form mark's size: the height of a check mark of the same scale (a line and a circle are drawn wider).
const markSizeOf = a => r2((a.y1 - a.y0) * (a.kind === 'fsline' ? 1.4 : a.kind === 'circle' ? 14 / 24 : 1));
function resizeMark(a, size) {
  const k = size / Math.max(1, markSizeOf(a)), cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2, hw = (a.x1 - a.x0) / 2 * k, hh = (a.y1 - a.y0) / 2 * k;
  return { ...a, x0: r2(cx - hw), x1: r2(cx + hw), y0: r2(cy - hh), y1: r2(cy + hh) };
}
function updateOptions() {
  const ctx = optContext(); const opts = $('#opts');
  opts.hidden = !ctx; if (!ctx) return;
  const { kind, a } = ctx;
  // redaction, form fields, links and crop: their own buttons instead of colours and sizes
  const ot = $('#optTool'), plain = !!ctx.plain;
  for (const id of ['#swatches', '#swMore', '#optSizeWrap', '#optFontWrap', '#optShape', '#optTextbox', '#optMark', '#optMeasure', '#optDate', '#optAutofill']) if (plain) $(id).hidden = true;
  $('#swatches').hidden = $('#swMore').hidden = plain; ot.hidden = !plain;
  if (plain) {
    $('#optTitle').textContent = { redact: 'Redact', field: 'Form field', link: 'Link', crop: 'Crop' }[kind];
    const okey = kind + ':' + (a?.id || '') + ':' + (kind === 'field' ? S.fieldKind : '') + ':' + redactions().length;
    if (ot.dataset.key !== okey) { ot.dataset.key = okey; ot.replaceChildren(...toolOptions(kind, a)); }
    return;
  }
  ot.dataset.key = '';
  $('#optTitle').textContent = ctx.measures ? 'Measure' : a && S.tool === 'select' ? 'Selected ' + (OPT_TITLES[kind] || 'item').toLowerCase() : OPT_TITLES[kind] || '';
  $('#optDate').hidden = $('#optAutofill').hidden = !(kind === 'text' && S.tool === 'text');
  const palette = kind === 'highlight' ? MARK : INK;
  const color = String(a ? (a.type === 'box' ? (a.stroke || a.fill) : a.color) : S.style[kind].color).toLowerCase();
  // update controls in place: rebuilding them between pointerdown and click would swallow the click
  const sw = $('#swatches'), palKey = palette === MARK ? 'mark' : 'ink';
  if (sw.dataset.pal !== palKey) {
    sw.dataset.pal = palKey;
    sw.replaceChildren(...palette.map(([hex, name]) => h('button', { class: 'sw', type: 'button', role: 'radio', 'data-hex': hex, 'aria-label': name, title: name, style: { background: hex }, onclick: () => applyStyle('color', hex) })));
  }
  // a colour picked from the full range shows as one more swatch, so the row says which colour is on
  sw.dataset.current = color;
  let cust = sw.querySelector('.sw-custom');
  if (HEX.test(color) && !palette.some(([hex]) => hex.toLowerCase() === color)) {
    if (!cust) { cust = h('button', { class: 'sw sw-custom', type: 'button', role: 'radio' }); cust.addEventListener('click', () => applyStyle('color', cust.dataset.hex)); sw.append(cust); }
    cust.dataset.hex = color; cust.style.background = color; cust.title = color.toUpperCase(); cust.setAttribute('aria-label', 'Color ' + color.toUpperCase());
  } else cust?.remove();
  for (const b of sw.children) b.setAttribute('aria-checked', String(b.dataset.hex.toLowerCase() === color));
  const sizeWrap = $('#optSizeWrap'), sizeSel = $('#optSize');
  if (kind === 'text' || kind === 'textbox' || kind === 'draw' || kind === 'rect' || kind === 'mark') {
    sizeWrap.hidden = false;
    const isText = kind === 'text' || kind === 'textbox', isMark = kind === 'mark';
    const list = isText ? FONT_SIZES : isMark ? MARK_SIZES : WIDTHS;
    const cur = isText ? (a ? a.size : S.style[kind].size) : isMark ? (a ? markSizeOf(a) : S.markSize || 14) : (a ? (a.width ?? a.sw) : S.style[kind].width);
    const vals = list.includes(cur) ? list : [...list, cur].sort((x, y) => x - y);
    $('#optSizeLabel').textContent = isText || isMark ? 'Size' : 'Width';
    const key = vals.join(',');
    if (sizeSel.dataset.key !== key) { sizeSel.dataset.key = key; sizeSel.replaceChildren(...vals.map(n => h('option', { value: String(n), text: n + ' pt' }))); }
    sizeSel.value = String(cur);
  } else sizeWrap.hidden = true;
  $('#optFontWrap').hidden = kind !== 'text' && kind !== 'textbox';
  if (kind === 'textbox') $('#optFont').value = a ? a.font : S.style.textbox.font;
  const tbs = $('#optTextbox'); tbs.hidden = !ctx.textbox;
  if (ctx.textbox) for (const b of tbs.children) b.setAttribute('aria-pressed', String(b.dataset.tb === S.tbKind));
  const mks = $('#optMark'); mks.hidden = !ctx.marks;
  if (ctx.marks) for (const b of mks.children) b.setAttribute('aria-pressed', String(b.dataset.markkind === S.markKind));
  const mes = $('#optMeasure'); mes.hidden = !ctx.measures;
  if (ctx.measures) for (const b of mes.children) b.setAttribute('aria-pressed', String(b.dataset.measure === S.measureKind));
  const shapes = $('#optShape'); shapes.hidden = !ctx.shapes;
  if (ctx.shapes) for (const b of shapes.children) b.setAttribute('aria-pressed', String(b.dataset.shape === S.shape));
  if (kind === 'text') $('#optFont').value = a ? a.font : S.style.text.font;
}
function applyStyle(prop, value) {
  const ctx = optContext(); if (!ctx) return;
  if (ctx.a) {
    const a = ctx.a; let na = a;
    if (prop === 'color') na = a.type === 'box' ? (a.stroke ? { ...a, stroke: value } : { ...a, fill: value }) : { ...a, color: value };
    else if (prop === 'size') na = a.type === 'box' && MARKS.has(a.kind) ? resizeMark(a, value) : a.type === 'text' || a.type === 'textbox' ? { ...a, size: value } : 'width' in a ? { ...a, width: value } : { ...a, sw: value };
    else if (prop === 'font') na = { ...a, font: value };
    na = touched(na);
    commitAnnots(S.selected.key, p => { p.annots = p.annots.map(x => x.id === a.id ? na : x); });
  }
  const st = S.style[ctx.kind];   // the last style used also becomes the default for new items
  if (prop === 'size' && ctx.kind === 'mark') S.markSize = value;
  else if (st) { if (prop === 'size') st[ctx.kind === 'text' || ctx.kind === 'textbox' ? 'size' : 'width'] = value; else st[prop] = value; }
  updateOptions();
}

/* ================= text selection: highlight / underline / strike / copy ================= */
const selMenu = $('#selMenu');
function hideSelMenu() { selMenu.hidden = true; }
function checkSelection() {
  if (S.tool === 'highlight') {
    const sel = getSelection(), node = sel?.anchorNode, el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!S.editing && sel && !sel.isCollapsed && sel.toString().trim() && el && pagesEl.contains(el)) markSelection('highlight');
    return hideSelMenu();
  }
  if (S.tool !== 'select' || S.editing) return hideSelMenu();
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) return hideSelMenu();
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer; const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el || !pagesEl.contains(el) || el.closest('.ann, .popover, .form, .pop')) return hideSelMenu();
  const r = range.getBoundingClientRect();
  selMenu.hidden = false;
  const mw = selMenu.offsetWidth, mh = selMenu.offsetHeight;
  let y = r.top - mh - 8; if (y < 8) y = r.bottom + 8;
  selMenu.style.left = clamp(r.left + r.width / 2 - mw / 2, 8, innerWidth - mw - 8) + 'px';
  selMenu.style.top = clamp(y, 8, innerHeight - mh - 8) + 'px';
}
function selectionRectsByPage() {
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return new Map();
  const range = sel.getRangeAt(0); const out = new Map();
  for (const [key, v] of views) {
    if (!v.textLayer || !range.intersectsNode(v.text)) continue;
    const pr = v.el.getBoundingClientRect(); const rects = [];
    const walker = document.createTreeWalker(v.text, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!range.intersectsNode(n)) continue;
      const rr = document.createRange(); rr.selectNodeContents(n);
      if (n === range.startContainer) rr.setStart(n, range.startOffset);
      if (n === range.endContainer) rr.setEnd(n, range.endOffset);
      for (const cr of rr.getClientRects()) if (cr.width > 0.5 && cr.height > 0.5) rects.push([cr.left - pr.left, cr.top - pr.top, cr.right - pr.left, cr.bottom - pr.top]);
    }
    if (rects.length) out.set(key, mergeLineRects(rects));
  }
  return out;
}
function mergeLineRects(rs) {
  rs.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out = [];
  for (const r of rs) {
    const m = out.find(o => { const ov = Math.min(o[3], r[3]) - Math.max(o[1], r[1]); const mh = Math.min(o[3] - o[1], r[3] - r[1]); const gap = Math.max(r[0] - o[2], o[0] - r[2]); return ov > mh * 0.5 && gap < mh * 0.8; });
    if (m) { m[0] = Math.min(m[0], r[0]); m[1] = Math.min(m[1], r[1]); m[2] = Math.max(m[2], r[2]); m[3] = Math.max(m[3], r[3]); } else out.push([...r]);
  }
  return out;
}
// Marks the selected text: one highlight, underline, strikeout or squiggly per page, with a quad for each line.
// 'comment' highlights the text and opens a comment on it. Returns the last item made.
function markSelection(kind) {
  const groups = selectionRectsByPage(); if (!groups.size) return null;
  const quote = getSelection().toString();
  const sub = kind === 'comment' ? 'highlight' : kind;
  pushHistory(snapshot());
  let last = null;
  for (const [key, rects] of groups) {
    const p = pageByKey(key); const vp = pageVP(p);
    last = { key, a: makeMarkup(sub, rects.map(([l, t, r, b]) => viewRectToQuad(l, t, r, b, vp)), quote) };
    p.annots = [...p.annots, last.a]; renderOverlays(p);
  }
  markDirty(); getSelection().removeAllRanges(); hideSelMenu();
  if (kind === 'comment' && last) { selectAnnot(last.key, last.a.id); openNote(last.key, last.a.id); }
  return last;
}
selMenu.addEventListener('pointerdown', e => e.preventDefault());
selMenu.addEventListener('click', e => {
  const b = e.target.closest('[data-mark]'); if (!b) return;
  const kind = b.dataset.mark;
  if (kind === 'translate') { trSelection(); return; }
  if (kind === 'copy') {
    const text = getSelection().toString();
    const fallback = () => { try { if (document.execCommand('copy')) { toast('Copied.'); return; } } catch { /* ignore */ } toast('Press Ctrl+C to copy the selected text.'); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('Copied.'), fallback); else fallback();
    hideSelMenu(); return;
  }
  markSelection(kind);
});

/* ================= search ================= */
async function pageText(p) {
  if (p.doc === null) return { lower: '', starts: [], lens: [] };
  const k = p.doc + ':' + p.index;
  let t = S.search.index.get(k); if (t) return t;
  const pg = await getProxy(p); const tc = await pg.getTextContent();
  let str = ''; const starts = [], lens = [];
  for (const it of tc.items) { if (it.str === undefined) continue; starts.push(str.length); lens.push(it.str.length); str += it.str; if (it.hasEOL) str += ' '; }
  t = { lower: str.toLowerCase(), starts, lens };
  S.search.index.set(k, t); return t;
}
function updateSearchCount(text) {
  const n = S.search.results.length;
  $('#searchCount').textContent = text ?? (S.search.q ? (n ? `${S.search.idx + 1} of ${n}` : 'No matches') : '');
}
async function runSearch(q) {
  const token = ++S.search.token;
  S.search.q = q; S.search.results = []; S.search.idx = -1; S.search.scrollPending = null;
  repaintAllSearch();
  if (!q.trim()) { updateSearchCount(); return; }
  updateSearchCount('Searching\u2026');
  const ql = q.toLowerCase(); const res = [];
  for (const p of S.pages) {
    let t;
    try { t = await pageText(p); } catch { if (token === S.search.token) updateSearchCount('Search stopped'); return; }
    if (token !== S.search.token) return;
    let from = 0, at;
    while ((at = t.lower.indexOf(ql, from)) !== -1) { res.push({ key: p.key, start: at, end: at + ql.length }); from = at + ql.length; }
  }
  S.search.results = res;
  if (res.length) {
    let i = res.findIndex(r => indexOfKey(r.key) >= S.cur); if (i < 0) i = 0;
    S.search.idx = i; showMatch();
  } else updateSearchCount();
}
function stepSearch(d) { const n = S.search.results.length; if (!n) return; S.search.idx = (S.search.idx + d + n) % n; showMatch(); }
function showMatch() {
  updateSearchCount(); repaintAllSearch();
  const r = S.search.results[S.search.idx]; if (!r) return;
  const i = indexOfKey(r.key); if (i < 0) return;
  const v = views.get(r.key);
  if (v.textLayer && v.rendered) scrollToCurrentMatch(v);
  else { S.search.scrollPending = r.key; goToPage(i); }
}
function scrollToCurrentMatch(v) {
  S.search.scrollPending = null;
  const el = v.text.querySelector('.found.cur');
  if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' }); else v.el.scrollIntoView({ block: 'start' });
}
function repaintAllSearch() { for (const p of S.pages) { const v = views.get(p.key); if (v?.textLayer) paintSearch(p, v); } }
function paintSearch(p, v) {
  const tl = v.textLayer; if (!tl) return;
  const divs = tl.textDivs, strs = tl.textContentItemsStr;
  if (v.painted) { for (const i of v.painted) if (divs[i]) divs[i].textContent = strs[i]; v.painted = null; }
  const mine = S.search.results.filter(r => r.key === p.key); if (!mine.length) return;
  const t = S.search.index.get(p.doc + ':' + p.index); if (!t) return;
  const cur = S.search.results[S.search.idx];
  v.painted = [];
  const n = Math.min(divs.length, t.starts.length);
  for (let i = 0; i < n; i++) {
    const s0 = t.starts[i], s1 = s0 + t.lens[i]; const segs = [];
    for (const r of mine) { const a = Math.max(s0, r.start), b = Math.min(s1, r.end); if (a < b) segs.push([a - s0, b - s0, r === cur]); }
    if (!segs.length) continue;
    const text = strs[i], div = divs[i]; div.replaceChildren(); let pos = 0;
    segs.sort((x, y) => x[0] - y[0]);
    for (const [a, b, isCur] of segs) { if (a > pos) div.append(text.slice(pos, a)); div.append(h('span', { class: 'found' + (isCur ? ' cur' : ''), text: text.slice(a, b) })); pos = b; }
    if (pos < text.length) div.append(text.slice(pos));
    v.painted.push(i);
  }
}
function openSearch() { $('#searchbar').hidden = false; $('#searchInput').focus(); $('#searchInput').select(); }
function closeSearch() { $('#searchbar').hidden = true; S.search.token++; S.search.q = ''; S.search.results = []; S.search.idx = -1; repaintAllSearch(); updateSearchCount(); }
const searchLive = debounce(() => runSearch($('#searchInput').value), 350);
$('#searchInput').addEventListener('input', searchLive);
$('#searchInput').addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Enter') { e.preventDefault(); const q = $('#searchInput').value; if (q !== S.search.q) runSearch(q); else stepSearch(e.shiftKey ? -1 : 1); }
  else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); viewer.focus({ preventScroll: true }); }
});
$('#searchNext').addEventListener('click', () => stepSearch(1));
$('#searchPrev').addEventListener('click', () => stepSearch(-1));
$('#searchClose').addEventListener('click', closeSearch);
$('#btnSearch').addEventListener('click', () => $('#searchbar').hidden ? openSearch() : closeSearch());

/* ================= navigation & zoom ================= */
function updateNav() {
  trFollow();   // the Translate panel shows the current page
  $('#pageNum').value = S.pages.length ? S.cur + 1 : 0;
  $('#pageCount').textContent = S.pages.length;
  const sp = spreadOf(S.cur);
  $('#btnPrev').disabled = sp[0] <= 0; $('#btnNext').disabled = sp[sp.length - 1] >= S.pages.length - 1;
}
function goToPage(i, { record = true } = {}) {
  if (!S.pages.length) return;
  i = clamp(i, 0, S.pages.length - 1);
  const v = views.get(S.pages[i].key); if (!v) return;
  if (record && Math.abs(i - S.cur) > 1) pushView();   // a jump, not a step: Previous view comes back here
  if (isPaged()) { S.cur = i; updateSpread(); viewer.scrollTop = 0; navTop = 0; updateNav(); highlightThumb(); updateVisibility(); pump(); return; }
  viewer.scrollTop = v.el.offsetTop - 12;
  navTop = viewer.scrollTop;   // the scroll this causes must not re-derive the current page (small pages would skip ahead)
  S.cur = i; updateNav(); highlightThumb(); updateVisibility(); pump();
}
let navTop = -1;
let scrollRaf = 0;
viewer.addEventListener('scroll', () => {
  if (!selMenu.hidden) hideSelMenu();
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; updateCurrentPage(); updateVisibility(); pump(); });
}, { passive: true });
function updateCurrentPage() {
  if (isPaged()) return;   // only buttons, keys and the wheel at an edge change the page there
  if (Math.abs(viewer.scrollTop - navTop) < 2) return;
  navTop = -1;
  const mid = viewer.scrollTop + Math.min(viewer.clientHeight * 0.35, 160); let idx = 0;
  for (let i = 0; i < S.pages.length; i++) { const v = views.get(S.pages[i].key); if (v && v.el.offsetTop <= mid) idx = i; else break; }
  if (idx !== S.cur) { S.cur = idx; updateNav(); highlightThumb(); pump(); }
}
let sbw = null;
function scrollbarWidth() {
  if (sbw === null) { const d = h('div', { style: { position: 'absolute', top: '-9999px', width: '100px', height: '100px', overflow: 'scroll' } }); document.body.append(d); sbw = d.offsetWidth - d.clientWidth; d.remove(); }
  return sbw;
}
function fitScale(mode) {
  if (mode === 'actual') return 96 / 72;   // a point is 1/72 inch; CSS pixels are 1/96 inch
  const p = S.pages[S.cur] || S.pages[0]; if (!p) return 1;
  const vp1 = makeVP(p.view, dispRot(p), 1, p.userUnit);
  const cs = getComputedStyle(pagesEl);
  // leave room for a vertical scrollbar even before it appears, or fitting the width would add a horizontal one
  const sbNow = viewer.offsetWidth - viewer.clientWidth;
  const availW = Math.max(120, viewer.clientWidth - (sbNow > 0 ? 0 : scrollbarWidth()) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
  const wFit = isTwo() ? (availW - 12) / (2 * vp1.width) : availW / vp1.width;
  let s = wFit;
  if (mode === 'page') s = Math.min(wFit, (viewer.clientHeight - 48) / vp1.height);
  else if (mode === 'auto') s = Math.min(wFit, 1.3);
  return clamp(s, 0.1, 8);
}
function setScale(sc, fit = null) {
  sc = clamp(sc, 0.1, 8); S.fit = fit;
  endTransientEdits(); hideSelMenu(); closeFilePop();
  const cur = S.pages[S.cur]; const v = cur && views.get(cur.key);
  const ratio = v ? (viewer.scrollTop - v.el.offsetTop) / Math.max(1, v.el.offsetHeight) : 0;
  const xr = viewer.scrollWidth > viewer.clientWidth ? (viewer.scrollLeft + viewer.clientWidth / 2) / viewer.scrollWidth : 0.5;
  S.scale = sc;
  syncPagesDom(); for (const p of S.pages) renderOverlays(p);
  if (v) viewer.scrollTop = v.el.offsetTop + ratio * v.el.offsetHeight;
  if (viewer.scrollWidth > viewer.clientWidth) viewer.scrollLeft = xr * viewer.scrollWidth - viewer.clientWidth / 2;
  updateZoomUI(); updateVisibility(); pump();
}
function updateZoomUI() {
  const sel = $('#zoomSel'), custom = $('#zoomCustom');
  if (S.fit) { sel.value = S.fit; custom.hidden = true; return; }
  const match = [...sel.options].find(o => !isNaN(+o.value) && Math.abs(+o.value - S.scale) < 0.001);
  if (match) { sel.value = match.value; custom.hidden = true; }
  else { custom.hidden = false; custom.textContent = Math.round(S.scale * 100) + '%'; sel.value = 'custom'; }
}
function zoomStep(dir) {
  const s = S.scale;
  const next = dir > 0 ? ZOOM_STEPS.find(z => z > s + 0.001) : [...ZOOM_STEPS].reverse().find(z => z < s - 0.001);
  setScale(next ?? s);
}
$('#zoomSel').addEventListener('change', e => { const v = e.target.value; if (v === 'custom') return; if (isNaN(+v)) setScale(fitScale(v), v); else setScale(+v); });
$('#btnZoomIn').addEventListener('click', () => zoomStep(1));
$('#btnZoomOut').addEventListener('click', () => zoomStep(-1));
let wheelAcc = 1, wheelRaf = 0;
let flipAt = 0;
viewer.addEventListener('wheel', e => {
  if (!e.ctrlKey && !e.metaKey && isPaged() && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    const atEnd = viewer.scrollTop + viewer.clientHeight >= viewer.scrollHeight - 2, atTop = viewer.scrollTop <= 0;
    if ((e.deltaY > 0 && atEnd) || (e.deltaY < 0 && atTop)) {
      e.preventDefault();
      if (performance.now() - flipAt < 350) return;   // one flip per wheel gesture
      flipAt = performance.now();
      if (pageStep(e.deltaY > 0 ? 1 : -1) && e.deltaY < 0) viewer.scrollTop = viewer.scrollHeight;
    }
    return;
  }
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  wheelAcc *= Math.exp(-e.deltaY * 0.0025);
  if (!wheelRaf) wheelRaf = requestAnimationFrame(() => { wheelRaf = 0; const f = wheelAcc; wheelAcc = 1; setScale(S.scale * f); });
}, { passive: false });
$('#btnPrev').addEventListener('click', () => pageStep(-1));
$('#btnNext').addEventListener('click', () => pageStep(1));
$('#pageNum').addEventListener('change', e => { const n = parseInt(e.target.value, 10); if (!isNaN(n)) goToPage(n - 1); else updateNav(); });
$('#pageNum').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); });

/* ---------- page layouts, rotate view, full screen, read mode, marquee zoom, view history ---------- */
const isTwo = () => S.layout === 'two' || S.layout === 'two-continuous';
const isPaged = () => S.layout === 'single' || S.layout === 'two';
// The pages shown together with page i: itself, or its spread in the two-page layouts (the cover stands alone).
function spreadOf(i) {
  const n = S.pages.length;
  if (!isTwo() || !n) return [i];
  const a = S.cover ? (i === 0 ? 0 : i - ((i - 1) % 2)) : i - (i % 2);
  return S.cover && a === 0 ? [0] : [a, a + 1].filter(j => j < n);
}
function updateSpread() {
  const show = isPaged() ? new Set(spreadOf(S.cur)) : null;
  S.pages.forEach((p, i) => { const v = views.get(p.key); if (v) v.el.hidden = !!show && !show.has(i); });
}
// One step forward or back: a page, or a spread in the two-page layouts. Returns whether it moved.
function pageStep(dir) {
  if (!S.pages.length) return false;
  const sp = spreadOf(S.cur), target = dir > 0 ? sp[sp.length - 1] + 1 : sp[0] - 1;
  if (target < 0 || target >= S.pages.length) return false;
  goToPage(dir > 0 ? target : spreadOf(target)[0], { record: false });
  return true;
}
function applyLayout() {
  pagesEl.dataset.layout = S.layout; pagesEl.classList.toggle('cover', S.cover && isTwo());
  updateSpread(); updateNav();
  if (S.fit) setScale(fitScale(S.fit), S.fit); else { updateVisibility(); pump(); }
  goToPage(S.cur, { record: false });
}
function setLayout(layout) { S.layout = layout; if (!S.present) lsSet('inkwell.layout', layout); applyLayout(); }
function setCover(on) { S.cover = !!on; lsSet('inkwell.cover', S.cover); applyLayout(); }
function rotateView(deg) { if (!S.pages.length) return; S.viewRot = ((S.viewRot + deg) % 360 + 360) % 360; setScale(S.fit ? fitScale(S.fit) : S.scale, S.fit); goToPage(S.cur, { record: false }); }
// Full screen: one page at a time on black, arrows and Space to turn pages, Esc to leave.
async function enterFullScreen() {
  if (!S.pages.length || S.present) return;
  endTransientEdits(); setTool('select');
  S.present = { layout: S.layout, fit: S.fit, scale: S.scale };
  document.documentElement.classList.add('presenting');
  S.layout = 'single'; applyLayout(); setScale(fitScale('page'), 'page');
  try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch { /* a frame may not allow it; the page still fills the window */ }
}
function exitFullScreen() {
  const st = S.present; if (!st) return;
  S.present = null; document.documentElement.classList.remove('presenting');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  S.layout = st.layout; applyLayout();
  if (st.fit) setScale(fitScale(st.fit), st.fit); else setScale(st.scale);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && S.present) exitFullScreen(); });
viewer.addEventListener('click', e => { if (S.present && !e.target.closest('a, button, input, textarea, select')) pageStep(1); });
function toggleReadMode(on = !document.documentElement.classList.contains('reading')) {
  if (on && !S.pages.length) return;
  document.documentElement.classList.toggle('reading', on); $('#btnExitRead').hidden = !on;
  if (on) toast('Read mode. Press Esc or Ctrl+H to show the tools again.');
}
$('#btnExitRead').addEventListener('click', () => toggleReadMode(false));
$('#btnFull').addEventListener('click', () => enterFullScreen());
$('#btnMarquee').addEventListener('click', () => setTool(S.tool === 'marquee' ? 'select' : 'marquee'));
// Marquee zoom: drag around an area to fill the window with it; a plain click zooms in one step there.
function beginMarquee(e, key) {
  const p = pageByKey(key), v = views.get(key); if (!p || !v) return;
  const start = localPt(e, key), box = h('div', { class: 'drag-rect k-rect' }); v.pop.append(box);
  let last = start;
  const upd = q => { last = q; Object.assign(box.style, { left: Math.min(start[0], q[0]) + 'px', top: Math.min(start[1], q[1]) + 'px', width: Math.abs(q[0] - start[0]) + 'px', height: Math.abs(q[1] - start[1]) + 'px' }); };
  const move = ev => upd(localPt(ev, key));
  const up = ev => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); box.remove();
    const q = ev.type === 'pointerup' ? localPt(ev, key) : last;
    const w = Math.abs(q[0] - start[0]), hh = Math.abs(q[1] - start[1]), vp = pageVP(p);
    const centre = vp.toPdf((start[0] + q[0]) / 2, (start[1] + q[1]) / 2);
    const k = w < 6 || hh < 6 ? (ZOOM_STEPS.find(z => z > S.scale + 0.001) ?? S.scale) / S.scale : Math.min(viewer.clientWidth / w, viewer.clientHeight / hh) * 0.92;
    pushView();
    setScale(S.scale * k);
    const [cx, cy] = pageVP(p).toView(...centre);
    viewer.scrollLeft = v.el.offsetLeft + cx - viewer.clientWidth / 2;
    viewer.scrollTop = v.el.offsetTop + cy - viewer.clientHeight / 2;
  };
  upd(start);
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
}
// Previous view and Next view (Alt+Left, Alt+Right): back and forth between the places jumped to.
const viewHist = { back: [], fwd: [] };
const viewState = () => ({ key: S.pages[S.cur]?.key, top: viewer.scrollTop, left: viewer.scrollLeft, scale: S.scale, fit: S.fit });
function pushView() { if (!S.pages.length) return; viewHist.back.push(viewState()); if (viewHist.back.length > 60) viewHist.back.shift(); viewHist.fwd = []; }
function restoreView(st) {
  const i = S.pages.findIndex(p => p.key === st.key); if (i < 0) return;
  if (Math.abs(st.scale - S.scale) > 0.001) setScale(st.scale, st.fit);
  if (isPaged()) goToPage(i, { record: false });
  else { viewer.scrollTop = st.top; viewer.scrollLeft = st.left; S.cur = i; updateNav(); highlightThumb(); }
}
function prevView() { const st = viewHist.back.pop(); if (!st) return; viewHist.fwd.push(viewState()); restoreView(st); }
function nextView() { const st = viewHist.fwd.pop(); if (!st) return; viewHist.back.push(viewState()); restoreView(st); }

const EXTRA_MENU = [];   // the More menu's sections after View; each later part of the app adds its own

/* ---------- navigation panes: pages, bookmarks, attachments, layers ---------- */
S.pane = 'pages';
const paneLoaded = new Set();
function setPane(name) {
  S.pane = name;
  for (const b of $$('.side-tabs [data-pane]')) b.setAttribute('aria-selected', String(b.dataset.pane === name));
  for (const sec of $$('#sidebar .pane')) sec.hidden = sec.dataset.pane !== name;
  $('#sidebar').classList.toggle('wide', name !== 'pages');
  if (name === 'pages') highlightThumb(); else loadPane(name);
}
for (const b of $$('.side-tabs [data-pane]')) b.addEventListener('click', () => setPane(b.dataset.pane));
async function loadPane(name) {
  if (!S.docs.length || paneLoaded.has(name)) return;
  paneLoaded.add(name);
  const body = { outline: $('#outlineBody'), attach: $('#attachBody'), layers: $('#layersBody') }[name];
  body.replaceChildren(h('p', { class: 'pane-note', text: 'Loading…' }));
  const doc = S.docs[0], current = () => S.docs[0] === doc;   // the document may be replaced while this loads
  let nodes;
  try {
    if (name === 'outline') nodes = [outlineTree(await doc.pdf.getOutline()) || h('p', { class: 'pane-note', text: 'This document has no bookmarks.' })];
    else if (name === 'attach') nodes = await attachmentRows(doc, S.pages.slice());
    else nodes = await layerRows(doc);
  } catch (e) { if (current()) console.warn(name, e); nodes = [h('p', { class: 'pane-note', text: 'This part of the document could not be read.' })]; }
  if (current()) body.replaceChildren(...nodes);
}
function outlineTree(items, depth = 0) {
  if (!items?.length) return null;
  const ul = h('ul', { class: depth ? '' : 'outline', role: depth ? 'group' : 'tree' });
  for (const it of items) {
    const kids = outlineTree(it.items, depth + 1);
    const tog = h('button', { class: 'ol-tog' + (kids ? '' : ' leaf'), type: 'button', 'aria-label': 'Show or hide the sub-bookmarks', 'aria-expanded': 'false', tabindex: kids ? null : '-1' }, icon('chev'));
    const link = h('button', { class: 'ol-link', type: 'button', role: 'treeitem', text: it.title || '(untitled)', style: { fontWeight: it.bold ? '600' : null, fontStyle: it.italic ? 'italic' : null } });
    link.addEventListener('click', () => {
      if (it.dest) goToDest(0, it.dest);
      else if (safeHttpsUrl(it.url)) window.open(it.url, '_blank', 'noopener,noreferrer');
      else toast('This bookmark does not point to a page.');
    });
    const li = h('li', {}, h('div', { class: 'ol-row' }, tog, link), kids);
    if (kids) { kids.hidden = true; tog.addEventListener('click', () => { kids.hidden = !kids.hidden; tog.setAttribute('aria-expanded', String(!kids.hidden)); }); }
    ul.append(li);
  }
  return ul;
}
// Files attached to the document, and to comments on its pages. They are saved where the person chooses, never opened.
async function attachmentRows(doc, pages) {
  const list = [];
  const att = await doc.pdf.getAttachments();
  for (const a of Object.values(att || {})) list.push({ name: a.filename, bytes: a.content, about: a.description || 'Attached to the document' });
  for (const [i, p] of pages.entries()) for (const x of await fileAnnots(p)) if (x.subtype === 'FileAttachment' && x.file) list.push({ name: x.file.filename, bytes: x.file.content, about: `Attached to a comment on page ${i + 1}` });
  if (!list.length) return [h('p', { class: 'pane-note', text: 'This document has no attached files.' })];
  const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' bytes';
  return list.map(f => h('div', { class: 'att' },
    h('span', { class: 'att-name', text: f.name, title: f.name }),
    h('span', { class: 'att-meta', text: `${size(f.bytes?.length || 0)} · ${f.about}` }),
    h('button', { class: 'btn outline sm', type: 'button', text: 'Save…', 'aria-label': 'Save ' + f.name, onclick: () => offerFile(f.bytes, f.name, 'application/octet-stream') })));
}
async function layerRows(doc) {
  const cfg = await doc.pdf.getOptionalContentConfig({ intent: 'display' });
  const groups = Object.entries(cfg?.getGroups() || {});
  if (!groups.length) return [h('p', { class: 'pane-note', text: 'This document has no layers.' })];
  return groups.map(([id, g]) => {
    const cb = h('input', { type: 'checkbox' }); cb.checked = g.visible;
    cb.addEventListener('change', () => {
      cfg.setVisibility(id, cb.checked); doc.occ = cfg;
      for (const p of S.pages) if (p.doc === 0) { const v = views.get(p.key); if (v) { v.dirty = true; v.rendered = null; } }
      pump();
    });
    return h('label', { class: 'layer-row' }, cb, h('span', { text: g.name || '(unnamed layer)' }));
  });
}

/* ---------- the welcome question: the name shown on comments ---------- */
async function askNameOnce() {
  if (lsGet('inkwell.askedName') || lsGet('inkwell.author')) return;
  if (modalStack.length) { setTimeout(askNameOnce, 1500); return; }
  lsSet('inkwell.askedName', true);
  const inp = h('input', { class: 'field-input', type: 'text', maxlength: '80', placeholder: 'Your name', 'aria-label': 'Your name', autocomplete: 'name' });
  const v = await dialog({
    title: 'Welcome to Inkwell PDF',
    body: h('div', { class: 'stack' }, h('p', { text: 'What should Inkwell call you? Your name appears on the comments and replies you add. You can change it any time in Preferences.' }), inp),
    buttons: [{ label: 'Skip', value: null }, { label: 'Continue', value: 'ok', primary: true }],
    onOpen: (_, done) => { inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done('ok'); } }); setTimeout(() => inp.focus(), 0); },
  });
  if (v === 'ok' && inp.value.trim()) { lsSet('inkwell.author', inp.value.trim().slice(0, 80)); $('#commentAuthor').textContent = authorName(); toast(`Thanks, ${authorName()}. Your comments will carry this name.`); }
}

/* ---------- pages as images (PNG or JPEG; several pages come as one ZIP) ---------- */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
// A ZIP archive of the files as they are (images are already compressed), with UTF-8 names.
function zipStore(files) {
  const enc = new TextEncoder(), local = [], central = [], d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.bytes), size = f.bytes.length;
    const lh = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, size, 4], [22, size, 4], [26, name.length, 2], [28, 0, 2]].forEach(([o, v, n]) => n === 4 ? lh.setUint32(o, v, true) : lh.setUint16(o, v, true));
    local.push(new Uint8Array(lh.buffer), name, f.bytes);
    const ch = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, size, 4], [24, size, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]].forEach(([o, v, n]) => n === 4 ? ch.setUint32(o, v, true) : ch.setUint16(o, v, true));
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + size;
  }
  const cdSize = central.reduce((s, x) => s + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const parts = [...local, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let o = 0; for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}
async function exportImages() {
  if (!S.pages.length) return;
  endTransientEdits();
  const n = S.pages.length;
  const radio = (name, value, label, on) => { const r = h('input', { type: 'radio', name, value }); r.checked = on; return [r, h('label', {}, r, label)]; };
  const [, lAll] = radio('ew', 'all', `All ${n} pages`, true), [rCur, lCur] = radio('ew', 'current', `This page (${S.cur + 1})`, false), [rRange, lRange] = radio('ew', 'range', 'Pages:', false);
  const range = h('input', { type: 'text', value: `1-${n}`, 'aria-label': 'Pages to export, for example 1-3, 5' });
  range.addEventListener('focus', () => { rRange.checked = true; }); lRange.append(range);
  const fmt = h('select', { 'aria-label': 'Format' }, h('option', { value: 'png', text: 'PNG (sharp, larger files)' }), h('option', { value: 'jpeg', text: 'JPEG (photos, smaller files)' }));
  const dpi = h('select', { 'aria-label': 'Resolution' }, h('option', { value: '96', text: 'Screen (96 dpi)' }), h('option', { value: '150', text: 'Standard (150 dpi)' }), h('option', { value: '300', text: 'High (300 dpi)' }));
  dpi.value = '150';
  const v = await dialog({
    title: 'Export pages as images', body: h('div', { class: 'stack' },
      h('div', { class: 'label', text: 'Pages' }), h('div', { class: 'choice' }, lAll, lCur, lRange),
      h('div', { class: 'formgrid' }, h('span', { text: 'Format' }), fmt, h('span', { text: 'Resolution' }), dpi),
      h('p', { class: 'fine', text: 'One page is saved as a single image; several pages come as a ZIP file of images. Comments, signatures and edits are included.' })),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Export', value: 'ok', primary: true }],
  });
  if (v !== 'ok') return;
  const which = rCur.checked ? [S.cur] : rRange.checked ? parseRange(range.value, n) : [...Array(n).keys()];
  if (!which?.length) { toast(`"${range.value}" is not a page range in this ${n}-page document. Use numbers like 1-3, 5.`, 'error'); return; }
  const type = fmt.value === 'jpeg' ? 'image/jpeg' : 'image/png', ext = fmt.value === 'jpeg' ? 'jpg' : 'png', scale = +dpi.value / 72;
  setBusy(true, 'Making images…');
  try {
    const bytes = await buildPdf();
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, maxImageSize: 64 * 1024 * 1024, ...PDFJS_ASSETS }).promise;
    const files = [];
    try {
      for (const [k, i] of which.entries()) {
        $('#status').textContent = `Making image ${k + 1} of ${which.length}…`;
        const page = await pdf.getPage(i + 1);
        let vp = page.getViewport({ scale });
        if (vp.width * vp.height > 40e6) vp = page.getViewport({ scale: scale * Math.sqrt(40e6 / (vp.width * vp.height)) });   // a size the canvas can hold
        const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        const blob = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('A page could not be turned into an image.')), type, 0.92));
        c.width = c.height = 0; page.cleanup();
        files.push({ name: `${baseName()}-page-${String(i + 1).padStart(3, '0')}.${ext}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
    } finally { pdf.destroy().catch(() => {}); }
    if (files.length === 1) await offerFile(files[0].bytes, files[0].name, type);
    else await offerFile(zipStore(files), `${baseName()}-pages.zip`, 'application/zip');
  } catch (e) { console.error(e); toast(e instanceof UserError ? e.message : `Couldn't make the images. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}

/* ---------- document properties, exported text, flattened copies ---------- */
// Offers bytes as a file: the desktop app asks where to save, claude.ai uses its downloads, a browser downloads it.
async function offerFile(bytes, name, type) {
  try {
    if (native) { const r = await native.exportFile({ bytes, suggestedName: name }); if (r.status === 'saved') toast(`Saved ${r.name}.`); else if (r.status === 'error') toast(`Couldn't save the file. ${r.message || ''}`, 'error'); return; }
    const blob = new Blob([bytes], { type });
    const dl = await downloadsP;
    if (dl) { await dl.save({ filename: name, data: blob }); toast(`Saved ${name}.`); }
    else if (window.top === window) anchorDownload(blob, name);
    else toast('Saving is not available in this view. Open the page in its own browser tab to save.', 'error');
  } catch (err) { if (err?.code !== 'declined') toast(`Couldn't save ${name} (${err?.code || err?.message || 'unknown error'}).`, 'error'); }
}
const baseName = () => (S.fileName || 'document.pdf').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim() || 'document';
async function showProperties() {
  if (!S.docs.length) return;
  const doc = S.docs[0];
  let info = {}; try { ({ info } = await doc.pdf.getMetadata()); } catch { /* shown as unknown */ }
  const m = S.meta || { title: info.Title || '', author: info.Author || '', subject: info.Subject || '', keywords: info.Keywords || '' };
  const field = (k, label) => { const inp = h('input', { type: 'text', value: m[k], 'aria-label': label }); return [h('dt', { text: label }), h('dd', {}, inp), inp]; };
  const fields = [['title', 'Title'], ['author', 'Author'], ['subject', 'Subject'], ['keywords', 'Keywords']].map(([k, l]) => [k, ...field(k, l)]);
  const p = S.pages[S.cur], vp1 = makeVP(p.view, totalRot(p), 1, p.userUnit);
  const dims = `${(vp1.width / 72 * 25.4).toFixed(0)} × ${(vp1.height / 72 * 25.4).toFixed(0)} mm (${(vp1.width / 72).toFixed(2)} × ${(vp1.height / 72).toFixed(2)} in)`;
  const kb = doc.bytes.length;
  const row = (label, value) => [h('dt', { text: label }), h('dd', { text: value || 'Unknown' })];
  const dl = h('dl', { class: 'props' },
    ...fields.flatMap(f => [f[1], f[2]]),
    ...row('File', S.fileName), ...row('File size', kb > 1048576 ? (kb / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(kb / 1024)) + ' KB'),
    ...row('Pages', String(S.pages.length)), ...row('Page size', dims + (S.pages.length > 1 ? ', this page' : '')),
    ...row('PDF version', info.PDFFormatVersion), ...row('Created', fmtDate(pdfDateIso(info.CreationDate))), ...row('Modified', fmtDate(pdfDateIso(info.ModDate))),
    ...row('Application', info.Creator), ...row('PDF producer', info.Producer),
    ...row('Security', info.EncryptFilterName ? 'Password protected' : 'None'), ...row('Fast web view', info.IsLinearized ? 'Yes' : 'No'),
    ...row('Forms', info.IsXFAPresent ? 'XFA form (shown as its PDF fallback)' : info.IsAcroFormPresent ? 'Yes' : 'No'));
  const v = await dialog({ title: 'Document properties', size: '', body: dl, buttons: [{ label: 'Cancel', value: null }, { label: 'Save changes', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  const next = Object.fromEntries(fields.map(f => [f[0], f[3].value.trim()]));
  if (JSON.stringify(next) !== JSON.stringify(m)) { S.meta = next; markDirty(); toast('Saved with the document the next time you save.'); }
}
// The document's text, page by page in the current order, as a plain-text file.
async function exportText() {
  if (!S.pages.length) return;
  setBusy(true, 'Reading the text…');
  try {
    const parts = [];
    for (const [i, p] of S.pages.entries()) {
      let text = '';
      if (p.doc !== null) { const tc = await (await getProxy(p)).getTextContent(); text = tc.items.map(it => (it.str || '') + (it.hasEOL ? '\n' : '')).join(''); }
      parts.push(`[Page ${i + 1}]\n${text.trim()}`);
    }
    await offerFile(new TextEncoder().encode(parts.join('\n\n') + '\n'), baseName() + '.txt', 'text/plain');
  } catch (e) { console.error(e); toast(`Couldn't read the text. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}
// Flattening: every annotation with an appearance is drawn into its page, then removed; form fields become plain
// page content. The copy looks the same everywhere but nothing in it can be edited or answered any more.
function flattenDoc(doc) {
  const ctx = doc.context;
  try { doc.getForm().flatten(); } catch (e) { console.warn('form flatten', e); }
  for (const pg of doc.getPages()) {
    const annots = pg.node.Annots(); if (!annots) continue;
    const keep = [];
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i), a = ctx.lookupMaybe(ref, PDFDict);
      if (!a) continue;   // a dead or broken entry: nothing to draw
      const sub = a.get(PDFName.of('Subtype'))?.toString();
      const flags = a.lookupMaybe(PDFName.of('F'), PDFNumber)?.asNumber() || 0;
      const n = a.lookupMaybe(PDFName.of('AP'), PDFDict)?.get(PDFName.of('N'));
      const ap = n instanceof PDFRef ? ctx.lookup(n) : null;
      if (sub === '/Link' || sub === '/Popup' || !(ap instanceof PDFStream) || (flags & 2)) { if (sub === '/Link') keep.push(ref); continue; }
      const nums = arr => arr?.asArray().map(x => ctx.lookup(x)?.asNumber?.());
      const rect = nums(a.lookupMaybe(PDFName.of('Rect'), PDFArray));
      if (!rect || rect.length !== 4 || rect.some(n => typeof n !== 'number')) continue;
      const bb = nums(ap.dict.lookupMaybe(PDFName.of('BBox'), PDFArray)), bbox = bb?.length === 4 && bb.every(n => typeof n === 'number') ? bb : rect;
      const sx = (rect[2] - rect[0]) / ((bbox[2] - bbox[0]) || 1), sy = (rect[3] - rect[1]) / ((bbox[3] - bbox[1]) || 1);
      const name = pg.node.newXObject('Flat', n);
      pg.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(sx, 0, 0, sy, rect[0] - bbox[0] * sx, rect[1] - bbox[1] * sy), PDFLib.drawObject(name), PDFLib.popGraphicsState());
    }
    pg.node.set(PDFName.of('Annots'), ctx.obj(keep));
  }
}
async function saveFlattened() {
  if (!S.pages.length) return;
  endTransientEdits(); setBusy(true, 'Flattening…');
  try { await offerFile(await buildPdf({ flatten: true }), baseName() + '-flattened.pdf', 'application/pdf'); }
  catch (e) { console.error(e); toast(e instanceof UserError ? e.message : `Couldn't flatten the document. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}
function setFieldHighlight(on) { viewer.classList.toggle('no-field-hl', !on); lsSet('inkwell.fieldHighlight', !!on); }
const SHORTCUTS = [
  ['Open a PDF', 'Ctrl+O'], ['Save', 'Ctrl+S'], ['Save As', 'Ctrl+Shift+S'], ['Print', 'Ctrl+P'], ['Find', 'Ctrl+F'], ['Document properties', 'Ctrl+D'],
  ['Undo / Redo', 'Ctrl+Z / Ctrl+Shift+Z'], ['Comments list', 'Ctrl+Shift+C'], ['Zoom in / out', 'Ctrl++ / Ctrl+-'], ['Fit page / Actual size / Fit width', 'Ctrl+0 / Ctrl+1 / Ctrl+2'],
  ['Rotate view', 'Ctrl+Shift++ / Ctrl+Shift+-'], ['Full screen', 'Ctrl+L'], ['Read mode', 'Ctrl+H'], ['First / last page', 'Home / End'], ['Previous / next view', 'Alt+← / Alt+→'],
  ['Pages panel', 'F4'], ['Go to page', 'Ctrl+Shift+N'], ['Close the window (desktop app)', 'Ctrl+W'],
  ['Edit the document\u2019s text', 'E'], ['Select', 'V'], ['Hand (or hold Space)', 'H'], ['Marquee zoom', 'Z'], ['Sticky note', 'N'], ['Highlight', 'U'], ['Draw', 'D'], ['Shapes', 'R'], ['Text box', 'X'],
  ['Fill-in text', 'T'], ['Form marks', 'K'], ['Whiteout', 'W'], ['Sign', 'S'], ['Initials', 'I'], ['Delete the selected item', 'Delete'], ['Nudge it (10 pt with Shift)', 'Arrow keys'],
  ['Finish a polygon / undo its last corner', 'Enter / Backspace'], ['Measure', 'M'], ['Read this page / to the end / stop', 'Ctrl+Shift+V / Ctrl+Shift+B / Ctrl+Shift+E'], ['Preferences', 'Ctrl+K'], ['This list', '?'],
];
function showShortcuts() {
  const kbd = s => s.split(/( \/ |\+)/).map(part => part === '+' || part === ' / ' ? part : h('kbd', { text: part }));
  dialog({ title: 'Keyboard shortcuts', size: '', body: h('table', { class: 'keys' }, h('tbody', {}, ...SHORTCUTS.map(([what, keys]) => h('tr', {}, h('td', { text: what }), h('td', {}, ...kbd(keys)))))), buttons: [{ label: 'Close', value: true, primary: true }] });
}
function showAbout() {
  const link = h('button', { class: 'linkbtn', type: 'button', text: 'github.com/NexusSin/inkwell-pdf-reader-and-editor', onclick: () => window.open('https://github.com/NexusSin/inkwell-pdf-reader-and-editor', '_blank', 'noopener,noreferrer') });
  dialog({ title: 'Inkwell PDF', body: h('div', { class: 'stack' },
    h('p', { text: `Version ${native?.version || 'web'}${native ? ' for ' + ({ linux: 'Linux', win32: 'Windows', darwin: 'macOS' }[native.platform] || native.platform) : ''}. Read PDFs, fill in forms, comment, mark up and sign them. Your files stay on this computer.` }),
    h('p', { text: 'Free software under the MIT License. Built with pdf.js (Apache 2.0) and pdf-lib (MIT); typefaces under the SIL Open Font License and Apache 2.0.' }),
    h('p', { text: 'The desktop app also includes the Kokoro voice (Apache 2.0) with eSpeak NG (GNU GPL 3.0 or later) for read aloud, Tesseract (Apache 2.0) for recognising text on scanned pages, and Mozilla\u2019s Bergamot engine (MPL 2.0) for translation, with the Firefox Translations models (MPL 2.0) it downloads when a language is first needed. Their licences are listed in THIRD_PARTY_NOTICES.md.' }),
    link), buttons: [{ label: 'Close', value: true, primary: true }] });
}
EXTRA_MENU.push(() => [
  { sep: true }, { head: 'Read aloud' },
  ...(speechReady() ? [
    { label: 'Read this page', keys: 'Ctrl+Shift+V', disabled: !S.pages.length, run: () => readAloud(false) },
    { label: 'Read to the end', keys: 'Ctrl+Shift+B', disabled: !S.pages.length, run: () => readAloud(true) },
    ...(speech.on ? [{ label: 'Stop reading', keys: 'Ctrl+Shift+E', run: stopReading }] : []),
  ] : [{ label: 'No voices are installed on this computer', disabled: true, run: () => {} }]),
  { sep: true }, { label: 'Preferences…', keys: 'Ctrl+K', run: showPreferences }, { label: 'Keyboard shortcuts', keys: '?', run: showShortcuts }, { label: 'About Inkwell PDF', run: showAbout },
]);

/* ---------- measuring: distance, perimeter, area ---------- */
const UNIT_PER_PT = { pt: 1, in: 1 / 72, cm: 2.54 / 72, mm: 25.4 / 72 };
function measurePrefs() { const p = prefs(); return { unit: p.unit, ratio: p.ratio }; }
const polyClosed = kind => kind !== 'polyline' && kind !== 'measure-perimeter';
function measureValue(a, p) {
  const uu = p?.userUnit || 1, k = UNIT_PER_PT[a.measure.unit] * a.measure.ratio * uu;
  if (a.measure.kind === 'area') {
    let s = 0; for (let i = 0; i < a.pts.length; i++) { const [x0, y0] = a.pts[i], [x1, y1] = a.pts[(i + 1) % a.pts.length]; s += x0 * y1 - x1 * y0; }
    return Math.abs(s) / 2 * k * k;
  }
  let len = 0; for (let i = 1; i < a.pts.length; i++) len += Math.hypot(a.pts[i][0] - a.pts[i - 1][0], a.pts[i][1] - a.pts[i - 1][1]);
  return len * k;
}
function measureLabel(a, p) {
  const v = measureValue(a, p), u = a.measure.unit, num = v.toLocaleString(undefined, { maximumFractionDigits: v < 10 ? 2 : 1, minimumFractionDigits: v < 10 ? 2 : 1 });
  return a.measure.kind === 'area' ? `${num} ${u}²` : `${num} ${u}`;
}
// Where the value is written: above a distance's middle, at a perimeter's last point, in an area's middle.
function labelAt(a, P) {
  if (a.measure.kind === 'distance') return [(P[0][0] + P[1][0]) / 2, (P[0][1] + P[1][1]) / 2 - 6];
  if (a.measure.kind === 'perimeter') { const q = P[P.length - 1]; return [q[0], q[1] - 8]; }
  const n = P.length; return [P.reduce((s, q) => s + q[0], 0) / n, P.reduce((s, q) => s + q[1], 0) / n];
}
// Small end ticks across a distance line.
function measureTicks(p0, p1, len) {
  const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, nx = -(p1[1] - p0[1]) / L * len, ny = (p1[0] - p0[0]) / L * len;
  return [[[p0[0] - nx, p0[1] - ny], [p0[0] + nx, p0[1] + ny]], [[p1[0] - nx, p1[1] - ny], [p1[0] + nx, p1[1] + ny]]];
}
// A print without comments: our own were never added, and the file's comments are taken off its pages; everything else stays.
function stripComments(doc) {
  const ctx = doc.context;
  for (const pg of doc.getPages()) {
    const annots = pg.node.Annots(); if (!annots) continue;
    const keep = [];
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i), sub = ctx.lookupMaybe(ref, PDFDict)?.get(PDFName.of('Subtype'))?.toString().slice(1);
      if (sub && !FILE_COMMENT.has(sub) && sub !== 'Popup') keep.push(ref);   // watermarks, links, form fields and the like stay
    }
    pg.node.set(PDFName.of('Annots'), ctx.obj(keep));
  }
}

/* ---------- read aloud ---------- */
// Two engines read the document out loud. The natural voice is Kokoro-82M, a neural voice that ships with the desktop
// app (src/voice-worker.js, vendor/kokoro): it reads English, a sentence at a time, generating the next sentences in
// workers while the one before plays through the Web Audio API, so speech runs on without gaps, and Pause freezes the
// audio clock mid-word. Pages in other languages, and editions without the model (the web edition, a plain browser),
// use the system's speechSynthesis voices. Their Pause stops the sentence and says it again on Resume, because
// speech-dispatcher on Linux ignores speechSynthesis.pause().
const speech = { on: false, paused: false, token: 0, toEnd: false, end: 0, marks: [], sources: new Set(), shown: -1, tick: null, utter: false, cut: false };
// vendor/models.json lists what this build carries: the voice model, the text recognition languages and the translation
// engine (scripts/vendor.mjs).
const LOCAL_MODELS_URL = new URL('./vendor/models.json', import.meta.url).href;   // build-web.mjs: null (no local models)
const localModels = { voice: null, ocr: null, translate: null };
const localModelsP = (LOCAL_MODELS_URL ? fetch(LOCAL_MODELS_URL).then(r => (r.ok ? r.json() : null)) : Promise.resolve(null))
  .then(m => { if (m && typeof m === 'object') { localModels.voice = Array.isArray(m.voice?.voices) && m.voice.voices.length ? m.voice : null; localModels.ocr = Array.isArray(m.ocr?.langs) && m.ocr.langs.length ? m.ocr : null; localModels.translate = m.translate?.engine === 'bergamot' ? m.translate : null; } })
  .catch(() => { /* no local models: the system voices only */ });
const AudioCtx = window.AudioContext || window.webkitAudioContext;
const naturalVoiceOk = () => !!localModels.voice && typeof Worker === 'function' && typeof AudioCtx === 'function' && typeof WebAssembly === 'object';
const systemVoicesOk = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance === 'function' && speechSynthesis.getVoices().length > 0;
const speechReady = () => naturalVoiceOk() || systemVoicesOk();
if (typeof speechSynthesis !== 'undefined') speechSynthesis.addEventListener?.('voiceschanged', () => {});
const pause = ms => new Promise(r => setTimeout(r, ms));
async function speechText(p) {
  if (p.doc === null) return '';
  const tc = await (await getProxy(p)).getTextContent();
  return tc.items.map(it => (it.str || '') + (it.hasEOL ? ' ' : '')).join('').replace(/\s+/g, ' ').trim();
}
// Speech engines stop on very long utterances, so the text goes out in sentence-sized pieces.
function speechChunks(text) {
  const out = []; let cur = '';
  for (const s of text.match(/[^.!?;:]+[.!?;:]*\s*/g) || []) { if ((cur + s).length > 220 && cur) { out.push(cur.trim()); cur = ''; } cur += s; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// Sentences for the natural voice. Fragments shorter than a few words ("Fig. 2.", "Mr.") join the next sentence, a
// sentence too long for the model is cut at commas or spaces, and the first piece is kept short so speech starts soon.
function sentencesOf(text) {
  const raw = text.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g) || [];
  const joined = []; let cur = '';
  for (const s of raw) { cur += s; if (cur.trim().length >= 24) { joined.push(cur.trim()); cur = ''; } }
  if (cur.trim()) { if (joined.length && cur.trim().length < 24) joined[joined.length - 1] += ' ' + cur.trim(); else joined.push(cur.trim()); }
  const out = [];
  const cut = (s, max) => {
    while (s.length > max) {
      let at = Math.max(s.lastIndexOf(', ', max), s.lastIndexOf('; ', max), s.lastIndexOf(': ', max));
      if (at < max * 0.4) at = s.lastIndexOf(' ', max);
      if (at < max * 0.4) at = max;
      out.push(s.slice(0, at + 1).trim()); s = s.slice(at + 1).trim();
    }
    if (s) out.push(s);
  };
  joined.forEach((s, i) => cut(s, i === 0 ? 140 : 280));
  return out.filter(s => /[\p{L}\p{N}]/u.test(s));
}
// Which language a page is in, roughly: the script its letters are written in, then for Latin script the most frequent
// short words. Only English goes to the natural voice; everything else is read by a system voice for that language.
const STOPWORDS = {
  en: 'the and of to is in that it for with as was on are be this by not or have from at which but you were they',
  fr: 'le la les des et est une dans que pour qui pas sur au aux du ce il elle ne se sont avec nous vous être',
  de: 'der die das und ist nicht mit ein eine zu den von sich auf für dem des im auch es sie wird werden oder',
  es: 'el la los las y es que en por una con para del se al lo como pero más su sus este esta son',
  it: 'il di che è la per non una sono gli le del della con si da al nel anche questo come più',
  pt: 'o os as e é que em um uma para com não do da dos das por no na se mais como',
  nl: 'de het een en van is dat niet op te zijn met voor die er aan ook als bij',
};
const STOPSETS = Object.fromEntries(Object.entries(STOPWORDS).map(([k, v]) => [k, new Set(v.split(' '))]));
function textLanguage(text) {
  const sample = text.slice(0, 4000), letters = sample.match(/\p{L}/gu) || [];
  if (letters.length < 3) return 'en';
  const share = re => (sample.match(re) || []).length / letters.length;
  for (const [re, lang] of [[/\p{Script=Cyrillic}/gu, 'ru'], [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, 'ja'], [/\p{Script=Han}/gu, 'zh'], [/\p{Script=Hangul}/gu, 'ko'],
    [/\p{Script=Greek}/gu, 'el'], [/\p{Script=Arabic}/gu, 'ar'], [/\p{Script=Hebrew}/gu, 'he'], [/\p{Script=Devanagari}/gu, 'hi'], [/\p{Script=Thai}/gu, 'th']]) if (share(re) > 0.3) return lang;
  if (share(/\p{Script=Latin}/gu) < 0.5) return 'und';
  const words = sample.toLowerCase().match(/\p{L}+/gu) || [], score = {};
  for (const w of words) for (const [k, set] of Object.entries(STOPSETS)) if (set.has(w)) score[k] = (score[k] || 0) + 1;
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return !best || best[0] === 'en' || (score.en || 0) >= best[1] * 0.8 ? 'en' : best[0];
}

// The natural voice: Kokoro in one or two module workers. On a CPU two sentences generated side by side come out
// sooner than one sentence on twice the threads, so machines with six or more cores get two workers.
const kokoro = { workers: [], ready: null, abort: null, seq: 0, rr: 0, pending: new Map(), ctx: null, idle: null };
const KOKORO_AHEAD = 12;   // seconds of speech generated ahead of what is playing, at most
function kokoroPlan() {
  const cores = navigator.hardwareConcurrency || 2, iso = window.crossOriginIsolated === true;
  return cores >= 6 ? { workers: 2, threads: iso ? clamp(Math.floor(cores / 4), 1, 4) : 1 } : { workers: 1, threads: iso ? clamp(cores - 1, 1, 4) : 1 };
}
function kokoroShutdown(reason = 'The voice stopped.') {
  clearTimeout(kokoro.idle); kokoro.idle = null;
  kokoro.abort?.(new Error(reason)); kokoro.abort = null;   // a load still under way fails instead of waiting forever
  for (const w of kokoro.workers) w.terminate();
  for (const p of kokoro.pending.values()) p.rej(new Error(reason));
  kokoro.workers = []; kokoro.pending.clear(); kokoro.ready = null;
}
function kokoroStart() {
  clearTimeout(kokoro.idle); kokoro.idle = null;
  if (!kokoro.ready) {
    const plan = kokoroPlan();
    kokoro.workers = Array.from({ length: plan.workers }, () => new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module', name: 'voice' }));
    const aborted = new Promise((_, rej) => { kokoro.abort = rej; });
    kokoro.ready = Promise.race([aborted, Promise.all(kokoro.workers.map(w => new Promise((res, rej) => {
      w.onerror = e => { e.preventDefault?.(); rej(new Error(e.message || 'The voice could not start.')); kokoroShutdown(e.message || 'The voice stopped.'); };
      w.onmessage = ({ data: m }) => {
        if (m?.type === 'ready') res();
        else if (m?.type === 'error' && m.id === null) rej(new Error(m.message));
        else if (m?.type === 'audio' || m?.type === 'error') { const p = kokoro.pending.get(m.id); kokoro.pending.delete(m.id); if (m.type === 'audio') p?.res(m); else p?.rej(new Error(m.message)); }
      };
      w.postMessage({ type: 'load', threads: plan.threads });
    })))]).catch(e => { kokoroShutdown(e.message); throw e; });
  }
  return kokoro.ready;
}
function kokoroSay(text, voice, speed) {
  const id = ++kokoro.seq, w = kokoro.workers[kokoro.rr++ % kokoro.workers.length];
  if (!w) return Promise.reject(new Error('The voice stopped.'));
  return new Promise((res, rej) => { kokoro.pending.set(id, { res, rej }); w.postMessage({ type: 'speak', id, text, voice, speed }); });
}
// The voice picked in Preferences, if this build has it; Heart otherwise.
function kokoroVoice() { const v = lsGet('inkwell.kokoroVoice'), list = localModels.voice?.voices || []; return list.includes(v) ? v : list.includes('af_heart') ? 'af_heart' : list[0]; }
const voiceLabel = v => `${v.slice(3, 4).toUpperCase()}${v.slice(4)} (${v[0] === 'b' ? 'British' : 'American'} English, ${v[1] === 'm' ? 'male' : 'female'})`;
// Plays one generated sentence right after the ones already queued. Each start time is noted with its page, so the
// view can follow the voice from page to page.
function playSamples(samples, rate, page) {
  const ctx = kokoro.ctx, buf = ctx.createBuffer(1, samples.length, rate);
  buf.copyToChannel(samples, 0);
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
  const at = Math.max(ctx.currentTime + 0.05, speech.end);
  src.start(at); speech.end = at + buf.duration;
  speech.sources.add(src); src.onended = () => speech.sources.delete(src);
  speech.marks.push({ at, page });
}
// Waits while more than `secs` of speech is queued (the audio clock stands still while paused) or until it has all played.
async function untilQueued(token, secs) { while (token === speech.token && kokoro.ctx && speech.end - kokoro.ctx.currentTime > secs) await pause(120); }
// A sentence the model fails on (it happens with bare symbols or numbers) is skipped. If the voice itself stops, the
// error carries the sentences not yet played, for the system voice to read.
async function speakNatural(text, token, page) {
  const list = sentencesOf(text), voice = kokoroVoice(), speed = clamp(+prefs().rate || 1, 0.5, 2), inFlight = [];
  let next = 0, played = 0;
  const fill = () => { while (inFlight.length < kokoro.workers.length && next < list.length) { const p = kokoroSay(list[next++], voice, speed); p.catch(() => {}); inFlight.push(p); } };
  fill();
  while (inFlight.length) {
    let m = null;
    try { m = await inFlight.shift(); }
    catch (e) {
      if (token !== speech.token) return;
      if (!kokoro.workers.length) throw Object.assign(e, { rest: list.slice(played).join(' ') });
      console.warn('natural voice: skipped a sentence', e);
    }
    if (token !== speech.token) return;
    played++;
    if (!m) { fill(); continue; }
    playSamples(m.samples, m.rate, page);
    await untilQueued(token, KOKORO_AHEAD);
    if (token !== speech.token) return;
    fill();
  }
}
// Follows the natural voice: which page is being heard, and (reading to the end) shows it.
function followVoice() {
  if (!speech.on || !kokoro.ctx) return;
  const now = kokoro.ctx.currentTime; let page = -1;
  for (const m of speech.marks) if (m.at <= now + 0.01) page = m.page;
  if (page < 0 || page === speech.shown) return;
  speech.shown = page;
  $('#readStatus').textContent = `Reading page ${page + 1}`;
  if (speech.toEnd && page < S.pages.length) goToPage(page, { record: false });
}
// The system voice: one piece at a time, in a voice for the page's language. Resolves 'end' when the piece was read.
function speakSystem(text, token, lang) {
  return new Promise(res => {
    if (token !== speech.token) return res('stop');
    const u = new SpeechSynthesisUtterance(text), p = prefs(), voices = speechSynthesis.getVoices();
    const picked = voices.find(v => v.voiceURI === p.voice);
    const voice = picked && (lang === 'en' || picked.lang?.toLowerCase().startsWith(lang)) ? picked
      : lang === 'en' ? picked : voices.find(v => v.lang?.toLowerCase().startsWith(lang) && v.default) || voices.find(v => v.lang?.toLowerCase().startsWith(lang));
    if (voice) u.voice = voice;
    if (lang !== 'und') u.lang = lang;
    u.rate = p.rate; u.onend = () => { speech.utter = false; res('end'); }; u.onerror = () => { speech.utter = false; res('error'); };
    speech.utter = true;
    speechSynthesis.speak(u);
  });
}
async function readSystem(text, token, lang) {
  for (const c of speechChunks(text)) {
    for (;;) {
      while (speech.paused && token === speech.token) await pause(100);
      if (token !== speech.token) return;
      speech.cut = false;
      await speakSystem(c, token, lang);
      if (token !== speech.token) return;
      if (!speech.cut) break;   // paused in the middle of it: say it again on Resume
    }
  }
}
let toldOtherLanguage = false;
async function readAloud(toEnd) {
  if (!S.pages.length) return;
  stopReading();
  const token = speech.token, natural = naturalVoiceOk();
  if (!natural && !systemVoicesOk()) { toast('Read aloud needs a speech voice, and none is installed on this computer.', 'error'); return; }
  if (natural) { try { kokoro.ctx = new AudioCtx(); } catch (e) { console.warn('audio', e); } }   // now, inside the click or key press that asked
  const start = S.cur, list = toEnd ? S.pages.slice(start) : [S.pages[start]];
  Object.assign(speech, { on: true, paused: false, toEnd, end: 0, marks: [], shown: -1 });
  $('#readBar').hidden = false; $('#readPause').textContent = 'Pause'; $('#readStatus').textContent = 'Reading';
  if (natural) { speech.tick = setInterval(followVoice, 200); kokoroStart().catch(() => {}); }
  let naturalOk = natural && !!kokoro.ctx;
  for (const [k, p] of list.entries()) {
    if (token !== speech.token) return;
    const i = start + k;
    let text = '';
    try { text = await speechText(p); } catch { if (token === speech.token) stopReading(); return; }   // the document was closed
    if (token !== speech.token) return;
    if (!text) continue;
    const lang = textLanguage(text);
    if (naturalOk && lang === 'en') {
      try { await kokoroStart(); if (token !== speech.token) return; await speakNatural(text, token, i); continue; }
      catch (e) {
        if (token !== speech.token) return;
        console.warn('natural voice', e); naturalOk = false;
        if (typeof e?.rest === 'string') text = e.rest;   // what the natural voice had not read yet
        if (!systemVoicesOk()) { toast(`The natural voice could not start. ${e?.message || ''}`, 'error'); stopReading(); return; }
        toast('The natural voice could not start, so a system voice reads instead.');
      }
    }
    if (!systemVoicesOk()) {   // a page the natural voice does not read, and no system voice to read it
      if (!toldOtherLanguage) { toldOtherLanguage = true; toast('This page is not in English, and this computer has no other voice to read it.'); }
      continue;
    }
    if (naturalOk && !toldOtherLanguage) { toldOtherLanguage = true; toast('This page is not in English, so a system voice reads it.'); }
    await untilQueued(token, 0);   // the natural voice finishes first
    if (token !== speech.token) return;
    speech.marks = [];   // and stops leading the view
    if (toEnd) goToPage(i, { record: false });
    speech.shown = i; $('#readStatus').textContent = `Reading page ${i + 1}`;
    await readSystem(text, token, lang);
  }
  await untilQueued(token, 0);
  if (token === speech.token) stopReading();
}
function stopReading() {
  speech.token++; speech.on = false; speech.paused = false; $('#readBar').hidden = true;
  clearInterval(speech.tick); speech.tick = null;
  for (const s of speech.sources) { try { s.stop(); } catch { /* not started */ } }
  speech.sources.clear(); speech.marks = []; speech.end = 0;
  if (kokoro.ctx) { kokoro.ctx.close().catch(() => {}); kokoro.ctx = null; }
  if (kokoro.ready) { clearTimeout(kokoro.idle); kokoro.idle = setTimeout(() => kokoroShutdown(), 90000); }   // frees the model's memory after a while
  try { if (typeof speechSynthesis !== 'undefined') { speechSynthesis.resume(); speechSynthesis.cancel(); } } catch { /* no engine */ }
}
function pauseReading() {
  if (!speech.on || speech.paused) return;
  speech.paused = true; $('#readPause').textContent = 'Resume';
  kokoro.ctx?.suspend().catch(() => {});
  if (speech.utter) { speech.cut = true; try { speechSynthesis.cancel(); } catch { /* no engine */ } }
}
function resumeReading() {
  if (!speech.on || !speech.paused) return;
  speech.paused = false; $('#readPause').textContent = 'Pause';
  kokoro.ctx?.resume().catch(() => {});
}
$('#readStop').addEventListener('click', stopReading);
$('#readPause').addEventListener('click', () => (speech.paused ? resumeReading() : pauseReading()));
// Preferences rows: the natural voice, when this build has it.
function voicePrefRows() {
  if (!localModels.voice) return { nodes: [], save() {} };
  const s = h('select', { 'aria-label': 'Natural voice' }, ...localModels.voice.voices.map(v => h('option', { value: v, text: voiceLabel(v) })));
  s.value = kokoroVoice();
  return {
    nodes: [h('span', { text: 'Natural voice' }), s, h('span', {}), h('span', { class: 'note', text: 'Reads English. Other languages use the system voice below.' })],
    save: () => lsSet('inkwell.kokoroVoice', s.value),
  };
}

/* ---------- preferences ---------- */
const PREF_DEFAULTS = { theme: 'system', pageColors: 'normal', zoom: 'auto', unit: 'cm', ratio: 1, voice: '', rate: 1 };
const PAGE_COLORS = { normal: null, dark: { background: '#1E2028', foreground: '#E3E6ED' }, contrast: { background: '#000000', foreground: '#FFFFFF' }, yellow: { background: '#000000', foreground: '#FFE14D' } };
function prefs() { const v = lsGet('inkwell.prefs'); return { ...PREF_DEFAULTS, ...(v && typeof v === 'object' ? v : {}) }; }
function applyPrefs() {
  const p = prefs();
  if (p.theme === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = p.theme;
  syncTitleBar();
  const next = PAGE_COLORS[p.pageColors] || null;
  if (JSON.stringify(next) !== JSON.stringify(S.pageColors)) {
    S.pageColors = next;
    pagesEl.style.setProperty('--paper', next ? next.background : '');
    for (const v of views.values()) { v.dirty = true; v.rendered = null; }
    pump();
  }
}
async function showPreferences() {
  const p = prefs();
  const sel = (opts, value, label) => { const s = h('select', { 'aria-label': label }, ...opts.map(([v, t]) => h('option', { value: v, text: t }))); s.value = String(value); return s; };
  const name = h('input', { type: 'text', value: authorName(), maxlength: '80', 'aria-label': 'Your name' });
  const theme = sel([['system', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']], p.theme, 'Theme');
  const colors = sel([['normal', 'As in the document'], ['dark', 'Dark pages'], ['contrast', 'High contrast: white on black'], ['yellow', 'High contrast: yellow on black']], p.pageColors, 'Page colours');
  const layout = sel([['single', 'Single page'], ['continuous', 'Single page, scrolling'], ['two', 'Two pages'], ['two-continuous', 'Two pages, scrolling']], S.layout, 'Page layout');
  const zoom = sel([['auto', 'Automatic'], ['width', 'Fit width'], ['page', 'Fit page'], ['actual', 'Actual size']], p.zoom, 'Zoom');
  const unit = sel([['mm', 'mm'], ['cm', 'cm'], ['in', 'in'], ['pt', 'pt']], p.unit, 'Units');
  const ratio = h('input', { type: 'number', min: '0.0001', step: 'any', value: String(p.ratio), 'aria-label': 'Scale' });
  const voices = typeof speechSynthesis !== 'undefined' ? speechSynthesis.getVoices() : [];
  const voice = sel([['', 'The system default'], ...voices.map(v => [v.voiceURI, `${v.name} (${v.lang})`])], p.voice, 'Voice'); voice.disabled = !voices.length;
  const rate = h('input', { type: 'range', min: '0.5', max: '2', step: '0.1', value: String(p.rate), 'aria-label': 'Speed' });
  const fields = h('input', { type: 'checkbox' }); fields.checked = !viewer.classList.contains('no-field-hl');
  const ask = h('input', { type: 'checkbox' }); ask.checked = !lsGet('inkwell.overwriteOk');
  const row = (label, ctl) => [h('span', { text: label }), ctl];
  const voiceRows = voicePrefRows(), ocrRows = ocrPrefRows();   // the natural voice and text recognition (their own sections)
  const updateRows = updatePrefRows();   // the desktop app's startup check ("updates")
  const translateRows = translatePrefRows();   // the languages downloaded for translation ("translate")
  const v = await dialog({
    title: 'Preferences', size: '', body: h('div', { class: 'formgrid' },
      h('div', { class: 'label', text: 'Comments' }), ...row('Your name', name),
      h('div', { class: 'label', text: 'Appearance' }), ...row('Theme', theme), ...row('Page colours', colors),
      h('div', { class: 'label', text: 'Opening documents' }), ...row('Page layout', layout), ...row('Zoom', zoom),
      h('div', { class: 'label', text: 'Measuring' }), ...row('Units', unit), ...row('Scale', h('div', { class: 'inline' }, h('span', { text: '1 on the page =' }), ratio, h('span', { text: 'in reality' }))),
      h('div', { class: 'label', text: 'Read aloud' }), ...voiceRows.nodes, ...row('Voice', voice), ...row('Speed', rate), ...ocrRows.nodes, ...translateRows.nodes,
      h('div', { class: 'label', text: 'Forms and saving' }),
      h('label', { class: 'check', style: { gridColumn: '1 / -1' } }, fields, 'Highlight form fields'),
      h('label', { class: 'check', style: { gridColumn: '1 / -1' } }, ask, 'Ask before saving over the original file'),
      ...updateRows.nodes),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }],
  });
  if (v !== 'ok') return;
  voiceRows.save(); ocrRows.save(); updateRows.save();
  const r = parseFloat(ratio.value);
  lsSet('inkwell.prefs', { theme: theme.value, pageColors: colors.value, zoom: zoom.value, unit: unit.value, ratio: r > 0 && isFinite(r) ? r : 1, voice: voice.value, rate: +rate.value });
  if (name.value.trim()) { lsSet('inkwell.author', name.value.trim().slice(0, 80)); $('#commentAuthor').textContent = authorName(); }
  lsSet('inkwell.overwriteOk', !ask.checked);
  setFieldHighlight(fields.checked);
  if (layout.value !== S.layout) setLayout(layout.value);
  applyPrefs();
}

/* ---------- the More menu: view, document and app commands (the desktop app also has them in its menu bar) ---------- */
// A pop-up menu under `anchor`. o.align 'left' lines it up with the anchor's left edge; o.cls adds a class; o.onArrow
// takes Left and Right (a menu bar moves to the next menu). An item with `img` shows a picture, named by its label.
let closeOpenMenu = null, openMenuAnchor = null;
function popMenu(anchor, items, o = {}) {
  if (closeOpenMenu && openMenuAnchor === anchor) { closeOpenMenu(); return null; }   // its button again: close it
  closeOpenMenu?.(false);
  document.querySelector('.menu')?.remove();
  const menu = h('div', { class: 'menu' + (o.cls ? ' ' + o.cls : ''), role: 'menu' });
  const close = (refocus = true) => {
    menu.remove(); document.removeEventListener('pointerdown', outside, true); anchor.setAttribute('aria-expanded', 'false');
    if (closeOpenMenu === close) { closeOpenMenu = null; openMenuAnchor = null; }
    if (refocus) anchor.focus({ preventScroll: true });
  };
  const outside = e => { if (!menu.contains(e.target) && !anchor.contains(e.target)) close(); };
  for (const it of items) {
    if (it.sep) { menu.append(h('div', { class: 'menu-sep', role: 'separator' })); continue; }
    if (it.head) { menu.append(h('div', { class: 'menu-head', text: it.head })); continue; }
    const role = it.radio ? 'menuitemradio' : it.check ? 'menuitemcheckbox' : 'menuitem';
    const b = h('button', { class: 'menu-item', type: 'button', role, 'aria-disabled': it.disabled ? 'true' : null, ...(it.radio || it.check ? { 'aria-checked': String(!!it.on) } : {}) },
      h('span', { class: 'mk', 'aria-hidden': 'true', text: it.on ? (it.radio ? '●' : '✓') : '' }),
      it.img ? h('span', { class: 'ml' }, h('img', { class: 'mi-img', src: it.img, alt: it.label || '' })) : h('span', { class: 'ml', text: it.label }),
      it.keys ? h('span', { class: 'ms', text: it.keys }) : null);
    b.addEventListener('click', () => { if (it.disabled) return; close(); it.run(); });
    menu.append(b);
  }
  menu.addEventListener('keydown', e => {
    const list = $$('.menu-item', menu), i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus(); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && o.onArrow) { e.preventDefault(); close(false); o.onArrow(e.key === 'ArrowRight' ? 1 : -1); }
    else if (e.key === 'Tab') close();
  });
  document.body.append(menu);
  const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth;
  Object.assign(menu.style, { left: clamp(o.align === 'left' ? r.left : r.right - mw, 8, innerWidth - mw - 8) + 'px', top: r.bottom + 6 + 'px' });
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', outside, true);
  closeOpenMenu = close; openMenuAnchor = anchor;
  menu.querySelector('.menu-item')?.focus();
  return close;
}
function moreItems() {
  const has = S.pages.length > 0, lay = (id, label) => ({ label, radio: true, on: S.layout === id, disabled: !has, run: () => setLayout(id) });
  const opt = (label, cmd, keys, extra = {}) => ({ label, keys, disabled: !has && !extra.always, run: () => COMMANDS[cmd]?.(), ...extra });
  return [
    { head: 'Page layout' },
    lay('single', 'Single page'), lay('continuous', 'Single page, scrolling'), lay('two', 'Two pages'), lay('two-continuous', 'Two pages, scrolling'),
    { label: 'Show the cover page alone', check: true, on: S.cover, disabled: !has || !isTwo(), run: () => setCover(!S.cover) },
    { sep: true },
    opt('Rotate view clockwise', 'rotate-view-cw', 'Ctrl+Shift++'), opt('Rotate view counterclockwise', 'rotate-view-ccw', 'Ctrl+Shift+-'),
    opt('Full screen', 'full-screen', 'Ctrl+L'), opt('Read mode', 'read-mode', 'Ctrl+H'),
    opt('Previous view', 'prev-view', 'Alt+←', { disabled: !viewHist.back.length }), opt('Next view', 'next-view', 'Alt+→', { disabled: !viewHist.fwd.length }),
    ...EXTRA_MENU.flatMap(f => f()),
  ];
}
EXTRA_MENU.push(() => [
  { sep: true }, { head: 'Document' },
  { label: 'Document properties…', keys: 'Ctrl+D', disabled: !S.pages.length, run: showProperties },
  { label: 'Export the text…', disabled: !S.pages.length, run: exportText },
  { label: 'Export pages as images\u2026', disabled: !S.pages.length, run: exportImages },
  { label: 'Save a flattened copy…', disabled: !S.pages.length, run: saveFlattened },
  { label: 'Highlight form fields', check: true, on: !viewer.classList.contains('no-field-hl'), run: () => setFieldHighlight(viewer.classList.contains('no-field-hl')) },
]);
$('#btnMore').addEventListener('click', e => popMenu(e.currentTarget, moreItems()));

/* ================= the desktop app's title bar (Linux, Windows) ================= */
// The window has no system title bar: the top bar is the title bar. It drags the window, the system's own buttons
// are drawn over its right end in the page's colours (main.js, titleBarOverlay), and its menus are the native menu's
// items, which main.js sends and runs, so they stay one menu.
const ownTitleBar = !!native?.menuModel && !/Mac/.test(navigator.platform);
function syncTitleBar() {
  if (!document.documentElement.classList.contains('native-chrome') || !native?.titleBar) return;   // safe before the title bar is set up
  const cs = getComputedStyle(document.documentElement), color = cs.getPropertyValue('--chrome').trim(), symbolColor = cs.getPropertyValue('--text').trim();
  if (HEX.test(color) && HEX.test(symbolColor)) native.titleBar({ color, symbolColor }).catch(() => {});
}
if (ownTitleBar) {
  document.documentElement.classList.add('native-chrome');
  const bar = $('#menubar'), save = $('#btnSave');
  save.classList.remove('primary', 'hasl'); save.classList.add('icon', 'sm', 'quick-save');
  $('.topbar .file').append(save);   // Save sits by the file's name; Open and Print are in the File menu
  // a submenu becomes a heading and its items; separators never lead, trail or double up
  const flat = list => list.flatMap(it => it.sep ? [{ sep: true }] : it.items ? [{ sep: true }, { head: it.label }, ...flat(it.items), { sep: true }]
    : [{ label: it.label, keys: it.keys, disabled: it.disabled, radio: it.radio, check: it.check, on: it.on, run: () => native.menuPick(it.id).catch(err => toast(err.message, 'error')) }]);
  const tidy = list => list.filter((it, i, all) => !it.sep || (i > 0 && i < all.length - 1 && !all[i - 1].sep && !all[i + 1].head));
  const openTop = async btn => {
    let model; try { model = await native.menuModel(); } catch { return; }
    const m = model[+btn.dataset.i]; if (!m?.items) return;
    popMenu(btn, tidy(tidy(flat(m.items))), { align: 'left', cls: 'menubar-menu', onArrow: d => { const all = $$('button', bar), j = (all.indexOf(btn) + d + all.length) % all.length; openTop(all[j]); } });
  };
  native.menuModel().then(model => {
    bar.replaceChildren(...model.map((m, i) => {
      const b = h('button', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-i': String(i), text: m.label });
      b.addEventListener('click', () => { if (b.getAttribute('aria-expanded') === 'true') closeOpenMenu?.(); else openTop(b); });
      b.addEventListener('pointerenter', () => { if (document.querySelector('.menu.menubar-menu') && b.getAttribute('aria-expanded') !== 'true') openTop(b); });
      return b;
    }));
    bar.hidden = false;
  }).catch(() => { bar.hidden = true; });
  syncTitleBar();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncTitleBar);
}

/* ================= updates (desktop app) ================= */
// A newer release on GitHub is offered in a pop-up a few seconds after Inkwell opens (once a session, and only with
// Preferences > "Check for updates when Inkwell opens" on) and in File > Check for Updates. The main process asks
// GitHub, downloads and checks the file and installs it (electron/updater.js); this part only shows the steps.
// The web edition has no bridge for it and shows none of it.
const canUpdate = typeof native?.checkUpdate === 'function';
const updatesOnStart = () => lsGet('inkwell.checkUpdates') !== false;
let updSheet = null;   // the open Updates card
// Preferences rows (showPreferences): the startup check, in the desktop app only.
function updatePrefRows() {
  if (!canUpdate) return { nodes: [], save() {} };
  const box = h('input', { type: 'checkbox' }); box.checked = updatesOnStart();
  return {
    nodes: [h('div', { class: 'label', text: 'Updates' }),
      h('label', { class: 'check', style: { gridColumn: '1 / -1' } }, box, 'Check for updates when Inkwell opens'),
      h('span', { class: 'note', style: { gridColumn: '1 / -1' }, text: 'Inkwell asks GitHub whether there is a newer version. Nothing about you or your documents is sent.' })],
    save: () => lsSet('inkwell.checkUpdates', box.checked),
  };
}
const fmtMB = n => `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;
const fmtDay = iso => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : ''; };
const UPD_HOW = {
  deb: 'Your system asks for your password to install the package. Inkwell starts again when it is done.',
  appimage: 'The app file is replaced. Inkwell starts again when it is done.',
  windows: 'The installer opens and Inkwell closes. When the installer finishes, it starts the new version.',
};
// The Updates card: one dialog whose contents follow the steps. info is a check's answer; with it the card opens on
// "available" (the pop-up when Inkwell opens), without it on "checking" (File > Check for Updates).
function openUpdates(info = null) {
  if (!canUpdate || updSheet) return;
  const tid = nid('ut');
  const title = h('h2', { id: tid });
  const x = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Close', title: 'Close' }, icon('close'));
  const body = h('div', { class: 'upd-body' }), foot = h('div', { class: 'sheet-foot' });
  const live = h('div', { class: 'upd-live', role: 'status' });   // read out on each step; the progress itself is not
  const sheet = h('div', { class: 'sheet upd', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid }, h('div', { class: 'sheet-head' }, title, x), body, foot, live);
  const m = h('div', { class: 'modal' }, sheet);
  const me = updSheet = { state: '', info, closed: false };
  const busy = () => ['installing', 'done'].includes(me.state);
  // Escape, the backdrop, X, Later and Cancel all end here. A download stops; an install can't be called off, so its card stays.
  const onCancel = () => {
    if (busy()) { openModal(m, onCancel); return; }
    if (['downloading', 'verifying'].includes(me.state)) native.cancelUpdate();
    me.closed = true; updSheet = null; m.remove();
  };
  const shut = () => closeModal(m);
  m.addEventListener('pointerdown', e => { if (e.target === m) shut(); });
  x.addEventListener('click', shut);
  const btn = (label, primary, onclick) => h('button', { class: 'btn ' + (primary ? 'primary' : 'outline'), type: 'button', text: label, onclick });
  const bar = pct => {
    const fill = h('div', { class: 'upd-fill' });
    const b = h('div', { class: 'upd-bar' + (pct == null ? ' indet' : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-labelledby': tid }, fill);
    if (pct != null) { fill.style.width = pct + '%'; b.setAttribute('aria-valuenow', String(pct)); }
    return b;
  };
  me.render = (state, o = {}) => {
    me.state = state;
    const i = me.info || {};
    let head = '', said = '', kids = [], buttons = [];
    if (state === 'checking') {
      head = 'Checking for updates'; said = head;
      kids = [h('p', { text: 'Asking GitHub for the newest version of Inkwell PDF…' }), bar(null)];
      buttons = [btn('Cancel', false, shut)];
    } else if (state === 'current') {
      head = "You're up to date"; said = `${head}. Inkwell PDF ${i.current} is the newest version.`;
      kids = [h('p', { text: `Inkwell PDF ${i.current} is the newest version.` })];
      buttons = [btn('Close', true, shut)];
    } else if (state === 'available') {
      head = `Inkwell PDF ${i.latest} is available`; said = head;
      const day = fmtDay(i.publishedAt);
      kids = [
        h('div', { class: 'upd-versions' },
          h('div', {}, h('span', { class: 'label', text: 'Current version' }), h('span', { class: 'v', text: i.current })),
          h('div', { class: 'new' }, h('span', { class: 'label', text: 'New version' }), h('span', { class: 'v', text: i.latest }), day ? h('span', { class: 'when', text: day }) : null)),
        i.notes ? h('div', { class: 'label', text: "What's new" }) : null,
        i.notes ? h('div', { class: 'upd-notes', tabindex: '0', 'aria-label': 'Release notes', text: i.notes }) : null,
        o.note ? h('p', { class: 'upd-note', text: o.note }) : null,
        i.canInstall ? null : h('p', { text: i.manual || 'This copy of Inkwell can’t update itself. Download the new version from GitHub.' }),
      ];
      buttons = [btn('Later', false, shut), i.canInstall ? btn('Update now', true, () => updDownload(me))
        : btn('Open the download page', true, () => { window.open(i.url, '_blank', 'noopener,noreferrer'); shut(); })];
    } else if (state === 'downloading') {
      head = `Downloading Inkwell PDF ${i.latest}`; said = head;
      me.pct = h('span', { text: 'Starting…' }); me.mb = h('span', {});
      me.bar = bar(null);
      kids = [me.bar, h('div', { class: 'upd-meta' }, me.pct, me.mb)];
      buttons = [btn('Cancel', false, shut)];
    } else if (state === 'verifying') {
      head = 'Checking the download'; said = head;
      kids = [bar(null), h('p', { text: 'Comparing it with the checksum published with the release…' })];
      buttons = [btn('Cancel', false, shut)];
    } else if (state === 'installing') {
      head = `Installing Inkwell PDF ${i.latest}`; said = head;
      me.how = h('p', { text: o.waiting ? 'Waiting for your other windows: answer their question about unsaved changes.' : UPD_HOW[i.install] || '' });
      kids = [bar(null), me.how];
    } else if (state === 'done') {
      const win = o.how === 'windows';
      head = win ? 'The installer is running' : 'Update installed — restarting'; said = head;
      kids = [bar(100), h('div', { class: 'upd-meta' }, h('span', { class: 'upd-ok', text: win ? 'Downloaded and checked' : 'Update completed!' }), h('span', { text: '100%' })),
        h('p', { text: win ? 'Inkwell closes now. Follow the installer; it opens Inkwell PDF ' + i.latest + ' when it finishes.' : `Inkwell PDF ${i.latest} is installed. Inkwell starts again in a moment.` })];
    } else if (state === 'error') {
      head = { check: "Couldn't check for updates", download: "Couldn't download the update", install: "Couldn't install the update" }[o.step] || "Couldn't update";
      said = `${head}. ${o.message || ''}`;
      kids = [h('p', { class: 'upd-err', text: o.message || 'Something went wrong. Try again later.' })];
      const again = { check: () => updCheck(me), download: () => updDownload(me), install: () => updInstall(me) }[o.step] || (() => updCheck(me));
      buttons = [btn('Close', false, shut), btn('Try again', true, again)];
    }
    title.textContent = head; live.textContent = said;
    x.hidden = busy();
    body.replaceChildren(...kids.filter(Boolean));
    foot.replaceChildren(h('div', { class: 'spacer' }), ...buttons);
    foot.hidden = !buttons.length;
    // the element that had focus may be gone: focus moves to this step's main button, or to the card
    if (!sheet.contains(document.activeElement) || document.activeElement === sheet) ($('.btn.primary', foot) || $('.btn', foot) || (x.hidden ? null : x))?.focus();
    if (!sheet.contains(document.activeElement)) { sheet.tabIndex = -1; sheet.focus(); }
  };
  me.progress = p => {
    if (me.closed || !p) return;
    if (me.state === 'downloading' && p.phase === 'download') {
      const pct = p.total ? Math.min(100, Math.floor(p.received / p.total * 100)) : null;
      if (pct != null) {
        me.bar.classList.remove('indet'); me.bar.firstChild.style.width = pct + '%'; me.bar.setAttribute('aria-valuenow', String(pct));
        me.pct.textContent = pct + '%';
      }
      me.mb.textContent = p.total ? `${fmtMB(p.received)} of ${fmtMB(p.total)}` : fmtMB(p.received);
    } else if (me.state === 'downloading' && p.phase === 'verify') me.render('verifying');
    else if (me.state === 'installing' && me.how) {
      me.how.textContent = p.phase === 'waiting' ? 'Waiting for your other windows: answer their question about unsaved changes.' : UPD_HOW[me.info?.install] || '';
    }
  };
  document.body.append(m);
  openModal(m, onCancel);
  if (info) me.render('available'); else updCheck(me);
}
async function updCheck(me) {
  me.render('checking');
  let info;
  try { info = await native.checkUpdate(); } catch (e) { info = { error: e?.message || String(e) }; }
  if (me.closed) return;
  if (!info || info.error) { me.render('error', { step: 'check', message: info?.error }); return; }
  me.info = info;
  me.render(info.available ? 'available' : 'current');
}
async function updDownload(me) {
  me.render('downloading');
  let r;
  try { r = await native.downloadUpdate(); } catch (e) { r = { ok: false, reason: e?.message || String(e) }; }
  if (me.closed || r?.canceled) return;
  if (!r?.ok) { me.render('error', { step: 'download', message: r?.reason }); return; }
  await updInstall(me);
}
async function updInstall(me) {
  // This window's own unsaved changes first, with the question it asks when it closes: Inkwell restarts.
  if (S.dirty && !S.isSample) {
    const v = await dialog({
      title: `Save changes to ${S.fileName}?`, body: "Inkwell closes to install the update. If you don't save, your changes are lost.",
      buttons: [{ label: "Don't save", value: 'discard', danger: true }, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', primary: true }],
    });
    if (me.closed) return;
    if (!v || (v === 'save' && !(await savePdf()))) { me.render('available', { note: 'The update is downloaded. It installs when you choose Update now.' }); return; }
  }
  me.render('installing');
  let r;
  try { r = await native.installUpdate(); } catch (e) { r = { ok: false, reason: e?.message || String(e) }; }
  if (me.closed) return;
  if (r?.ok) me.render('done', { how: r.how });
  else if (r?.canceled) me.render('available', { note: r.reason });
  else me.render('error', { step: 'install', message: r?.reason });
}
// When Inkwell opens: quietly, so an error or "up to date" shows nothing. The card waits until nothing else is open.
async function updStartup() {
  let info;
  try { info = await native.checkUpdate({ startup: true }); } catch { return; }
  if (!info?.available || info.skipped) return;
  const t = setInterval(() => {
    if (modalStack.length || S.present || document.querySelector('.menu')) return;
    clearInterval(t);
    openUpdates(info);
  }, 500);
}
if (canUpdate) {
  native.onUpdateProgress(p => updSheet?.progress(p));
  // Another window is installing an update: this one closes the way it always does, asking about unsaved changes;
  // on Cancel it stays, and the update waits (main.js ignores this after a close).
  native.onCloseForUpdate?.(async () => { await requestClose(); native.keepOpenForUpdate?.(); });
  if (updatesOnStart()) setTimeout(updStartup, 3000);
}

/* ================= page rail ================= */
const thumbIO = new IntersectionObserver(entries => {
  for (const en of entries) if (en.isIntersecting) { thumbIO.unobserve(en.target); renderThumb(en.target.closest('.thumb')?.dataset.key).catch(() => { /* document closed meanwhile */ }); }
}, { root: thumbsEl, rootMargin: '400px 0px' });
const thumbKey = p => p.doc === null ? null : `${p.doc}:${p.index}:${totalRot(p)}`;
const narrow = () => window.innerWidth < 860;
function miniBtn(name, label, fn, disabled) { return h('button', { class: 'btn', type: 'button', 'aria-label': label, title: label, disabled: !!disabled, onclick: e => { e.stopPropagation(); fn(); } }, icon(name)); }
function buildThumbs() {
  thumbIO.disconnect(); thumbsEl.replaceChildren();
  const n = S.pages.length;
  S.pages.forEach((p, i) => {
    const vp1 = makeVP(p.view, totalRot(p), 1, p.userUnit);
    const face = h('button', { class: 'thumb-face', type: 'button', 'aria-label': `Go to page ${i + 1}`, onclick: () => { goToPage(i); if (narrow()) setSidebar(false); } });
    face.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
    const ck = thumbKey(p); const cached = ck && thumbCache.get(ck);
    if (cached) face.append(cached);
    const acts = h('div', { class: 'thumb-actions' },
      miniBtn('rotate', `Rotate page ${i + 1}`, () => rotatePage(p.key)),
      miniBtn('up', `Move page ${i + 1} up`, () => movePage(p.key, -1), i === 0),
      miniBtn('down', `Move page ${i + 1} down`, () => movePage(p.key, 1), i === n - 1),
      miniBtn('trash', `Delete page ${i + 1}`, () => deletePage(p.key), n === 1));
    thumbsEl.append(h('li', { class: 'thumb' + (i === S.cur ? ' current' : ''), 'data-key': p.key },
      h('div', { class: 'thumb-wrap' }, face, acts),
      h('span', { class: 'thumb-num', text: String(i + 1) })));
    if (ck && !cached) thumbIO.observe(face);
  });
}
async function renderThumb(key) {
  const p = key && pageByKey(key); if (!p || p.doc === null) return;
  const ck = thumbKey(p); if (thumbCache.has(ck)) return;
  const page = await getProxy(p);
  const rot = totalRot(p);
  const vp1 = page.getViewport({ scale: 1, rotation: rot });
  const vp = page.getViewport({ scale: (118 * Math.min(2, window.devicePixelRatio || 1)) / vp1.width, rotation: rot });
  const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  try { await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; } catch { return; }
  thumbCache.set(ck, c);
  const face = $$('.thumb', thumbsEl).find(x => x.dataset.key === key)?.querySelector('.thumb-face');
  const now = pageByKey(key);
  if (face && !face.firstChild && now && thumbKey(now) === ck) face.append(c);
}
function highlightThumb() {
  for (const li of thumbsEl.children) li.classList.toggle('current', li.dataset.key === S.pages[S.cur]?.key);
  const cur = thumbsEl.querySelector('.thumb.current');
  if (cur && !$('#sidebar').hidden) { const r = cur.getBoundingClientRect(), pr = thumbsEl.getBoundingClientRect(); if (r.top < pr.top || r.bottom > pr.bottom) cur.scrollIntoView({ block: 'nearest' }); }
}
function rotatePage(key) { commitStructure(() => { const p = pageByKey(key); p.rot = (p.rot + 90) % 360; }); }
function movePage(key, d) {
  const i = indexOfKey(key), j = i + d; if (j < 0 || j >= S.pages.length) return;
  commitStructure(() => { const arr = S.pages.slice(); [arr[i], arr[j]] = [arr[j], arr[i]]; S.pages = arr; });
  goToPage(j);   // follow the page that moved
}
function deletePage(key) {
  if (S.pages.length <= 1) return;
  const i = indexOfKey(key);
  commitStructure(() => { S.pages = S.pages.filter(p => p.key !== key); });
  toast(`Deleted page ${i + 1}. Undo brings it back.`);
}
function insertBlank() {
  if (!S.pages.length) return;
  const cur = S.pages[S.cur]; const vp1 = makeVP(cur.view, totalRot(cur), 1, cur.userUnit);
  const np = { key: nid('p'), doc: null, index: -1, view: [0, 0, r2(vp1.width), r2(vp1.height)], userUnit: 1, baseRot: 0, rot: 0, annots: [] };
  const at = S.cur + 1;
  commitStructure(() => { S.pages = [...S.pages.slice(0, at), np, ...S.pages.slice(at)]; });
  goToPage(at);
}
let sidebarUserOpened = false;
function setSidebar(open) { $('#sidebar').hidden = !open; $('#btnSidebar').setAttribute('aria-pressed', String(open)); if (open) highlightThumb(); }
$('#btnSidebar').addEventListener('click', () => {
  const open = $('#sidebar').hidden; sidebarUserOpened = open; setSidebar(open);
  if (S.fit && S.pages.length && !narrow()) setScale(fitScale(S.fit), S.fit);
});
$('#btnBlank').addEventListener('click', insertBlank);
$('#btnAppend').addEventListener('click', () => $('#appendInput').click());
window.addEventListener('resize', debounce(() => { if (narrow() && !$('#sidebar').hidden && !sidebarUserOpened) setSidebar(false); }, 150));
new ResizeObserver(debounce(() => {
  if (!S.fit || !S.pages.length) return;
  const s = fitScale(S.fit);
  if (Math.abs(s - S.scale) > 0.001) setScale(s, S.fit);   // e.g. a phone keyboard opening must not end text editing
}, 120)).observe(viewer);

/* ================= signature dialog ================= */
const sig = { tab: 'draw', strokes: [], color: '#1B1F2A', font: 0, uploadImg: null, uploadCanvas: null, onPick: null, padW: 0, padH: 0, mode: 'signature' };
const sigKey = () => sig.mode === 'initials' ? 'inkwell.initials' : 'inkwell.signatures';
const pad = $('#pad'), padCanvas = $('#padCanvas');
function setSigTab(tab) {
  sig.tab = tab;
  for (const b of $$('[role=tab]', $('#sigModal'))) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const s of $$('.sigpanel')) s.hidden = s.id !== 'panel-' + tab;
  if (tab === 'draw') requestAnimationFrame(sizePad);
  if (tab === 'type') { renderFontPick(); setTimeout(() => $('#sigName').focus(), 0); }
}
for (const b of $$('[role=tab]', $('#sigModal'))) b.addEventListener('click', () => setSigTab(b.dataset.tab));
function buildInkPick() {
  const wrap = $('#inkPick'); wrap.replaceChildren();
  for (const [hex, name] of INK.slice(0, 3)) wrap.append(h('button', { class: 'sw', type: 'button', role: 'radio', 'aria-checked': String(hex === sig.color), 'aria-label': name + ' ink', title: name, style: { background: hex }, onclick: () => { sig.color = hex; buildInkPick(); drawPad(); renderFontPick(); } }));
}
function sizePad() {
  const r = pad.getBoundingClientRect(); if (!r.width) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  padCanvas.width = Math.round(r.width * dpr); padCanvas.height = Math.round(r.height * dpr);
  sig.padW = r.width; sig.padH = r.height; drawPad();
}
function drawStrokes(ctx, strokes, k, color, width) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width * k;
  for (const st of strokes) {
    if (st.length === 1) { ctx.beginPath(); ctx.arc(st[0][0] * k, st[0][1] * k, width * k / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.beginPath(); ctx.moveTo(st[0][0] * k, st[0][1] * k);
    for (let i = 1; i < st.length - 1; i++) { const mx = (st[i][0] + st[i + 1][0]) / 2, my = (st[i][1] + st[i + 1][1]) / 2; ctx.quadraticCurveTo(st[i][0] * k, st[i][1] * k, mx * k, my * k); }
    const l = st[st.length - 1]; ctx.lineTo(l[0] * k, l[1] * k); ctx.stroke();
  }
}
function drawPad() {
  const ctx = padCanvas.getContext('2d'); ctx.clearRect(0, 0, padCanvas.width, padCanvas.height);
  drawStrokes(ctx, sig.strokes, padCanvas.width / (sig.padW || 1), sig.color, 2.6);
  $('#padHint').hidden = sig.strokes.length > 0;
}
padCanvas.addEventListener('pointerdown', e => {
  e.preventDefault();
  try { padCanvas.setPointerCapture(e.pointerId); } catch { /* optional */ }
  const r = padCanvas.getBoundingClientRect(); const st = [[e.clientX - r.left, e.clientY - r.top]]; sig.strokes.push(st); drawPad();
  const move = ev => { const list = ev.getCoalescedEvents?.() || []; for (const ce of (list.length ? list : [ev])) st.push([ce.clientX - r.left, ce.clientY - r.top]); drawPad(); };
  const up = () => { padCanvas.removeEventListener('pointermove', move); padCanvas.removeEventListener('pointerup', up); padCanvas.removeEventListener('pointercancel', up); };
  padCanvas.addEventListener('pointermove', move); padCanvas.addEventListener('pointerup', up); padCanvas.addEventListener('pointercancel', up);
});
$('#padClear').addEventListener('click', () => { sig.strokes = []; drawPad(); });
function renderFontPick() {
  const name = $('#sigName').value.trim() || 'Your name';
  const wrap = $('#fontPick'); wrap.replaceChildren();
  SIG_FONTS.forEach((f, i) => wrap.append(h('button', { type: 'button', 'aria-pressed': String(i === sig.font), 'aria-label': 'Signature style ' + (i + 1), style: { fontFamily: `"${f.name}", cursive`, fontSize: 30 * f.k + 'px', color: sig.color }, text: name, onclick: () => { sig.font = i; renderFontPick(); } })));
}
$('#sigName').addEventListener('input', renderFontPick);
$('#sigName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); useSignature(); } });
$('#sigFile').addEventListener('change', async () => {
  const f = $('#sigFile').files[0]; $('#sigFile').value = ''; if (!f) return;
  try { sig.uploadImg = await loadImg(await readDataUrl(f)); processUpload(); }
  catch (e) { toast(e.message, 'error'); }
});
$('#sigKnockout').addEventListener('change', () => { if (sig.uploadImg) processUpload(); });
function processUpload() {
  const img = sig.uploadImg; const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, c.width, c.height);
  if ($('#sigKnockout').checked) {
    const id = ctx.getImageData(0, 0, c.width, c.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; const m = lum >= 232 ? 0 : lum <= 172 ? 1 : (232 - lum) / 60; d[i + 3] = Math.round(d[i + 3] * m); }
    ctx.putImageData(id, 0, 0);
  }
  sig.uploadCanvas = c;
  $('#uploadText').replaceChildren(h('img', { src: c.toDataURL('image/png'), alt: 'Uploaded signature preview' }));
}
function trimCanvas(c, padPx) {
  const ctx = c.getContext('2d'); const w = c.width, hh = c.height; const d = ctx.getImageData(0, 0, w, hh).data;
  let x0 = w, y0 = hh, x1 = -1, y1 = -1;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - padPx); y0 = Math.max(0, y0 - padPx); x1 = Math.min(w - 1, x1 + padPx); y1 = Math.min(hh - 1, y1 + padPx);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { src: out.toDataURL('image/png'), w: out.width, h: out.height };
}
async function makeSignature() {
  if (sig.tab === 'draw') {
    if (!sig.strokes.length) return null;
    const k = 3; const c = document.createElement('canvas'); c.width = Math.round(sig.padW * k); c.height = Math.round(sig.padH * k);
    drawStrokes(c.getContext('2d'), sig.strokes, k, sig.color, 2.6); return trimCanvas(c, 10);
  }
  if (sig.tab === 'type') {
    const text = $('#sigName').value.trim(); if (!text) return null;
    const f = SIG_FONTS[sig.font]; const px = Math.round(110 * f.k);
    try { await document.fonts.load(`${px}px "${f.name}"`); } catch { /* falls back to cursive */ }
    const c = document.createElement('canvas'); let ctx = c.getContext('2d'); const font = `${px}px "${f.name}", cursive`;
    ctx.font = font; const w = Math.ceil(ctx.measureText(text).width + px * 1.2);
    c.width = Math.min(w, 6000); c.height = Math.ceil(px * 2.6); ctx = c.getContext('2d');
    ctx.font = font; ctx.fillStyle = sig.color; ctx.textBaseline = 'alphabetic'; ctx.fillText(text, px * 0.6, px * 1.6);
    return trimCanvas(c, 8);
  }
  return sig.uploadCanvas ? trimCanvas(sig.uploadCanvas, 6) : null;
}
const okDim = n => Number.isFinite(n) && n > 0 && n < 20000;
function savedSigs(key = sigKey()) { const v = lsGet(key); return Array.isArray(v) ? v.filter(x => x && typeof x.src === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(x.src) && okDim(x.w) && okDim(x.h)) : []; }
function renderSaved() {
  const list = savedSigs(); $('#savedWrap').hidden = !list.length;
  const wrap = $('#savedSigs'); wrap.replaceChildren();
  list.forEach((s, i) => wrap.append(h('div', { class: 'saved-item' },
    h('button', { class: 'use', type: 'button', 'aria-label': `Use saved signature ${i + 1}`, onclick: () => pickSignature(s) }, h('img', { src: s.src, alt: '' })),
    h('button', { class: 'btn rm', type: 'button', 'aria-label': `Forget saved signature ${i + 1}`, title: 'Forget', onclick: () => { lsSet(sigKey(), list.filter((_, j) => j !== i)); renderSaved(); } }, icon('close')))));
}
function openSignature(onPick, mode = 'signature') {
  if (!S.pages.length) return;
  endTransientEdits();
  sig.onPick = onPick || null;
  if (sig.mode !== mode) { sig.mode = mode; sig.strokes = []; drawPad?.(); }
  $('#sigTitle').textContent = mode === 'initials' ? 'Add your initials' : 'Add your signature';
  $('#sigName').placeholder = mode === 'initials' ? 'Type your initials' : 'Type your full name';
  renderSaved(); buildInkPick(); setSigTab(sig.tab);
  openModal($('#sigModal'), () => { sig.onPick = null; });
  requestAnimationFrame(sizePad);
}
function pickSignature(res) {
  closeModal($('#sigModal'), true);
  const cb = sig.onPick; sig.onPick = null;
  if (cb) cb(res);
  else if (sig.mode === 'initials') startPlacement({ kind: 'image', src: res.src, ar: res.w / res.h, wPt: 54, label: 'initials' });
  else startPlacement({ kind: 'image', src: res.src, ar: res.w / res.h, wPt: 150, label: 'signature' });
}
async function useSignature() {
  const res = await makeSignature();
  if (!res) { toast(sig.tab === 'draw' ? 'Draw your signature first.' : sig.tab === 'type' ? 'Type your name first.' : 'Choose an image first.', 'error'); return; }
  if ($('#sigRemember').checked) {
    const list = savedSigs().filter(s => s.src !== res.src); list.unshift(res);
    if (!lsSet(sigKey(), list.slice(0, 4))) toast('This browser would not store the signature. It is still placed on the page.');
  }
  pickSignature(res);
}
$('#sigUse').addEventListener('click', useSignature);
// Sign and Initials: with some kept on this device, a press offers them straight away (a click places one); the
// signature window is one item further.
function signMenu(anchor, mode) {
  const list = savedSigs(mode === 'initials' ? 'inkwell.initials' : 'inkwell.signatures');
  if (!list.length) { openSignature(null, mode); return; }
  const what = mode === 'initials' ? 'initials' : 'signature', wPt = mode === 'initials' ? 54 : 150;
  popMenu(anchor, [
    { head: mode === 'initials' ? 'Your initials' : 'Your signatures' },
    ...list.map((s, i) => ({ img: s.src, label: `Saved ${what} ${i + 1}`, run: () => startPlacement({ kind: 'image', src: s.src, ar: s.w / s.h, wPt, label: what }) })),
    { sep: true },
    { label: mode === 'initials' ? 'New initials…' : 'New signature…', run: () => openSignature(null, mode) },
  ], { align: 'left', cls: 'sig-menu' });
}
$('#btnSign').addEventListener('click', () => placing('signature') ? setTool('select') : signMenu($('#btnSign'), 'signature'));

/* ================= building the output PDF ================= */
class UserError extends Error {}
async function formBytes(d) { const doc = S.docs[d]; return doc.pdf.annotationStorage.size > 0 ? await doc.pdf.saveDocument() : doc.bytes; }
function materialize(node) {
  for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    const name = PDFName.of(k);
    if (node.get(name) === undefined) { const v = node.getInheritableAttribute(name); if (v !== undefined) node.set(name, v); }
  }
}
const rasterFont = (a, px) => `${a.italic ? 'italic ' : ''}${a.bold ? '700 ' : ''}${px}px ${FONT_CSS[a.font] || FONT_CSS.helv}`;
let measureG = null;
// Text widths at size 1 as rasterText draws them, for laying out a line it will draw.
function rasterMeasure(a) {
  const g = measureG || (measureG = document.createElement('canvas').getContext('2d')), font = rasterFont(a, 100);
  return t => { g.font = font; return g.measureText(t).width / 100; };
}
function rasterText(a) {
  const k = 4, lines = a.text.split('\n'), fs = a.size * k;
  const c = document.createElement('canvas'); let ctx = c.getContext('2d'); const font = rasterFont(a, fs);
  ctx.font = font; const w = Math.max(...lines.map(l => ctx.measureText(l).width), 1);
  c.width = Math.ceil(w); c.height = Math.ceil(lines.length * fs * 1.2); ctx = c.getContext('2d');
  ctx.font = font; ctx.fillStyle = a.color; ctx.textBaseline = 'alphabetic';
  lines.forEach((l, i) => ctx.fillText(l, 0, (BASELINE[a.font] + 1.2 * i) * fs));
  return { src: c.toDataURL('image/png'), w: c.width / k, h: c.height / k };
}
async function drawImageAnnot(doc, pg, p, a, cache) {
  let img = cache.imgs.get(a.src);
  if (!img) { const bytes = dataUrlBytes(a.src); img = a.src.startsWith('data:image/png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); cache.imgs.set(a.src, img); }
  const vpR = makeVP(p.view, a.rot || 0, 1);   // user units, the same units as a.w / a.h
  const [ax, ay] = vpR.toView(a.x, a.y);
  const [x, y] = vpR.toPdf(ax, ay + a.h);   // bottom-left corner as seen when it was placed
  pg.drawImage(img, { x, y, width: a.w, height: a.h, rotate: degrees(a.rot || 0) });
}
async function drawAnnot(doc, pg, p, a, cache) {
  if (a.type === 'textedit' && a.v === 2) {
    await drawEditedText2(doc, pg, p, a, cache);
  } else if (a.type === 'textedit') {
    await drawEditedText(doc, pg, p, a, cache);
  } else if (a.type === 'box' && MARKS.has(a.kind)) {
    const h0 = a.y1 - a.y0, { d, fill } = markPath(a.kind, [a.x0, -a.y1], [a.x1, -a.y0], h0 * 0.12);
    pg.drawSvgPath(d, { x: 0, y: 0, borderColor: toRgb(a.stroke), borderWidth: Math.max(0.6, h0 * 0.12), borderLineCap: LineCapStyle.Round, ...(fill ? { color: toRgb(a.stroke) } : {}) });
  } else if (a.type === 'box' && a.kind === 'redact') {
    // a mark waiting for Apply redactions: nothing is written, so nothing looks redacted that is not
  } else if (a.type === 'box' && a.kind === 'field') {
    addFormField(doc, pg, a);
  } else if (a.type === 'box' && a.kind === 'link') {
    addLinkAnnot(doc, pg, a);
  } else if (a.type === 'box') {
    const o = { x: a.x0, y: a.y0, width: a.x1 - a.x0, height: a.y1 - a.y0 };
    if (a.fill) { o.color = toRgb(a.fill); o.opacity = a.opacity ?? 1; }
    if (a.stroke) { o.borderColor = toRgb(a.stroke); o.borderWidth = a.sw; o.borderOpacity = a.opacity ?? 1; }
    if (a.blend === 'multiply') o.blendMode = BlendMode.Multiply;
    pg.drawRectangle(o);
  } else if (a.type === 'ink') {
    const d = a.pts.map((pt, i) => `${i ? 'L' : 'M'}${pt[0].toFixed(2)} ${(-pt[1]).toFixed(2)}`).join(' ') + (a.pts.length === 1 ? ' l0.01 0' : '');
    pg.drawSvgPath(d, { x: 0, y: 0, borderColor: toRgb(a.color), borderWidth: a.width, borderOpacity: a.opacity ?? 1, borderLineCap: LineCapStyle.Round });
  } else if (a.type === 'text') {
    const fontKey = FONT_CSS[a.font] ? a.font : 'helv';
    if (!cache.fonts[fontKey]) cache.fonts[fontKey] = await doc.embedFont({ helv: StandardFonts.Helvetica, times: StandardFonts.TimesRoman, cour: StandardFonts.Courier }[fontKey]);
    const font = cache.fonts[fontKey];
    const lines = a.text.replace(/\t/g, '    ').split('\n');
    let encodable = true;
    try { for (const l of lines) font.encodeText(l); } catch { encodable = false; }
    if (encodable) {
      const vpR = makeVP(p.view, a.rot || 0, 1);   // user units, the same units as a.size
      const [ax, ay] = vpR.toView(a.x, a.y);
      lines.forEach((line, i) => {
        if (!line) return;
        const [x, y] = vpR.toPdf(ax, ay + (BASELINE[fontKey] + 1.2 * i) * a.size);
        pg.drawText(line, { x, y, size: a.size, font, color: toRgb(a.color), rotate: degrees(a.rot || 0) });
      });
    } else {
      const r = rasterText({ ...a, font: fontKey });   // characters the standard PDF fonts cannot encode
      await drawImageAnnot(doc, pg, p, { ...a, src: r.src, w: r.w, h: r.h }, cache);
    }
  } else if (a.type === 'image') {
    await drawImageAnnot(doc, pg, p, a, cache);
  }
}
/* ---------- comments as real annotations ---------- */
const hexArr = hex => { const c = toRgb(hex); return [r2(c.red * 1000) / 1000, r2(c.green * 1000) / 1000, r2(c.blue * 1000) / 1000]; };
const pdfDate = iso => { const d = new Date(iso); return PDFString.fromDate(isNaN(d) ? new Date() : d); };
const SUBTYPE = { highlight: 'Highlight', underline: 'Underline', strikeout: 'StrikeOut', squiggly: 'Squiggly' };
// The annotation's rectangle in page space: its geometry plus room for the stroke (and an arrowhead or cloud bumps).
function commentRect(a, p) {
  let pts, pad = 1;
  if (a.type === 'markup') pts = a.quads.flatMap(quadPts);
  else if (a.type === 'box') { pts = [[a.x0, a.y0], [a.x1, a.y1]]; pad = 0; }
  else if (a.type === 'textbox') { const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = vpR.toView(a.x, a.y); pts = [[0, 0], [a.w, 0], [a.w, a.h], [0, a.h]].map(([x, y]) => vpR.toPdf(ax + x, ay + y)); if (a.callout) pts.push([a.callout.x, a.callout.y]); pad = a.callout ? 9 : 1; }
  else if (a.type === 'note' || a.type === 'reply') {
    const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = a.type === 'note' ? vpR.toView(a.x, a.y) : [0, 0];
    if (a.type === 'reply') return a.rect;
    const q0 = vpR.toPdf(ax, ay), q1 = vpR.toPdf(ax + 20, ay + 20);
    return [Math.min(q0[0], q1[0]), Math.min(q0[1], q1[1]), Math.max(q0[0], q1[0]), Math.max(q0[1], q1[1])];
  } else if (a.type === 'image') { const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = vpR.toView(a.x, a.y); pts = [vpR.toPdf(ax, ay), vpR.toPdf(ax + a.w, ay + a.h)]; pad = 0; }
  else { pts = a.pts; pad = (a.width || 1) / 2 + 1 + (a.arrow ? Math.max(7, a.width * 4.5) : 0) + (a.cloud ? 11 : 0) + (a.measure ? 40 : 0); }
  const b = boundsOf(pts);
  return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad].map(r2);
}
// Draws the item's appearance onto page `sp` of the scratch document, offset so the rectangle's corner is (0, 0).
async function drawAppearance(sdoc, sp, a, p, rect, cache) {
  const [ox, oy] = rect, T = ([x, y]) => [x - ox, -(y - oy)];   // page space -> the SVG-style space drawSvgPath takes
  const svgOpts = extra => ({ x: 0, y: 0, ...extra });
  if (a.type === 'markup') {
    for (const q of a.quads) {
      const P = quadPts(q);
      if (a.sub === 'highlight') { sp.drawSvgPath(pathOf([P[0], P[1], P[3], P[2]].map(T), true), svgOpts({ color: toRgb(a.color), blendMode: BlendMode.Multiply })); continue; }
      const [p0, p1, w] = markupLine(a.sub, P);
      const d = a.sub === 'squiggly' ? pathOf(squigglePts(p0, p1, w * 0.9).map(T)) : pathOf([p0, p1].map(T));
      sp.drawSvgPath(d, svgOpts({ borderColor: toRgb(a.color), borderWidth: w, borderLineCap: LineCapStyle.Round }));
    }
  } else if (a.type === 'box') {
    const sw = a.sw, w = a.x1 - a.x0, hh = a.y1 - a.y0;
    const o = { borderColor: toRgb(a.stroke), borderWidth: sw, borderOpacity: a.opacity ?? 1, ...(a.fill ? { color: toRgb(a.fill) } : {}) };
    if (a.kind === 'oval') sp.drawEllipse({ x: w / 2, y: hh / 2, xScale: Math.max(0.5, w / 2 - sw / 2), yScale: Math.max(0.5, hh / 2 - sw / 2), ...o });
    else sp.drawRectangle({ x: sw / 2, y: sw / 2, width: Math.max(0.5, w - sw), height: Math.max(0.5, hh - sw), ...o });
  } else if (a.type === 'ink' || a.type === 'line' || a.type === 'poly') {
    const P = a.pts.map(T);
    let d;
    if (a.type === 'ink') d = pathOf(P) + (P.length === 1 ? ' l0.01 0' : '');
    else if (a.type === 'line') d = pathOf(P) + (a.arrow ? ' ' + pathOf(arrowHead(P[0], P[1], a.width)) : '');
    else d = a.cloud ? cloudPath(P, 10) : pathOf(P, a.closed);
    if (a.measure && a.type === 'line') d += ' ' + measureTicks(P[0], P[1], 5).map(t => pathOf(t)).join(' ');
    sp.drawSvgPath(d, svgOpts({ borderColor: toRgb(a.color), borderWidth: a.width, borderOpacity: a.opacity ?? 1, borderLineCap: LineCapStyle.Round, ...(a.fill ? { color: toRgb(a.fill) } : {}) }));
    if (a.measure) {
      if (!cache.fonts.helvB) cache.fonts.helvB = await sdoc.embedFont(StandardFonts.HelveticaBold);
      const label = measureLabel(a, p), size = 9, f = cache.fonts.helvB, tw = f.widthOfTextAtSize(label, size);
      const [lx, ly] = labelAt(a, a.pts.map(q => [q[0], -q[1]]));   // the same spot as on screen, in page space
      sp.drawText(label, { x: lx - ox - tw / 2, y: -ly - oy + 2, size, font: f, color: toRgb(a.color) });
    }
  } else if (a.type === 'image') {
    let img = cache.imgs.get(a.src);
    if (!img) { const bytes = dataUrlBytes(a.src); img = a.src.startsWith('data:image/png') ? await sdoc.embedPng(bytes) : await sdoc.embedJpg(bytes); cache.imgs.set(a.src, img); }
    const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = vpR.toView(a.x, a.y), [x, y] = vpR.toPdf(ax, ay + a.h);
    sp.drawImage(img, { x: x - ox, y: y - oy, width: a.w, height: a.h, rotate: degrees(a.rot || 0) });
  } else if (a.type === 'textbox') {
    await drawTextboxAppearance(sdoc, sp, a, p, rect, cache);
  }
}
function annotDict(ctx, a, rect, apRef, pageRef, p) {
  const base = {
    Type: 'Annot', Rect: rect, P: pageRef, F: 4, NM: PDFString.of(a.id), T: PDFHexString.fromText(a.author || authorName()),
    M: pdfDate(a.modified || a.created), CreationDate: pdfDate(a.created || a.modified), Contents: PDFHexString.fromText(a.measure ? [measureLabel(a, p), a.comment].filter(Boolean).join(' \u2014 ') : a[commentField(a)] || ''),
  };
  if (apRef) base.AP = ctx.obj({ N: apRef });
  const bs = w => ctx.obj({ W: r2(w), S: 'S' });
  switch (a.type) {
    case 'markup': return ctx.obj({ ...base, Subtype: SUBTYPE[a.sub], QuadPoints: a.quads.flat(), C: hexArr(a.color), CA: 1 });
    case 'box': return ctx.obj({ ...base, Subtype: a.kind === 'oval' ? 'Circle' : 'Square', C: hexArr(a.stroke), BS: bs(a.sw), CA: a.opacity ?? 1, ...(a.fill ? { IC: hexArr(a.fill) } : {}) });
    case 'ink': return ctx.obj({ ...base, Subtype: 'Ink', InkList: [a.pts.flat()], C: hexArr(a.color), BS: bs(a.width), CA: a.opacity ?? 1 });
    case 'line': return ctx.obj({ ...base, Subtype: 'Line', L: a.pts.flat(), LE: [PDFName.of('None'), PDFName.of(a.arrow ? 'OpenArrow' : 'None')], C: hexArr(a.color), BS: bs(a.width), ...(a.measure ? measureEntries(ctx, a, p) : {}) });
    case 'poly': return ctx.obj({ ...base, Subtype: a.closed ? 'Polygon' : 'PolyLine', Vertices: a.pts.flat(), C: hexArr(a.color), BS: bs(a.width), ...(a.cloud ? { BE: ctx.obj({ S: 'C', I: 1 }) } : {}), ...(a.measure ? measureEntries(ctx, a, p) : {}) });
    case 'image': return ctx.obj({ ...base, Subtype: 'Stamp', Name: PDFName.of(a.stampName || 'Draft') });
    case 'textbox': return ctx.obj({ ...base, Subtype: 'FreeText', Contents: PDFHexString.fromText(a.text || ''), DA: PDFString.of(`/Helv ${a.size} Tf ${hexArr(a.color).join(' ')} rg`), Q: 0, C: a.fill ? hexArr(a.fill) : [], BS: bs(a.border ? 1 : 0), ...(a.callout ? { IT: 'FreeTextCallout', CL: calloutLine(a, p), LE: 'OpenArrow' } : {}) });
    case 'note': return ctx.obj({ ...base, Subtype: 'Text', Name: 'Comment', C: [1, 0.84, 0.29], F: 28, Open: false });
  }
  return null;
}
function replyDict(ctx, r, rect, parentRef, pageRef) {
  return ctx.obj({
    Type: 'Annot', Subtype: 'Text', Rect: rect, P: pageRef, F: 28, NM: PDFString.of(r.id), T: PDFHexString.fromText(r.author || authorName()),
    Contents: PDFHexString.fromText(r.text || ''), M: pdfDate(r.date), CreationDate: pdfDate(r.date), Name: 'Comment', Open: false,
    ...(parentRef ? { IRT: parentRef, RT: 'R' } : {}),
  });
}
// pdf.js names an annotation after its object reference: "12R" or "12R3" (number, then generation if not 0).
function refFromPdfjsId(id) { const m = /^(\d+)R(\d*)$/.exec(String(id || '')); return m ? PDFRef.of(+m[1], m[2] ? +m[2] : 0) : null; }
// Writes the comment-type items as real PDF annotations. Each appearance is drawn with pdf-lib on its own page of a
// scratch document; the pages are then embedded as form XObjects and used as the annotations' normal appearance.
async function writeComments(doc, items) {   // (items: the page's comment-type items, each { pg, p, a })
  if (!items.length) return;
  const ctx = doc.context, drawn = items.filter(it => it.a.type !== 'note' && it.a.type !== 'reply');
  const rects = new Map(items.map(it => [it, commentRect(it.a, it.p)]));
  const apRefs = new Map();
  if (drawn.length) {
    const sdoc = await PDFDocument.create(), scache = { fonts: {}, imgs: new Map() };
    for (const it of drawn) {
      const r = rects.get(it), sp = sdoc.addPage([Math.max(1, r[2] - r[0]), Math.max(1, r[3] - r[1])]);
      await drawAppearance(sdoc, sp, it.a, it.p, r, scache);
    }
    const embedded = await doc.embedPdf(await sdoc.save(), drawn.map((_, i) => i));
    drawn.forEach((it, i) => apRefs.set(it, embedded[i].ref));
  }
  for (const it of items) {
    if (it.a.type === 'reply') continue;
    const rect = rects.get(it), ref = ctx.register(annotDict(ctx, it.a, rect, apRefs.get(it), it.pg.ref, it.p));
    it.pg.node.addAnnot(ref);
    for (const r of it.a.replies || []) it.pg.node.addAnnot(ctx.register(replyDict(ctx, r, rect, ref, it.pg.ref)));
  }
  // replies to comments that were already in the file: point at the original only while it is the same object
  for (const it of items) {
    if (it.a.type !== 'reply') continue;
    const parent = it.p.doc === 0 ? refFromPdfjsId(it.a.parent) : null;
    it.pg.node.addAnnot(ctx.register(replyDict(ctx, { ...it.a, date: it.a.created }, it.a.rect, parent && ctx.lookup(parent) ? parent : null, it.pg.ref)));
  }
}
// Measurement annotations: the scale and units as a /Measure dictionary, and the value as the comment text.
function measureEntries(ctx, a, p) {
  const u = a.measure.unit, k = UNIT_PER_PT[u] * a.measure.ratio * (p?.userUnit || 1), fmt = (unit, c) => ctx.obj({ Type: 'NumberFormat', U: PDFString.of(unit), C: c, D: 100 });
  return {
    IT: a.type === 'line' ? 'LineDimension' : a.closed ? 'PolygonDimension' : 'PolyLineDimension',
    Measure: ctx.obj({ Type: 'Measure', Subtype: 'RL', R: PDFString.of(`1 ${u} = ${a.measure.ratio} ${u}`), X: [fmt(u, k)], D: [fmt(u, 1)], A: [fmt('sq ' + u, 1)] }),
  };
}
// A text box: frame, wrapped text and, for a callout, a leader line with an arrowhead at the point it names.
async function drawTextboxAppearance(sdoc, sp, a, p, rect, cache) {
  const fontKey = FONT_CSS[a.font] ? a.font : 'helv', pad = 3;
  if (!cache.fonts[fontKey]) cache.fonts[fontKey] = await sdoc.embedFont({ helv: StandardFonts.Helvetica, times: StandardFonts.TimesRoman, cour: StandardFonts.Courier }[fontKey]);
  const font = cache.fonts[fontKey];
  const vpR = makeVP(p.view, a.rot || 0, 1), [ax, ay] = vpR.toView(a.x, a.y), off = ([x, y]) => [x - rect[0], y - rect[1]];
  const rot = degrees(a.rot || 0), color = toRgb(a.color);
  const [bx, by] = off(vpR.toPdf(ax, ay + a.h));
  sp.drawRectangle({ x: bx, y: by, width: a.w, height: a.h, rotate: rot, borderColor: color, borderWidth: 1, ...(a.fill ? { color: toRgb(a.fill) } : {}) });
  let lines = null;
  try { lines = wrapText(a.text || '', t => font.widthOfTextAtSize(t, a.size), a.w - 2 * pad); for (const l of lines) font.encodeText(l); } catch { lines = null; }
  if (lines) {
    lines.forEach((line, i) => { if (!line) return; const [x, y] = off(vpR.toPdf(ax + pad, ay + pad + (BASELINE[fontKey] + 1.2 * i) * a.size)); sp.drawText(line, { x, y, size: a.size, font, color, rotate: rot }); });
  } else {   // characters the standard PDF fonts cannot encode: draw the text as an image
    const r = rasterWrapped(a, a.w - 2 * pad);
    let img = cache.imgs.get(r.src); if (!img) { img = await sdoc.embedPng(dataUrlBytes(r.src)); cache.imgs.set(r.src, img); }
    const [x, y] = off(vpR.toPdf(ax + pad, ay + pad + r.h));
    sp.drawImage(img, { x, y, width: r.w, height: r.h, rotate: rot });
  }
  if (a.callout) {
    const tip = vpR.toView(a.callout.x, a.callout.y), poly = [[0, 0], [a.w, 0], [a.w, a.h], [0, a.h]].map(([x, y]) => [ax + x, ay + y]);
    const end = nearestOnPoly(tip, poly);
    if (end) {
      const T = q => { const [x, y] = off(vpR.toPdf(q[0], q[1])); return [x, -y]; };
      sp.drawSvgPath(pathOf([end, tip].map(T)) + ' ' + pathOf(arrowHead(end, tip, 1).map(T)), { x: 0, y: 0, borderColor: color, borderWidth: 1, borderLineCap: LineCapStyle.Round });
    }
  }
}
// Removed pages would otherwise stay inside the file (pdf-lib writes every object it holds), so their text,
// images and form values could be recovered. Drop their form fields, then keep only objects still reachable.
function purgeRemovedPages(doc, removedPages) {
  const ctx = doc.context;
  const dead = new Set(removedPages.map(pg => pg.ref.toString()));
  const deadAnnots = new Set();
  for (const pg of removedPages) { const annots = pg.node.Annots(); if (annots) for (let i = 0; i < annots.size(); i++) { const r = annots.get(i); if (r instanceof PDFRef) deadAnnots.add(r.toString()); } }
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const prune = arr => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const ref = arr.get(i); const node = ctx.lookup(ref);
      if (ref instanceof PDFRef && deadAnnots.has(ref.toString())) { arr.remove(i); continue; }
      if (!(node instanceof PDFDict)) continue;
      const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (kids) { prune(kids); if (kids.size() === 0) arr.remove(i); continue; }
      const P = node.get(PDFName.of('P'));
      if (P instanceof PDFRef && dead.has(P.toString())) arr.remove(i);
    }
  };
  const fields = acro?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (fields) prune(fields);
  const seen = new Set();
  const stack = [ctx.trailerInfo.Root, ctx.trailerInfo.Info].filter(Boolean);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof PDFRef) { const k = o.toString(); if (seen.has(k) || dead.has(k)) continue; seen.add(k); const t = ctx.lookup(o); if (t) stack.push(t); }
    else if (o instanceof PDFDict) { for (const [, val] of o.entries()) stack.push(val); }
    else if (o instanceof PDFArray) { for (let i = 0; i < o.size(); i++) stack.push(o.get(i)); }
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref);
}
async function buildPdf(opts = {}) {
  const pages = S.pages;   // the array is replaced, never mutated, on every change: edits during the save cannot mix in
  // opts.forLib: the bytes go on to pdf-lib (a tool's copy), so an encrypted file is always decrypted; opts.keepProtection:
  // the document itself is being saved, so an encrypted file is encrypted again as it was; opts.copy: its text is copied
  const doc0 = S.docs[0];   // (the document being built, whatever is opened meanwhile)
  const identity = S.docs.length > 0 && pages.length === S.docs[0].pdf.numPages && pages.every((p, i) => p.doc === 0 && p.index === i);
  const needsLib = !identity || !!S.meta || !!opts.flatten || pages.some(p => p.rot !== 0 || p.annots.length) || (!!opts.forLib && !!doc0?.encrypted);
  if (!needsLib) return await formBytes(0);
  const libDocs = new Map();
  const loadLib = async d => {
    if (!libDocs.has(d)) libDocs.set(d, await libLoad(d, await formBytes(d), { copy: !!opts.copy }));
    return libDocs.get(d);
  };
  const base = await loadLib(0);
  const basePages = base.getPages();
  const copied = new Map();
  for (const d of new Set(pages.map(p => p.doc).filter(d => d !== null && d !== 0))) {
    const src = await loadLib(d);
    const idxs = pages.filter(p => p.doc === d).map(p => p.index);
    const cp = await base.copyPages(src, idxs);
    idxs.forEach((ix, j) => copied.set(d + ':' + ix, cp[j]));
  }
  let finalPages = basePages, removed = [];
  if (!identity) {
    for (const pg of basePages) materialize(pg.node);   // keep inherited page attributes when the tree is rebuilt
    for (let i = base.getPageCount() - 1; i >= 0; i--) base.removePage(i);
    finalPages = pages.map((p, i) => {
      if (p.doc === null) return base.insertPage(i, [p.view[2] - p.view[0], p.view[3] - p.view[1]]);
      if (p.doc === 0) return base.insertPage(i, basePages[p.index]);
      return base.insertPage(i, copied.get(p.doc + ':' + p.index));
    });
    const kept = new Set(pages.filter(p => p.doc === 0).map(p => p.index));
    removed = basePages.filter((_, i) => !kept.has(i));
  }
  for (let i = 0; i < pages.length; i++) {   // before the purge below, so the replaced content streams leave the file
    const edits = pages[i].annots.filter(a => a.type === 'textedit');
    if (edits.length && pages[i].doc !== null) await removeEditedText(base, finalPages[i], edits);
  }
  purgeRemovedPages(base, removed);   // also drops objects orphaned by earlier revisions, such as replaced form values
  const cache = { fonts: {}, imgs: new Map() }, comments = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i], pg = finalPages[i];
    const total = totalRot(p);
    if (p.rot !== 0 || ((pg.getRotation().angle % 360) + 360) % 360 !== total) pg.setRotation(degrees(total));
    for (const a of p.annots) {
      if (isComment(a) || a.type === 'reply') comments.push({ pg, p, a });
      else await drawAnnot(base, pg, p, a, cache);
    }
  }
  teEmbedFonts(base, cache);   // the installed fonts edited paragraphs use, with the glyphs they use
  if (opts.noComments) stripComments(base); else await writeComments(base, comments);
  if (S.meta) { const m = S.meta; base.setTitle(m.title); base.setAuthor(m.author); base.setSubject(m.subject); base.getInfoDict().set(PDFName.of('Keywords'), PDFHexString.fromText(m.keywords || '')); }
  if (S.meta?.lang) base.catalog.set(PDFName.of('Lang'), PDFString.of(S.meta.lang));   // from the accessibility check
  if (S.meta?.showTitle) base.catalog.getOrCreateViewerPreferences().setDisplayDocTitle(true);
  if (S.meta?.tabOrder) for (const pg of finalPages) pg.node.set(PDFName.of('Tabs'), PDFName.of('S'));
  base.setModificationDate(new Date());
  if (opts.flatten) { await base.flush(); flattenDoc(base); }   // flush: embedded appearances become real objects first
  const out = await base.save();
  return opts.keepProtection && doc0?.crypt ? await pdfReencrypt(out, doc0.crypt) : out;
}
function outName() {
  const b = (S.fileName || 'document.pdf').replace(/\.pdf$/i, '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';
  return b + '-edited.pdf';
}
function anchorDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, hidden: true }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
let saving = false, printing = false;
// Saves the document. Returns true when it was saved. In the desktop app Save writes over the open file and Save As
// asks where; elsewhere both offer a copy as a download.
async function savePdf({ saveAs = false } = {}) {
  if (!S.pages.length || saving || printing) return false;
  endTransientEdits();
  if (native && !saveAs && S.fileId && !S.isSample && !S.overwriteOk && !lsGet('inkwell.overwriteOk')) {
    const again = h('input', { type: 'checkbox' });
    const v = await dialog({
      title: `Save over ${S.fileName}?`,
      body: h('div', { class: 'stack' },
        h('p', { text: 'Text, signatures, check marks, images and whiteout you added become part of the pages: after this, they can no longer be moved or removed. Comments and markup stay editable in any PDF reader.' }),
        h('label', { class: 'check' }, again, "Don't ask again")),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Save a copy\u2026', value: 'copy' }, { label: 'Save', value: 'save', primary: true }],
    });
    if (!v) return false;
    if (again.checked) lsSet('inkwell.overwriteOk', true);
    if (v === 'copy') saveAs = true; else S.overwriteOk = true;
  }
  saving = true; $('#btnSave').disabled = true; setBusy(true, 'Preparing PDF\u2026');
  const rev = editRev;
  let ok = false;
  const saved = () => { ok = true; if (editRev === rev) { S.dirty = false; updateDirty(); } };   // edits made while saving stay unsaved
  try {
    const bytes = await buildPdf({ keepProtection: true });
    if (native) {
      const res = await native.save({ bytes, fileId: saveAs || S.isSample ? undefined : S.fileId || undefined, suggestedName: S.fileName || 'document.pdf', saveAs });
      if (res?.status === 'saved') {
        S.fileId = res.fileId; S.fileName = res.name; S.isSample = false;
        saved(); updateTitle(); toast(`Saved ${res.name}.`);
      } else if (res?.status === 'error') toast(`Couldn't save the file. ${res.message || ''}`, 'error');
      return ok;
    }
    const name = outName();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const dl = await downloadsP;
    if (dl) {
      try { await dl.save({ filename: name, data: blob }); saved(); toast(`Saved ${name}.`); }
      catch (err) {
        const c = err?.code;
        if (c === 'declined') toast('Save cancelled.');
        else if (c === 'rate_limited') toast('A save is already waiting for your answer. Try again in a moment.');
        else if (c === 'host_unavailable') toast('This app cannot save files. Open the page in a browser to save.', 'error');
        else toast(`Couldn't save the file (${c || 'unknown error'}).`, 'error');
      }
    } else if (window.top === window) {
      anchorDownload(blob, name); saved(); toast(`Downloaded ${name}.`);
    } else {
      toast('Saving is not available in this view. Open the page in its own browser tab to save.', 'error');
    }
  } catch (err) {
    console.error(err);
    toast(err instanceof UserError ? err.message : `Couldn't build the PDF. ${err?.message || ''}`, 'error');
  } finally { saving = false; $('#btnSave').disabled = false; setBusy(false); }
  return ok;
}

/* ================= printing ================= */
// Print lays out the bytes Save PDF would write, one page image per sheet. The installed app prints through
// desktop.window.print(); a page that is its own browser tab uses window.print(). Inside the claude.ai frame
// print() can be blocked without any sign, so the button stays hidden there.
let printFn = window.top === window ? printInTab : null;
// Chrome and Firefox block in window.print() until the dialog closes, firing afterprint before it returns. A browser that
// returns early, or prints nothing (headless Chrome never fires afterprint), is done at afterprint or the next click or key.
function printInTab() {
  return new Promise(res => {
    let closed = false;
    const mark = () => { closed = true; };
    window.addEventListener('afterprint', mark);
    window.print();
    window.removeEventListener('afterprint', mark);
    if (closed) { res(null); return; }
    const evs = ['afterprint', 'pointerdown', 'keydown'];
    const done = () => { clearTimeout(t); for (const e of evs) window.removeEventListener(e, done, true); res(null); };
    const t = setTimeout(done, 60000);
    for (const e of evs) window.addEventListener(e, done, true);
  });
}
const printRoot = h('div', { id: 'printRoot', 'aria-hidden': 'true' });
const printPageSheet = new CSSStyleSheet();   // a constructed sheet: the desktop app's CSP allows no inline <style>
document.body.append(printRoot); document.adoptedStyleSheets = [...document.adoptedStyleSheets, printPageSheet];
const PRINT_MAX_PX = 6e6;   // a cap on the pixels per page
// sharp text for ordinary documents; long ones print a little softer so their page images stay within memory
const printDpi = n => n <= 40 ? 200 : n <= 150 ? 150 : 120;
let printPrep = null;   // rendered pages are kept only until they print, so a refused print can be retried at once
function updatePrintBtn() { $('#btnPrint').hidden = !printFn; }
function clearPrint() {
  for (const u of printPrep?.urls || []) URL.revokeObjectURL(u);
  printPrep = null; printRoot.replaceChildren();
}
async function renderForPrint(po) {
  const bytes = await buildPdf({ noComments: !po.comments });
  // a copy: pdf.js takes over the buffer it is given, and with no edits buildPdf returns the open document's own bytes
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, maxImageSize: 64 * 1024 * 1024, ...PDFJS_ASSETS }).promise;
  const urls = [];
  try {
    const pages = [];
    for (const i of po.pages) pages.push(await pdf.getPage(i + 1));
    const isLand = pg => { const v = pg.getViewport({ scale: 1 }); return v.width > v.height; };
    // an all-landscape document prints on landscape sheets; in a mixed one, landscape pages turn to fit portrait sheets
    const landscape = pages.every(isLand);
    const nodes = [], scale = printDpi(pages.length) / 72;
    for (const [i, page] of pages.entries()) {
      $('#status').textContent = `Preparing page ${i + 1} of ${pages.length}\u2026`;
      const rotation = !landscape && isLand(page) ? (page.rotate + 270) % 360 : page.rotate;
      let vp = page.getViewport({ scale, rotation });
      const px = vp.width * vp.height;
      if (px > PRINT_MAX_PX) vp = page.getViewport({ scale: scale * Math.sqrt(PRINT_MAX_PX / px), rotation });
      const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp, intent: 'print' }).promise;
      const blob = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('A page could not be prepared for printing.')), 'image/png'));
      c.width = c.height = 0;
      const url = URL.createObjectURL(blob); urls.push(url);
      const img = h('img', { src: url, alt: '', class: po.actual ? 'actual' : null });
      if (po.actual) { const v1 = page.getViewport({ scale: 1, rotation }); Object.assign(img.style, { width: v1.width / 72 + 'in', height: v1.height / 72 + 'in' }); }
      await img.decode();   // a print can start before an image has decoded and leave its sheet blank
      nodes.push(h('div', { class: 'print-page' }, img));
      page.cleanup();
    }
    return { nodes, urls, landscape };
  } catch (e) { for (const u of urls) URL.revokeObjectURL(u); throw e; }
  finally { pdf.destroy().catch(() => {}); }
}
let lastPrintOpts = { which: 'all', range: '', comments: true, actual: false, deviceName: '', copies: 1 };
// Inkwell's print options, before the system print dialog: which pages, comments or not, fit or actual size.
async function printOptions() {
  const o = lastPrintOpts, n = S.pages.length;
  const radio = (name, value, label, on) => { const r = h('input', { type: 'radio', name, value }); r.checked = on; return [r, h('label', {}, r, label)]; };
  const [rAll, lAll] = radio('pw', 'all', `All ${n} pages`, o.which === 'all'), [rCur, lCur] = radio('pw', 'current', `This page (${S.cur + 1})`, o.which === 'current'), [rRange, lRange] = radio('pw', 'range', 'Pages:', o.which === 'range');
  const range = h('input', { type: 'text', value: o.range || `1-${n}`, 'aria-label': 'Pages to print, for example 1-3, 5' });
  range.addEventListener('focus', () => { rRange.checked = true; });
  const com = h('input', { type: 'checkbox' }); com.checked = o.comments;
  const [rFit, lFit] = radio('ps', 'fit', 'Fit to the paper', !o.actual), [rAct, lAct] = radio('ps', 'actual', 'Actual size', o.actual);
  lRange.append(range);
  // the desktop app sends the job straight to a printer picked here (the system dialog does not open everywhere)
  let printerSel = null, copiesInp = null;
  if (native) {
    let printers = [];
    try { printers = await native.printers(); } catch (e) { console.warn('printers', e); }
    if (!printers.length) { toast('No printers are set up on this computer. Add one in your system settings (Settings > Printers > Add Printer), then print again. To keep a copy instead, use Save As.', 'error'); return null; }
    printerSel = h('select', { 'aria-label': 'Printer' }, ...printers.map(pr => h('option', { value: pr.name, text: pr.displayName + (pr.isDefault ? ' (default)' : '') })));
    printerSel.value = printers.some(pr => pr.name === o.deviceName) ? o.deviceName : (printers.find(pr => pr.isDefault) || printers[0]).name;
    copiesInp = h('input', { type: 'number', min: '1', max: '99', value: String(o.copies || 1), 'aria-label': 'Copies' });
  }
  const v = await dialog({
    title: 'Print', body: h('div', { class: 'stack' },
      ...(printerSel ? [h('div', { class: 'formgrid' }, h('span', { text: 'Printer' }), printerSel, h('span', { text: 'Copies' }), copiesInp)] : []),
      h('div', { class: 'label', text: 'Pages' }), h('div', { class: 'choice' }, lAll, lCur, lRange),
      h('div', { class: 'label', text: 'Size' }), h('div', { class: 'choice' }, lFit, lAct),
      h('label', { class: 'check' }, com, 'Print comments and markup'),
      native ? null : h('p', { class: 'fine', text: 'Copies, paper and the printer are chosen in the next dialog.' })),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Print', value: 'ok', primary: true }],
  });
  if (v !== 'ok') return null;
  const which = rCur.checked ? 'current' : rRange.checked ? 'range' : 'all';
  const pages = which === 'current' ? [S.cur] : which === 'range' ? parseRange(range.value, n) : [...Array(n).keys()];
  if (!pages?.length) { toast(`"${range.value}" is not a page range in this ${n}-page document. Use numbers like 1-3, 5.`, 'error'); return null; }
  const copies = clamp(parseInt(copiesInp?.value, 10) || 1, 1, 99), deviceName = printerSel?.value || '';
  lastPrintOpts = { which, range: range.value, comments: com.checked, actual: rAct.checked, deviceName, copies };
  return { pages, comments: com.checked, actual: rAct.checked, deviceName, copies };
}
// "1-3, 5, 8-" -> zero-based page indices, in order, without repeats; null if any part is not a range in 1..n.
function parseRange(text, n) {
  const out = [], seen = new Set();
  for (const part of text.split(/[,;]/).map(x => x.trim()).filter(Boolean)) {
    const m = /^(\d*)\s*(?:[-\u2013]\s*(\d*))?$/.exec(part); if (!m || (!m[1] && !m[2])) return null;
    const a = m[1] ? +m[1] : 1, b = part.includes('-') || part.includes('\u2013') ? (m[2] ? +m[2] : n) : a;
    if (a < 1 || b > n || a > b) return null;
    for (let i = a; i <= b; i++) if (!seen.has(i)) { seen.add(i); out.push(i - 1); }
  }
  return out;
}
async function printPdf() {
  if (!printFn || printing || saving) return;
  if (!S.pages.length) { toast('Open a PDF to print it.'); return; }
  endTransientEdits();
  const po = await printOptions(); if (!po) return;
  printing = true; $('#btnPrint').disabled = true; $('#btnSave').disabled = true;
  const pages = S.pages, rev = editRev, okey = JSON.stringify([po.pages, po.comments, po.actual]);   // printer and copies don't change the pages
  try {
    if (!printPrep || printPrep.pages !== pages || printPrep.rev !== rev || printPrep.okey !== okey) {
      clearPrint();
      setBusy(true, 'Preparing to print\u2026');
      try {
        const r = await renderForPrint(po);
        if (S.pages !== pages || editRev !== rev) {   // edited, undone or replaced while rendering: never print the old version
          for (const u of r.urls) URL.revokeObjectURL(u);
          toast('The document changed while it was being prepared. Click Print again.');
          return;
        }
        printPrep = { pages, rev, okey, urls: r.urls, count: r.nodes.length };
        printRoot.replaceChildren(...r.nodes);
        printPageSheet.replaceSync(r.landscape ? '@page{size:landscape;margin:0}' : '@page{margin:0}');
      } finally { setBusy(false); }
    }
    document.documentElement.classList.add('print-ready');
    let ok;
    try { ok = await printFn(po); }
    catch (err) {
      const c = err?.code;
      if (c === 'EBUSY') toast("The print dialog couldn't open just now. Click Print again.", 'error');
      else if (c === 'ENOTSUP') toast("Inkwell can't print while its window is hidden or minimized.", 'error');
      else if (c === 'EPRINT') toast(`Couldn't print: ${err.message}`, 'error');
      else toast(`The print dialog didn't open (${c || err?.message || 'unknown error'}). Click Print again.`, 'error');
      return;   // the rendered pages stay, so the next click prints at once
    } finally { document.documentElement.classList.remove('print-ready'); }
    if (ok === true) toast(`Sent ${printPrep.count === 1 ? '1 page' : printPrep.count + ' pages'} to ${po.deviceName ? 'the printer ' + po.deviceName : 'the printer'}.`);
    clearPrint();
  } catch (err) {
    console.error(err); clearPrint();
    toast(err instanceof UserError ? `Couldn't print. ${err.message}` : `Couldn't prepare the pages for printing. ${err?.message || ''}`, 'error');
  } finally { printing = false; $('#btnPrint').disabled = false; $('#btnSave').disabled = false; }
}
updatePrintBtn();

/* ================= sample document ================= */
async function makeSample() {
  const doc = await PDFDocument.create();
  doc.setTitle('Equipment loan agreement (sample)'); doc.setAuthor('Riverside Makerspace'); doc.setCreator('Inkwell PDF');
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), ital = await doc.embedFont(StandardFonts.HelveticaOblique);
  const ink = rgb(0.09, 0.11, 0.16), grey = rgb(0.39, 0.42, 0.49), accent = rgb(0.14, 0.25, 0.69), rule = rgb(0.80, 0.83, 0.88), fieldBg = rgb(0.965, 0.972, 0.99);
  const W = 612, H = 792, M = 64;
  const wrap = (text, font, size, maxW) => { const out = []; let line = ''; for (const w of text.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (font.widthOfTextAtSize(t, size) > maxW && line) { out.push(line); line = w; } else line = t; } if (line) out.push(line); return out; };
  const para = (pg, text, y, o = {}) => { const { font = reg, size = 10.5, color = ink, lh = 1.5, x = M, maxW = W - 2 * M } = o; for (const l of wrap(text, font, size, maxW)) { pg.drawText(l, { x, y, size, font, color }); y -= size * lh; } return y; };
  const footer = (pg, n) => { pg.drawLine({ start: { x: M, y: 52 }, end: { x: W - M, y: 52 }, thickness: 0.6, color: rule }); pg.drawText('Form EL-2  \u00b7  Rev. 2026-03  \u00b7  Sample document, not a real agreement', { x: M, y: 38, size: 8, font: reg, color: grey }); pg.drawText(`${n} / 2`, { x: W - M - 18, y: 38, size: 8, font: reg, color: grey }); };

  const p1 = doc.addPage([W, H]);
  p1.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: accent });
  p1.drawText('RIVERSIDE MAKERSPACE', { x: M, y: H - 54, size: 9, font: bold, color: accent });
  p1.drawText('Equipment Loan Agreement', { x: M, y: H - 84, size: 24, font: bold, color: ink });
  p1.drawText('Borrow workshop tools for use at home or on a project site.', { x: M, y: H - 104, size: 10.5, font: ital, color: grey });
  let y = H - 140;
  y = para(p1, 'This agreement covers the loan of one item of workshop equipment to a member for use off site. Fill in the fields below, read the care guidelines on page 2, and sign at the bottom. Loans run for up to 14 days and can be renewed once at the front desk.', y);
  const form = doc.getForm();
  const label = (text, x, yy) => p1.drawText(text.toUpperCase(), { x, y: yy, size: 7.5, font: bold, color: grey });
  const tf = (name, x, yy, w, value) => { const f = form.createTextField(name); if (value) f.setText(value); f.addToPage(p1, { x, y: yy, width: w, height: 22, borderColor: rule, borderWidth: 1, backgroundColor: fieldBg, textColor: ink }); f.setFontSize(10.5); return f; };
  y -= 26;
  label('Borrower name', M, y + 28); tf('borrower_name', M, y, 300);
  label('Member no.', M + 320, y + 28); tf('member_no', M + 320, y, 164, 'RM-20418');
  y -= 50;
  label('Email', M, y + 28); tf('email', M, y, 300);
  label('Phone', M + 320, y + 28); tf('phone', M + 320, y, 164);
  y -= 50;
  label('Item borrowed', M, y + 28);
  const dd = form.createDropdown('item');
  dd.addOptions(['Digital oscilloscope, 100 MHz', 'Laser cutter, 40 W', 'Soldering station', 'Thermal camera', 'Cordless drill kit']);
  dd.select('Digital oscilloscope, 100 MHz');
  dd.addToPage(p1, { x: M, y, width: 300, height: 22, borderColor: rule, borderWidth: 1, backgroundColor: fieldBg, textColor: ink }); dd.setFontSize(10.5);
  label('Deposit (credits)', M + 320, y + 28); tf('deposit', M + 320, y, 164, '60');
  y -= 50;
  label('Loan starts', M, y + 28); tf('loan_start', M, y, 140);
  label('Return by', M + 160, y + 28); tf('return_by', M + 160, y, 140);
  y -= 48;
  const cb = form.createCheckBox('read_guidelines');
  cb.addToPage(p1, { x: M, y: y - 2, width: 14, height: 14, borderColor: rule, borderWidth: 1, backgroundColor: fieldBg });
  p1.drawText('I have read the care guidelines on page 2 and accept the deposit terms.', { x: M + 24, y: y + 1, size: 10.5, font: reg, color: ink });
  y -= 46;
  p1.drawText('Signatures', { x: M, y, size: 13, font: bold, color: ink });
  y -= 14;
  y = para(p1, 'By signing, the borrower confirms the item was received in working order with the accessories listed on the loan slip.', y, { size: 9.5, color: grey });
  y -= 46;
  p1.drawLine({ start: { x: M, y }, end: { x: M + 290, y }, thickness: 0.9, color: ink });
  p1.drawLine({ start: { x: M + 320, y }, end: { x: W - M, y }, thickness: 0.9, color: ink });
  p1.drawText('Borrower signature', { x: M, y: y - 14, size: 8.5, font: reg, color: grey });
  p1.drawText('Date', { x: M + 320, y: y - 14, size: 8.5, font: reg, color: grey });
  y -= 64;
  p1.drawLine({ start: { x: M, y }, end: { x: M + 290, y }, thickness: 0.9, color: ink });
  p1.drawText('Staff member issuing the item', { x: M, y: y - 14, size: 8.5, font: reg, color: grey });
  footer(p1, 1);

  const p2 = doc.addPage([W, H]);
  p2.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: accent });
  p2.drawText('Care guidelines', { x: M, y: H - 72, size: 20, font: bold, color: ink });
  y = H - 104;
  const items = [
    ['Transport.', 'Carry the item in the padded case it was issued with. Do not leave it in a parked car: heat above 40 \u00b0C can damage batteries and displays.'],
    ['Power.', 'Use only the supplied charger or mains cable. Unplug the item when you finish for the day, and never run it from an extension reel that is still coiled.'],
    ['Calibration.', 'Do not open housings or change calibration settings. If the item shows an error code, write it down and stop using it.'],
    ['Accessories.', 'Return the kit with every accessory listed on the loan slip, including probes, nozzles, batteries and the user manual.'],
    ['Damage and loss.', 'Report damage within 24 hours by email to the front desk. Members cover repair costs up to the deposit amount for the item.'],
    ['Late returns.', 'The late fee is 2 credits per day after the return date. Items more than 7 days late are treated as lost and the deposit is kept.'],
    ['Your data.', 'Delete any personal files from memory cards and internal storage before you return the item.'],
  ];
  items.forEach(([head, body], i) => {
    p2.drawText(`${i + 1}.`, { x: M, y, size: 10.5, font: bold, color: accent });
    p2.drawText(head, { x: M + 18, y, size: 10.5, font: bold, color: ink });
    y = para(p2, body, y - 15, { x: M + 18, maxW: W - 2 * M - 18 }) - 8;
  });
  y -= 10;
  p2.drawText('Deposit schedule', { x: M, y, size: 13, font: bold, color: ink }); y -= 20;
  const rows = [['Digital oscilloscope, 100 MHz', '60 credits'], ['Laser cutter, 40 W', '150 credits'], ['Soldering station', '20 credits'], ['Thermal camera', '80 credits'], ['Cordless drill kit', '25 credits']];
  for (const [item, dep] of rows) {
    p2.drawText(item, { x: M, y, size: 10.5, font: reg, color: ink });
    p2.drawText(dep, { x: W - M - reg.widthOfTextAtSize(dep, 10.5), y, size: 10.5, font: reg, color: ink });
    y -= 6; p2.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: rule }); y -= 15;
  }
  footer(p2, 2);
  return await doc.save();
}

/* ================= Pro tools ================= */
// The page tools, free and all on this computer: nothing is sent anywhere. Most change the whole
// document: they build it as it stands (comments, entries and edits included) and open the result in its place.

// Files chosen with the system's picker, read in full: [{ name, type, bytes }] (empty if the person cancels).
function pickFiles(accept, multiple = true) {
  return new Promise(res => {
    const inp = h('input', { type: 'file', accept, multiple, hidden: true });
    const done = async () => { const out = []; for (const f of inp.files || []) out.push({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) }); inp.remove(); res(out); };
    inp.addEventListener('change', done, { once: true });
    inp.addEventListener('cancel', () => { inp.remove(); res([]); }, { once: true });
    document.body.append(inp); inp.click();
  });
}
// Pages typed as "1-3, 7, 10-" (parseRange, as for printing); nothing typed means every page.
const pagesIn = (text, n) => String(text || '').trim() ? parseRange(String(text), n) : [...Array(n).keys()];
const rangeError = n => toast(`Type pages like 1-3, 5 or 4- (this document has ${n} page${n === 1 ? '' : 's'}).`, 'error');
// Runs `change` on the document as it stands and opens the result in its place, unsaved and under the same name, so
// Save writes it where it came from. These steps have no Undo: close without saving to go back.
async function applyToDocument(busy, change, done) {
  if (!S.pages.length) return false;
  endTransientEdits(); setBusy(true, busy);
  try {
    const out = await change(await buildPdf({ forLib: true }));
    if (!out) return false;
    const keep = { name: S.fileName, fileId: S.fileId, cur: S.cur, sample: S.isSample };
    if (!(await openDocument(out, keep.name, { fileId: keep.fileId, sample: keep.sample }))) return false;
    S.dirty = true; updateDirty();
    if (keep.cur > 0) goToPage(Math.min(keep.cur, S.pages.length - 1), { record: false });
    if (done) toast(done);
    return true;
  } catch (e) { console.error(e); toast(e instanceof UserError ? e.message : `That did not work. ${e?.message || ''}`, 'error'); return false; }
  finally { setBusy(false); }
}
const field = (label, input, hint) => h('label', { class: 'tool-field' }, h('span', { text: label }), input, hint ? h('span', { class: 'tool-hint', text: hint }) : null);
const textIn = (value = '', o = {}) => h('input', { class: 'field-input', type: 'text', value, ...o });
function selectIn(opts, value) { const s = h('select', { class: 'field-input' }, ...opts.map(([v, t]) => h('option', { value: String(v), text: t }))); s.value = String(value); return s; }
const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const hexOfBytes = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const catBytes = (...parts) => { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

// A page as the reader sees it: its width and height, how it is turned, and where a point (u right, v up from the
// bottom-left corner of what the reader sees) lies on the page itself. Text drawn with the page's turn reads upright.
function pageFrame(pg) {
  const cb = pg.getCropBox(), rot = ((pg.getRotation().angle % 360) + 360) % 360;
  const at = (u, v) => rot === 90 ? [cb.x + cb.width - v, cb.y + u] : rot === 180 ? [cb.x + cb.width - u, cb.y + cb.height - v] : rot === 270 ? [cb.x + v, cb.y + cb.height - u] : [cb.x + u, cb.y + v];
  return { w: rot % 180 ? cb.height : cb.width, h: rot % 180 ? cb.width : cb.height, rot, at };
}
// Text a standard font can write: any other character becomes "?".
function encodable(font, text) { return [...String(text)].map(ch => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join(''); }
// Writes text upright at a spot ('tl' top left … 'br' bottom right) `margin` points in from the edges the reader sees.
function drawAtSpot(pg, font, text, spot, { size, color, margin, opacity = 1 }) {
  const f = pageFrame(pg), tw = font.widthOfTextAtSize(text, size), asc = font.heightAtSize(size, { descender: false });
  const u = spot[1] === 'l' ? margin : spot[1] === 'r' ? f.w - margin - tw : (f.w - tw) / 2, v = spot[0] === 't' ? f.h - margin - asc : margin;
  const [x, y] = f.at(u, v);
  pg.drawText(text, { x, y, size, font, color: toRgb(color), opacity, rotate: degrees(f.rot) });
}
const SPOTS = [['tl', 'Top left'], ['tc', 'Top centre'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['bc', 'Bottom centre'], ['br', 'Bottom right']];
const INK_CHOICES = [['#1B1F2A', 'Black'], ['#596173', 'Grey'], ['#1F3A93', 'Blue'], ['#B3261E', 'Red']];

/* ---------- combine files: PDFs and pictures, in the order chosen, into one PDF ---------- */
async function combineFiles() {
  const list = [];
  const ol = h('ol', { class: 'file-order', 'aria-label': 'Files to combine, in order' });
  const draw = () => ol.replaceChildren(...list.map((f, i) => h('li', {}, h('span', { text: f.name, title: f.name }),
    h('button', { class: 'btn icon sm', type: 'button', 'aria-label': `Move ${f.name} up`, title: 'Move up', disabled: i === 0, onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); } }, icon('up')),
    h('button', { class: 'btn icon sm', type: 'button', 'aria-label': `Move ${f.name} down`, title: 'Move down', disabled: i === list.length - 1, onclick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); } }, icon('down')),
    h('button', { class: 'btn icon sm', type: 'button', 'aria-label': `Remove ${f.name}`, title: 'Remove', onclick: () => { list.splice(i, 1); draw(); } }, icon('close')))));
  const add = async () => { for (const f of await pickFiles('application/pdf,.pdf,image/png,image/jpeg')) list.push(f); draw(); };
  if (S.pages.length) list.push({ name: S.fileName + ' (open now)', current: true });
  draw();
  const v = await dialog({
    title: 'Combine files', size: '',
    body: h('div', { class: 'stack' }, h('p', { class: 'tool-note', text: 'PDFs and pictures (PNG, JPEG) become one PDF, in this order. Pictures get a page of their own size.' }), ol,
      h('div', { class: 'row' }, h('button', { class: 'btn outline sm', type: 'button', text: 'Add files…', onclick: add }))),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Combine', value: 'ok', primary: true }],
  });
  if (v !== 'ok') return;
  if (list.length < 2) { toast('Add at least two files to combine.', 'error'); return; }
  setBusy(true, 'Combining the files…');
  try {
    const out = await PDFDocument.create();
    for (const f of list) {
      if (f.current || /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        let src;
        try { src = await PDFDocument.load(f.current ? await buildPdf({ forLib: true }) : f.bytes, { updateMetadata: false }); }
        catch (e) { throw new UserError(/encrypt/i.test(e?.message || '') ? `${f.name} is protected with a password, so it cannot be combined.` : `${f.name} could not be read as a PDF.`); }
        for (const pg of await out.copyPages(src, src.getPageIndices())) out.addPage(pg);
      } else {
        const img = /png$/i.test(f.type) || /\.png$/i.test(f.name) ? await out.embedPng(f.bytes) : await out.embedJpg(f.bytes);
        const k = Math.min(1, 1440 / Math.max(img.width, img.height)) * 0.75;   // 96 dpi pictures at their size, very large ones fitted to 20 inches
        const pg = out.addPage([img.width * k, img.height * k]);
        pg.drawImage(img, { x: 0, y: 0, width: img.width * k, height: img.height * k });
      }
    }
    const bytes = await out.save();
    if (S.dirty && !(await confirmDialog({ title: 'Open the combined PDF?', body: 'It replaces the document open now, which has changes that are not saved.', ok: 'Open it' }))) { await offerFile(bytes, 'Combined.pdf', 'application/pdf'); return; }
    if (await openDocument(bytes, 'Combined.pdf')) { S.dirty = true; updateDirty(); toast(`Combined ${list.length} files into ${S.pages.length} pages. Save to keep them.`); }
  } catch (e) { console.error(e); toast(e instanceof UserError ? e.message : `Couldn't combine the files. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}

/* ---------- split: some pages as a new PDF, or the whole document in parts ---------- */
async function splitDocument() {
  if (!S.pages.length) return;
  const n = S.pages.length, mode = selectIn([['extract', 'Save some pages as a new PDF'], ['every', 'Split into parts of a few pages'], ['each', 'One PDF for every page']], 'extract');
  const range = textIn('', { placeholder: 'Such as 1-3, 7' }), every = h('input', { class: 'field-input', type: 'number', min: 1, max: n, value: Math.min(2, n) });
  const fr = field('Pages', range, `This document has ${n} pages.`), fe = field('Pages in each part', every);
  const sync = () => { fr.hidden = mode.value !== 'extract'; fe.hidden = mode.value !== 'every'; };
  mode.addEventListener('change', sync); sync();
  const v = await dialog({ title: 'Split or extract pages', body: h('div', { class: 'stack' }, field('What to do', mode), fr, fe), buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  let groups;
  if (mode.value === 'extract') { const which = pagesIn(range.value, n); if (!which || !range.value.trim()) { rangeError(n); return; } groups = [which]; }
  else { const k = mode.value === 'each' ? 1 : Math.max(1, Math.floor(+every.value || 1)); groups = []; for (let i = 0; i < n; i += k) groups.push([...Array(Math.min(k, n - i)).keys()].map(j => i + j)); }
  setBusy(true, 'Making the PDFs…');
  try {
    const src = await PDFDocument.load(await buildPdf({ forLib: true }), { updateMetadata: false }), outs = [];
    for (const g of groups) { const d = await PDFDocument.create(); for (const pg of await d.copyPages(src, g)) d.addPage(pg); outs.push({ g, bytes: await d.save() }); }
    const label = g => g.length === 1 ? `page-${g[0] + 1}` : `pages-${g[0] + 1}-${g[g.length - 1] + 1}`;
    if (outs.length === 1) await offerFile(outs[0].bytes, `${baseName()}-${label(outs[0].g)}.pdf`, 'application/pdf');
    else await offerFile(zipStore(outs.map(o => ({ name: `${baseName()}-${label(o.g)}.pdf`, bytes: o.bytes }))), `${baseName()}-split.zip`, 'application/zip');
  } catch (e) { console.error(e); if (!(e instanceof Declined)) toast(`Couldn't split the document. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}

/* ---------- headers, footers and page numbers ---------- */
async function addHeaderFooter() {
  if (!S.pages.length) return;
  const n = S.pages.length, ins = Object.fromEntries(SPOTS.map(([k, label]) => [k, textIn(k === 'bc' ? 'Page {page} of {pages}' : '', { 'aria-label': label })]));
  const size = selectIn([8, 9, 10, 11, 12, 14].map(s => [s, s + ' pt']), 10), color = selectIn(INK_CHOICES, '#1B1F2A');
  const margin = selectIn([[24, 'Narrow'], [36, 'Normal'], [54, 'Wide']], 36), range = textIn('', { placeholder: 'All pages' }), start = h('input', { class: 'field-input', type: 'number', min: 1, value: 1 });
  const v = await dialog({
    title: 'Header, footer and page numbers', size: '',
    body: h('div', { class: 'stack' },
      h('p', { class: 'tool-note', text: 'Words in braces are filled in on each page: {page}, {pages}, {date}, {file} and {title}.' }),
      h('div', { class: 'hf-grid' }, ...SPOTS.map(([k, label]) => field(label, ins[k]))),
      h('div', { class: 'tool-row' }, field('Size', size), field('Colour', color), field('Margin', margin), field('Pages', range), field('First number', start))),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Add', value: 'ok', primary: true }],
  });
  if (v !== 'ok') return;
  const texts = SPOTS.map(([k]) => [k, ins[k].value.trim()]).filter(([, t]) => t);
  if (!texts.length) { toast('Type the text for at least one place first.', 'error'); return; }
  const which = pagesIn(range.value, n); if (!which) { rangeError(n); return; }
  const first = Math.max(1, Math.floor(+start.value || 1)), date = new Date().toLocaleDateString(undefined, { dateStyle: 'medium' });
  const title = S.meta?.title || (await S.docs[0]?.pdf.getMetadata().catch(() => null))?.info?.Title || '';
  await applyToDocument('Adding the header and footer…', async bytes => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica), pages = doc.getPages();
    which.forEach((i, j) => {
      const fill = t => t.replaceAll('{page}', String(first + j)).replaceAll('{pages}', String(first + which.length - 1)).replaceAll('{date}', date).replaceAll('{file}', S.fileName).replaceAll('{title}', title);
      for (const [k, t] of texts) drawAtSpot(pages[i], font, encodable(font, fill(t)), k, { size: +size.value, color: color.value, margin: +margin.value });
    });
    return await doc.save();
  }, 'Added to the pages. Save to keep it.');
}

/* ---------- Bates numbering: a running number with a prefix, for legal documents ---------- */
async function addBates() {
  if (!S.pages.length) return;
  const n = S.pages.length, prefix = textIn('', { placeholder: 'Such as ACME-' }), suffix = textIn(''), start = h('input', { class: 'field-input', type: 'number', min: 0, value: 1 });
  const digits = selectIn([3, 4, 5, 6, 7, 8].map(d => [d, d + ' digits']), 6), spot = selectIn(SPOTS, 'br'), size = selectIn([8, 9, 10, 11, 12].map(s => [s, s + ' pt']), 9);
  const preview = h('p', { class: 'tool-note' });
  const label = i => prefix.value + String(Math.max(0, Math.floor(+start.value || 0)) + i).padStart(+digits.value, '0') + suffix.value;
  const show = () => { preview.textContent = `Page 1: ${label(0)}, page ${n}: ${label(n - 1)}`; };
  for (const el of [prefix, suffix, start, digits]) el.addEventListener('input', show);
  digits.addEventListener('change', show); show();
  const v = await dialog({ title: 'Bates numbering', body: h('div', { class: 'stack' }, h('div', { class: 'tool-row' }, field('Prefix', prefix), field('Start at', start), field('Digits', digits), field('Suffix', suffix), field('Where', spot), field('Size', size)), preview), buttons: [{ label: 'Cancel', value: null }, { label: 'Number the pages', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  await applyToDocument('Numbering the pages…', async bytes => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPages().forEach((pg, i) => drawAtSpot(pg, font, encodable(font, label(i)), spot.value, { size: +size.value, color: '#1B1F2A', margin: 24 }));
    return await doc.save();
  }, `Numbered ${label(0)} to ${label(n - 1)}. Save to keep it.`);
}

/* ---------- watermark: words or a picture across the pages, see-through ---------- */
async function addWatermark() {
  if (!S.pages.length) return;
  const n = S.pages.length, kind = selectIn([['text', 'Words'], ['image', 'A picture']], 'text'), text = textIn('CONFIDENTIAL');
  const size = selectIn([36, 54, 72, 96].map(s => [s, s + ' pt']), 72), color = selectIn([['#B3261E', 'Red'], ['#596173', 'Grey'], ['#1F3A93', 'Blue'], ['#1B1F2A', 'Black']], '#596173');
  const opacity = selectIn([['0.12', 'Faint'], ['0.25', 'Light'], ['0.45', 'Strong']], '0.25'), angle = selectIn([['45', 'Diagonal'], ['0', 'Across'], ['90', 'Up the side']], '45');
  const range = textIn('', { placeholder: 'All pages' }), picked = h('span', { class: 'tool-hint', text: 'No picture chosen.' });
  let img = null;
  const choose = h('button', { class: 'btn outline sm', type: 'button', text: 'Choose a picture…', onclick: async () => { const [f] = await pickFiles('image/png,image/jpeg', false); if (f) { img = f; picked.textContent = f.name; } } });
  const ft = h('div', { class: 'tool-row' }, field('Words', text), field('Size', size), field('Colour', color)), fi = h('div', { class: 'row' }, choose, picked);
  const sync = () => { ft.hidden = kind.value !== 'text'; fi.hidden = kind.value !== 'image'; };
  kind.addEventListener('change', sync); sync();
  const v = await dialog({ title: 'Watermark', size: '', body: h('div', { class: 'stack' }, field('Watermark with', kind), ft, fi, h('div', { class: 'tool-row' }, field('Strength', opacity), field('Direction', angle), field('Pages', range))), buttons: [{ label: 'Cancel', value: null }, { label: 'Add', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  const which = pagesIn(range.value, n); if (!which) { rangeError(n); return; }
  if (kind.value === 'image' && !img) { toast('Choose a picture first.', 'error'); return; }
  if (kind.value === 'text' && !text.value.trim()) { toast('Type the words first.', 'error'); return; }
  await applyToDocument('Adding the watermark…', async bytes => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false }), pages = doc.getPages(), th = +angle.value, c = Math.cos(th * Math.PI / 180), s = Math.sin(th * Math.PI / 180);
    const font = await doc.embedFont(StandardFonts.HelveticaBold), op = +opacity.value;
    const pic = kind.value === 'image' ? (/png$/i.test(img.type) || /\.png$/i.test(img.name) ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes)) : null;
    for (const i of which) {
      const pg = pages[i], f = pageFrame(pg);
      let w, hh;
      if (pic) { w = f.w * 0.5; hh = w * pic.height / pic.width; } else { w = font.widthOfTextAtSize(encodable(font, text.value.trim()), +size.value); hh = +size.value * 0.7; }
      // turned about its own middle, which sits at the middle of the page
      const [x, y] = f.at(f.w / 2 - (c * w / 2 - s * hh / 2), f.h / 2 - (s * w / 2 + c * hh / 2));
      if (pic) pg.drawImage(pic, { x, y, width: w, height: hh, rotate: degrees(f.rot + th), opacity: op });
      else pg.drawText(encodable(font, text.value.trim()), { x, y, size: +size.value, font, color: toRgb(color.value), opacity: op, rotate: degrees(f.rot + th) });
    }
    return await doc.save();
  }, 'Watermark added. Save to keep it.');
}

/* ---------- protect with a password (AES-256), and what others may do with the file ---------- */
const sha = async (alg, data) => new Uint8Array(await crypto.subtle.digest(alg, data));
async function aesCbc(keyBytes, iv, data) {
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-CBC', false, ['encrypt']);
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, data));
}
// ISO 32000-2, algorithm 2.B: the hash behind AES-256 (revision 6) passwords. WebCrypto pads AES-CBC; the inputs here
// are whole blocks, so the extra padding block at the end is dropped.
async function hash2B(pw, salt, udata) {
  let K = await sha('SHA-256', catBytes(pw, salt, udata));
  for (let round = 0; ; round++) {
    const one = catBytes(pw, K, udata), K1 = new Uint8Array(one.length * 64);
    for (let i = 0; i < 64; i++) K1.set(one, i * one.length);
    const E = (await aesCbc(K.slice(0, 16), K.slice(16, 32), K1)).subarray(0, K1.length);
    let sum = 0; for (let i = 0; i < 16; i++) sum += E[i];
    K = await sha(['SHA-256', 'SHA-384', 'SHA-512'][sum % 3], E);
    if (round >= 63 && E[E.length - 1] <= round - 31) break;
  }
  return K.slice(0, 32);
}
// The document encrypted with the standard security handler, AES-256 (PDF 2.0, revision 6): a random file key
// encrypts every string and stream; the open password (may be empty) and the permissions password each unlock it.
async function encryptPdf(bytes, { user = '', owner = '', allow }) {
  const enc = new TextEncoder(), rnd = n => crypto.getRandomValues(new Uint8Array(n)), none = new Uint8Array(0), zero = new Uint8Array(16);
  const pwU = enc.encode(user.normalize('NFKC')).slice(0, 127), pwO = enc.encode(owner.normalize('NFKC')).slice(0, 127);
  const fek = rnd(32);
  const uVS = rnd(8), uKS = rnd(8), U = catBytes(await hash2B(pwU, uVS, none), uVS, uKS);
  const UE = (await aesCbc(await hash2B(pwU, uKS, none), zero, fek)).subarray(0, 32);
  const oVS = rnd(8), oKS = rnd(8), O = catBytes(await hash2B(pwO, oVS, U), oVS, oKS);
  const OE = (await aesCbc(await hash2B(pwO, oKS, U), zero, fek)).subarray(0, 32);
  // permission bits: 3 print, 4 change, 5 copy, 6 comment, 9 fill in forms, 10 copy for accessibility (always on),
  // 11 assemble pages, 12 print at full quality; the reserved bits are set
  let P = 0xFFFFF0C0 | 512;
  if (allow.print) P |= 4 | 2048;
  if (allow.change) P |= 8 | 1024;
  if (allow.copy) P |= 16;
  if (allow.comment) P |= 32 | 256;
  P |= 0;
  const Perms = (await aesCbc(fek, zero, catBytes(new Uint8Array(new Int32Array([P]).buffer), new Uint8Array([255, 255, 255, 255]), enc.encode('Tadb'), rnd(4)))).subarray(0, 16);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), ctx = doc.context;
  const key = await crypto.subtle.importKey('raw', fek, 'AES-CBC', false, ['encrypt']);
  const seal = async data => { const iv = rnd(16); return catBytes(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, data))); };
  const sealIn = async o => {
    if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(hexOfBytes(await seal(o.asBytes())));
    if (o instanceof PDFArray) { for (let i = 0; i < o.size(); i++) o.set(i, await sealIn(o.get(i))); return o; }
    if (o instanceof PDFDict) { for (const [k, val] of o.entries()) o.set(k, await sealIn(val)); return o; }
    return o;
  };
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (o instanceof PDFLib.PDFRawStream) {
      const t = o.dict.get(PDFName.of('Type'));
      if (t === PDFName.of('XRef') || t === PDFName.of('ObjStm')) { ctx.delete(ref); continue; }   // rewritten on save
      await sealIn(o.dict);
      ctx.assign(ref, PDFLib.PDFRawStream.of(o.dict, await seal(o.contents)));
    } else if (o instanceof PDFDict || o instanceof PDFArray) await sealIn(o);
    else if (o instanceof PDFString || o instanceof PDFHexString) ctx.assign(ref, await sealIn(o));
  }
  const ed = ctx.obj({ Filter: 'Standard', V: 5, R: 6, Length: 256, CF: { StdCF: { AuthEvent: 'DocOpen', CFM: 'AESV3', Length: 32 } }, StmF: 'StdCF', StrF: 'StdCF', P, EncryptMetadata: true });
  for (const [k, val] of [['O', O], ['U', U], ['OE', OE], ['UE', UE], ['Perms', Perms]]) ed.set(PDFName.of(k), PDFHexString.of(hexOfBytes(val)));
  ctx.trailerInfo.Encrypt = ctx.register(ed);
  const id = PDFHexString.of(hexOfBytes(rnd(16))); ctx.trailerInfo.ID = ctx.obj([id, id]);
  return await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
/* ---------- PDFs encrypted with the standard security handler: read in memory, saved back as they were ---------- */
// A PDF can open without a password and still be encrypted, with an owner password and a list of what it permits
// (Word's export to PDF can do this). pdf.js shows it; pdf-lib cannot read it. So when the person says it is theirs,
// the bytes are decrypted here, in memory, with the open password (empty, or the one typed to open the file), and
// handed to pdf-lib. Saving the original encrypts it again with the same key, /Encrypt dictionary and /ID, so its
// protection is exactly what it was; a translated copy is a new document, saved without it. The file comes from
// anyone: every length is the data's own, and the work is that of reading the file once more.

// MD5 (RFC 1321), which revisions 2 to 4 derive their keys with; Web Crypto has none. Only short inputs come here.
function md5(data) {
  const s = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21], K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32);
  const n = data.length, len = (((n + 8) >>> 6) + 1) * 64, buf = new Uint8Array(len), dv = new DataView(buf.buffer);
  buf.set(data); buf[n] = 0x80;
  dv.setUint32(len - 8, (n * 8) >>> 0, true); dv.setUint32(len - 4, Math.floor(n / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < len; off += 64) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + dv.getUint32(off + 4 * g, true)) >>> 0;
      const r = s[(i >> 4) * 4 + (i % 4)];
      A = D; D = C; C = B; B = (B + ((F << r) | (F >>> (32 - r)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, k) => ov.setUint32(4 * k, v, true));
  return out;
}
// RC4, the cipher of revisions 2 and 3 and of crypt filter V2 (the same operation encrypts and decrypts).
function rc4(key, data) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + S[i] + key[i % key.length]) & 255; const t = S[i]; S[i] = S[j]; S[j] = t; }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255; j = (j + S[i]) & 255; const t = S[i]; S[i] = S[j]; S[j] = t;
    out[k] = data[k] ^ S[(S[i] + S[j]) & 255];
  }
  return out;
}
const PDF_PAD = new Uint8Array([0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A]);
// AES-CBC decryption. The data should end in PKCS#5 padding; when a writer got it wrong, Web Crypto refuses, and a
// block that pads correctly is added after it (made by encrypting a padding block under the last block), so the
// data comes back whole, its own last bytes included.
// noPad: the data has no padding at all (the keys in /UE and /OE), so it is always read whole.
async function aesCbcDecrypt(keyBytes, iv, data, { noPad = false } = {}) {
  const ct = data.subarray(0, data.length - (data.length % 16));
  if (!ct.length) return new Uint8Array(0);
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-CBC', false, ['encrypt', 'decrypt']);
  try { if (!noPad) return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, ct)); }
  catch { /* padding that is not PKCS#5: read whole below */ }
  {
    const extra = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: ct.subarray(ct.length - 16) }, key, new Uint8Array(16).fill(16))).subarray(0, 16);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, catBytes(ct, extra)));
  }
}
// A password as the handler takes it: up to 127 bytes of UTF-8 for revisions 5 and 6, and the single bytes of
// PDFDocEncoding (Latin-1 here) for the older ones, padded to 32 with the standard padding.
const pwUtf8 = (pw, norm = true) => new TextEncoder().encode(norm ? pw.normalize('NFKC') : pw).slice(0, 127);
const pwPadded = pw => { const b = [...pw].map(c => c.charCodeAt(0) & 255).slice(0, 32); return catBytes(Uint8Array.from(b), PDF_PAD.subarray(0, 32 - b.length)); };

// The encryption a parsed PDF declares: null when it has none, { unsupported } when it is not the standard handler.
function pdfCryptOf(ctx) {
  const enc = ctx.lookup(ctx.trailerInfo.Encrypt);
  if (!(enc instanceof PDFDict)) return null;
  const get = (d, k) => d?.lookup(PDFName.of(k));
  const num = (d, k) => { const v = get(d, k); return v instanceof PDFNumber ? v.asNumber() : undefined; };
  const bytes = (d, k) => { const v = get(d, k); return v instanceof PDFString || v instanceof PDFHexString ? v.asBytes() : new Uint8Array(0); };
  const name = (d, k) => { const v = get(d, k); return v instanceof PDFName ? v.decodeText() : null; };
  if (name(enc, 'Filter') !== 'Standard') return { unsupported: name(enc, 'Filter') || 'unknown' };
  const V = num(enc, 'V') ?? 0, R = num(enc, 'R') ?? 2, P = (num(enc, 'P') ?? -1) | 0;
  let stm = 'RC4', str = 'RC4', keyLen = V === 1 || R === 2 ? 5 : Math.min(16, Math.max(5, (num(enc, 'Length') ?? 40) / 8));
  if (V >= 4) {
    const cf = get(enc, 'CF');
    const method = n => { if (!n || n === 'Identity') return 'none'; const m = name(cf instanceof PDFDict ? get(cf, n) : null, 'CFM'); return m === 'AESV2' ? 'AES128' : m === 'AESV3' ? 'AES256' : m === 'V2' ? 'RC4' : m === 'None' ? 'none' : 'unknown'; };
    stm = method(name(enc, 'StmF')); str = method(name(enc, 'StrF'));
    keyLen = V === 5 ? 32 : 16;
    if (V === 4) { const l = num(cf instanceof PDFDict ? get(cf, name(enc, 'StmF') || '') : null, 'Length'); if (l) keyLen = l > 32 ? l / 8 : l; }
  }
  if ([stm, str].includes('unknown') || ![2, 3, 4, 5, 6].includes(R)) return { unsupported: `revision ${R}` };
  const id = ctx.lookup(ctx.trailerInfo.ID), id0 = id instanceof PDFArray && id.size() ? id.lookup(0) : null;
  const em = get(enc, 'EncryptMetadata');
  return { enc, idArray: id, V, R, P, stm, str, keyLen, O: bytes(enc, 'O'), U: bytes(enc, 'U'), OE: bytes(enc, 'OE'), UE: bytes(enc, 'UE'),
    id0: id0 instanceof PDFString || id0 instanceof PDFHexString ? id0.asBytes() : new Uint8Array(0), encryptMetadata: !(em && String(em) === 'false') };
}
// The file key from a password, tried as the open (user) password and then as the permissions (owner) one; null when
// it is neither. ISO 32000-2, algorithms 2, 2.A, 6, 7, 11 and 12; revision 5 is the interim AES-256 scheme that came before PDF 2.0.
async function pdfFileKey(c, pw, norm = true) {
  if (c.R >= 5) {
    const p = pwUtf8(pw, norm), U = c.U.subarray(0, 48), hash = (salt, udata) => (c.R === 6 ? hash2B(p, salt, udata) : sha('SHA-256', catBytes(p, salt, udata)));
    const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const zero = new Uint8Array(16);
    if (c.U.length >= 48 && eq(await hash(c.U.subarray(32, 40), new Uint8Array(0)), c.U.subarray(0, 32)) && c.UE.length >= 32)
      return (await aesCbcDecrypt(await hash(c.U.subarray(40, 48), new Uint8Array(0)), zero, c.UE.subarray(0, 32), { noPad: true })).subarray(0, 32);
    if (c.O.length >= 48 && eq(await hash(c.O.subarray(32, 40), U), c.O.subarray(0, 32)) && c.OE.length >= 32)
      return (await aesCbcDecrypt(await hash(c.O.subarray(40, 48), U), zero, c.OE.subarray(0, 32), { noPad: true })).subarray(0, 32);
    return null;
  }
  const n = c.keyLen;
  const keyFor = padded => {
    const P = new Uint8Array(new Int32Array([c.P]).buffer);
    let h = md5(catBytes(padded, c.O.subarray(0, 32), P, c.id0, c.R >= 4 && !c.encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)));
    if (c.R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n));
    return h.slice(0, n);
  };
  const isUser = key => {
    if (c.R === 2) { const u = rc4(key, PDF_PAD); return u.every((v, i) => v === c.U[i]); }
    let x = rc4(key, md5(catBytes(PDF_PAD, c.id0)));
    for (let i = 1; i <= 19; i++) x = rc4(key.map(b => b ^ i), x);
    return x.every((v, i) => v === c.U[i]);
  };
  let key = keyFor(pwPadded(pw));
  if (isUser(key)) return key;
  // as the owner password: it encrypts the user password into /O
  let h = md5(pwPadded(pw));
  if (c.R >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const ok = h.slice(0, n);
  let user = c.O.subarray(0, 32);
  if (c.R === 2) user = rc4(ok, user); else for (let i = 19; i >= 0; i--) user = rc4(ok.map(b => b ^ i), user);
  key = keyFor(user);
  return isUser(key) ? key : null;
}
// The key one object's strings and streams are encrypted with: the file key itself for AES-256, otherwise the file
// key with the object's number and generation (and "sAlT" for AES) hashed together.
function pdfObjectKey(c, ref, aes) {
  if (c.R >= 5) return c.key;
  const o = ref.objectNumber, g = ref.generationNumber;
  const salt = aes ? new Uint8Array([0x73, 0x41, 0x6C, 0x54]) : new Uint8Array(0);
  return md5(catBytes(c.key, new Uint8Array([o & 255, (o >> 8) & 255, (o >> 16) & 255, g & 255, (g >> 8) & 255]), salt)).slice(0, Math.min(c.key.length + 5, 16));
}
async function pdfDecryptBytes(c, method, ref, data) {
  if (method === 'none') return data;
  if (method === 'RC4') return rc4(pdfObjectKey(c, ref, false), data);
  if (data.length < 16) return new Uint8Array(0);
  return aesCbcDecrypt(method === 'AES256' ? c.key : pdfObjectKey(c, ref, true), data.subarray(0, 16), data.subarray(16));
}
async function pdfEncryptBytes(c, method, ref, data) {
  if (method === 'none') return data;
  if (method === 'RC4') return rc4(pdfObjectKey(c, ref, false), data);
  const iv = crypto.getRandomValues(new Uint8Array(16));
  return catBytes(iv, await aesCbc(method === 'AES256' ? c.key : pdfObjectKey(c, ref, true), iv, data));
}
// A stream its own crypt filter leaves as it is (/Filter /Crypt with /Name /Identity), or metadata left in the clear.
function pdfStreamClear(c, dict) {
  const f = dict.lookup(PDFName.of('Filter')), filters = f instanceof PDFArray ? f.asArray() : f ? [f] : [];
  if (filters.some(x => x === PDFName.of('Crypt'))) return true;
  return !c.encryptMetadata && dict.lookup(PDFName.of('Type')) === PDFName.of('Metadata');
}
async function pdfCryptStrings(c, o, ref, fn, depth = 0) {
  if (depth > 64) throw new UserError('This PDF nests its objects too deeply to be read.');
  if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(hexOfBytes(await fn(c, c.str, ref, o.asBytes())));
  if (o instanceof PDFArray) { for (let i = 0; i < o.size(); i++) o.set(i, await pdfCryptStrings(c, o.get(i), ref, fn, depth + 1)); return o; }
  if (o instanceof PDFDict) {
    // a signature's /Contents is never encrypted (ISO 32000-2, 7.6.2)
    const sig = o.get(PDFName.of('Type')) === PDFName.of('Sig') || o.get(PDFName.of('ByteRange')) instanceof PDFArray;
    for (const [k, v] of o.entries()) if (!(sig && k === PDFName.of('Contents'))) o.set(k, await pdfCryptStrings(c, v, ref, fn, depth + 1));
    return o;
  }
  return o;
}

// pdf-lib's parse of an encrypted file, done twice. The first pass reads the trailer and the /Encrypt dictionary and
// sets the object streams aside (their contents are encrypted, and pdf-lib would try to read them); once the key is
// known they are decrypted, and the second pass reads them like any other. Which objects stood in the file on their
// own is noted, since only those are encrypted (an object stream's objects are not, its stream is): their strings
// and streams are decrypted after, in place.
async function pdfParseRaw(bytes, plainObjStms) {
  const { PDFParser, PDFRawStream } = window.PDFLib;
  const parser = PDFParser.forBytesWithOptions(bytes, 50, false, false);   // (yields every 50 objects, as pdf-lib does)
  const objstms = [], own = new Set();
  let cur = null, depth = 0, mode = 'own';
  const header = parser.parseIndirectObjectHeader.bind(parser), parseObject = parser.parseObject.bind(parser);
  parser.parseIndirectObjectHeader = () => (cur = header());
  parser.parseObject = () => {
    depth++;
    try {
      const o = parseObject();   // (nested objects come back through this same function, one level deeper)
      if (depth !== 1 || !cur) return o;
      const ref = cur; cur = null; mode = 'own';
      if (o instanceof PDFRawStream && o.dict.lookup(PDFName.of('Type')) === PDFName.of('ObjStm')) {
        mode = 'objstm';
        if (!plainObjStms) { objstms.push({ ref, stream: o }); return PDFDict.withContext(parser.context); }
        const plain = plainObjStms.get(ref.tag);
        return plain ? PDFRawStream.of(o.dict, plain) : PDFDict.withContext(parser.context);
      }
      return o;
    } finally { depth--; }
  };
  const assign = parser.context.assign.bind(parser.context);
  parser.context.assign = (ref, obj) => { if (mode === 'own') own.add(ref.tag); else own.delete(ref.tag); assign(ref, obj); };
  const ctx = await parser.parseDocument();
  return { ctx, objstms, own };
}
// A decrypted pdf-lib document of an encrypted PDF, and what it takes to encrypt it again; throws a UserError when
// the handler or its version is not one Inkwell reads, or no password it has opens it.
async function pdfCryptInspect(bytes) {
  const first = await pdfParseRaw(bytes, null);
  const c = pdfCryptOf(first.ctx);
  // (pdf-lib said encrypted, so a file whose /Encrypt cannot be found here is not one to read half of)
  if (!c) throw new UserError('Inkwell could not read how this PDF is encrypted.');
  if (c.unsupported) throw new UserError(`This PDF is protected in a way Inkwell can show but not change (${c.unsupported}).`);
  c.first = first;
  return c;
}
async function pdfDecrypt(bytes, passwords, c = null) {
  c ??= await pdfCryptInspect(bytes);
  const first = c.first;
  for (const pw of ['', ...passwords]) { c.key = await pdfFileKey(c, pw) || (c.R >= 5 ? await pdfFileKey(c, pw, false) : null); if (c.key) break; }
  if (!c.key) throw new UserError('This PDF needs its password before it can be changed. Open it again and type the password.');
  const plain = new Map();
  for (const { ref, stream } of first.objstms) plain.set(ref.tag, pdfStreamClear(c, stream.dict) ? stream.contents : await pdfDecryptBytes(c, c.stm, ref, stream.contents));
  const { ctx, own } = await pdfParseRaw(bytes, plain);
  const encRef = ctx.trailerInfo.Encrypt;
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!own.has(ref.tag) || (encRef instanceof PDFRef && ref.tag === encRef.tag)) continue;
    if (o instanceof window.PDFLib.PDFRawStream) {
      if (o.dict.lookup(PDFName.of('Type')) === PDFName.of('XRef')) continue;
      const clear = pdfStreamClear(c, o.dict);
      await pdfCryptStrings(c, o.dict, ref, pdfDecryptBytes);
      if (!clear) ctx.assign(ref, window.PDFLib.PDFRawStream.of(o.dict, await pdfDecryptBytes(c, c.stm, ref, o.contents)));
    } else if (o instanceof PDFDict || o instanceof PDFArray) await pdfCryptStrings(c, o, ref, pdfDecryptBytes);
    else if (o instanceof PDFString || o instanceof PDFHexString) ctx.assign(ref, await pdfCryptStrings(c, o, ref, pdfDecryptBytes));
  }
  // the decrypted document has no /Encrypt: what is saved from it is not encrypted unless pdfReencrypt does it
  c.encDict = first.ctx.lookup(first.ctx.trailerInfo.Encrypt); c.encCtx = first.ctx; c.passwords = passwords; delete c.first;
  if (encRef instanceof PDFRef) ctx.delete(encRef);
  delete ctx.trailerInfo.Encrypt;
  return { doc: new PDFDocument(ctx, false, false), crypt: c };
}
// A copy of a pdf-lib object for another document's context (the /Encrypt dictionary and the /ID array).
function pdfCopyObject(o, ctx, from, depth = 0) {
  if (depth > 16) throw new UserError('This PDF’s encryption dictionary nests too deeply.');
  if (o instanceof PDFRef) return pdfCopyObject(from.lookup(o), ctx, from, depth + 1);   // (written directly, as its value)
  if (o instanceof PDFDict) { const d = ctx.obj({}); for (const [k, v] of o.entries()) d.set(k, pdfCopyObject(v, ctx, from, depth + 1)); return d; }
  if (o instanceof PDFArray) { const a = ctx.obj([]); for (let i = 0; i < o.size(); i++) a.push(pdfCopyObject(o.get(i), ctx, from, depth + 1)); return a; }
  if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(hexOfBytes(o.asBytes()));
  return o;
}
// The saved document encrypted again as the original was: the same file key, the same /Encrypt dictionary (so its
// passwords and permissions stand as they were) and the same /ID, which the key depends on.
async function pdfReencrypt(bytes, c) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), ctx = doc.context;
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (o instanceof window.PDFLib.PDFRawStream) {
      const t = o.dict.lookup(PDFName.of('Type'));
      if (t === PDFName.of('XRef') || t === PDFName.of('ObjStm')) { ctx.delete(ref); continue; }   // written again on save
      const clear = pdfStreamClear(c, o.dict);
      await pdfCryptStrings(c, o.dict, ref, pdfEncryptBytes);
      if (!clear) ctx.assign(ref, window.PDFLib.PDFRawStream.of(o.dict, await pdfEncryptBytes(c, c.stm, ref, o.contents)));
    } else if (o instanceof PDFDict || o instanceof PDFArray) await pdfCryptStrings(c, o, ref, pdfEncryptBytes);
    else if (o instanceof PDFString || o instanceof PDFHexString) ctx.assign(ref, await pdfCryptStrings(c, o, ref, pdfEncryptBytes));
  }
  ctx.trailerInfo.Encrypt = ctx.register(pdfCopyObject(c.encDict, ctx, c.encCtx));
  if (c.idArray instanceof PDFArray) ctx.trailerInfo.ID = pdfCopyObject(c.idArray, ctx, c.encCtx);
  const out = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  // read back before it replaces the original: it must open with the same passwords, all its pages there
  const back = await pdfDecrypt(out, c.passwords || []).catch(() => null);
  if (!back || back.doc.getPageCount() !== doc.getPageCount()) throw new UserError('Inkwell could not save this encrypted PDF with its protection, so nothing was saved.');
  return out;
}
// Before the first change to a document whose permissions forbid changes (or, for a translated copy, copying its
// text): the person is asked once for that open document. Cancel leaves everything as it was.
class Declined extends UserError { constructor() { super(''); } }
// P: the permissions the file's /Encrypt gives (bit 4 changes, bit 5 copying text), as decryption will use them.
async function mayRewrite(doc, P, { copy = false } = {}) {
  if (!doc || doc.rewriteOk) return;
  if ((P & 8) && (!copy || (P & 16))) return;
  const v = await dialog({
    title: 'Change this PDF?', size: '',
    body: h('p', { text: `The author of this PDF marked it “no changes”. It opens ${doc.password ? 'with the password you typed' : 'without a password'}, so Inkwell can work on it — continue only if it’s yours or you have permission to change it.` }),
    buttons: [{ label: 'Cancel', value: null }, { label: 'It’s mine, continue', value: 'ok', primary: true }],
  });
  if (v !== 'ok') throw new Declined();
  doc.rewriteOk = true;
}
// pdf-lib's document for document d's bytes (its own, or with form entries filled in): decrypted, once the person
// agrees, when the file is encrypted.
async function libLoad(d, bytes, opts = {}) {
  const doc = S.docs[d];   // (taken now: another file may be opened while this one is read)
  try { return await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (e) { if (!/encrypt/i.test(e?.message || '')) throw e; }
  const c = await pdfCryptInspect(bytes);
  await mayRewrite(doc, c.P, opts);
  const { doc: lib, crypt } = await pdfDecrypt(bytes, doc?.password ? [doc.password] : [], c);
  if (crypt && doc) doc.crypt = crypt;
  return lib;
}
async function protectPdf() {
  if (!S.pages.length) return;
  const pw = h('input', { class: 'field-input', type: 'password', autocomplete: 'new-password' }), pw2 = h('input', { class: 'field-input', type: 'password', autocomplete: 'new-password' });
  const restrict = h('input', { type: 'checkbox' }), opw = h('input', { class: 'field-input', type: 'password', autocomplete: 'new-password' });
  const box = (label, on = true) => { const i = h('input', { type: 'checkbox', checked: on }); return [i, h('label', { class: 'check' }, i, label)]; };
  const [aPrint, lPrint] = box('Print it'), [aCopy, lCopy] = box('Copy its text and pictures'), [aChange, lChange] = box('Change it, and add or remove pages', false), [aComment, lComment] = box('Comment on it and fill in its forms');
  const rules = h('div', { class: 'stack' }, lPrint, lCopy, lChange, lComment, field('Password to change these rules', opw, 'Keep it: without it, nobody can lift the rules.'));
  const sync = () => { rules.hidden = !restrict.checked; };
  restrict.addEventListener('change', sync); sync();
  const v = await dialog({
    title: 'Protect with a password', size: '',
    body: h('div', { class: 'stack' },
      h('p', { class: 'tool-note', text: 'The copy is encrypted with AES-256. Inkwell keeps no passwords: if you forget the password, the copy cannot be opened.' }),
      h('div', { class: 'tool-row' }, field('Password to open it', pw), field('The same password again', pw2)),
      h('label', { class: 'check' }, restrict, 'Limit what others may do with it'), rules),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Save a protected copy', value: 'ok', primary: true }],
  });
  if (v !== 'ok') return;
  if (pw.value !== pw2.value) { toast('The two passwords are not the same.', 'error'); return; }
  if (!pw.value && !restrict.checked) { toast('Set a password to open it, or limit what others may do, or both.', 'error'); return; }
  if (restrict.checked && !opw.value) { toast('Set the password that changes the rules.', 'error'); return; }
  if (restrict.checked && opw.value === pw.value) { toast('Use a different password to change the rules than to open the file.', 'error'); return; }
  const allow = restrict.checked ? { print: aPrint.checked, copy: aCopy.checked, change: aChange.checked, comment: aComment.checked } : { print: true, copy: true, change: true, comment: true };
  const owner = restrict.checked ? opw.value : hexOfBytes(crypto.getRandomValues(new Uint8Array(24)));
  setBusy(true, 'Encrypting…');
  try { await offerFile(await encryptPdf(await buildPdf({ forLib: true }), { user: pw.value, owner, allow }), baseName() + '-protected.pdf', 'application/pdf'); }
  catch (e) { console.error(e); if (!(e instanceof Declined)) toast(`Couldn't protect the document. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}

/* ---------- a smaller file: pictures made smaller and saved as JPEG ---------- */
async function shrinkPdf(bytes, { maxPx, q }) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), ctx = doc.context;
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFLib.PDFRawStream)) continue;
    const d = o.dict, nm = k => { const v = d.lookup(PDFName.of(k)); return v instanceof PDFName ? v.toString().slice(1) : ''; }, num = k => d.lookup(PDFName.of(k))?.asNumber?.() || 0;
    if (nm('Subtype') !== 'Image' || ['Mask', 'Decode', 'DecodeParms', 'ImageMask'].some(k => d.has(PDFName.of(k)))) continue;   // masked or unusual pictures stay as they are
    const sm = d.lookup(PDFName.of('SMask'));   // a see-through picture stays as it is, unless its mask is solid (as many tools write it)
    if (sm) { try { if (!(sm instanceof PDFLib.PDFRawStream) || PDFLib.decodePDFRawStream(sm).decode().some(x => x !== 255)) continue; } catch { continue; } }
    const W = num('Width'), H = num('Height'), cs = nm('ColorSpace'), filter = d.lookup(PDFName.of('Filter'));
    const f = filter instanceof PDFName ? filter.toString().slice(1) : filter instanceof PDFArray && filter.size() === 1 ? String(filter.get(0)).slice(1) : '';
    if (W * H < 160000 || !(cs === 'DeviceRGB' || cs === 'DeviceGray') || o.contents.length < 60000) continue;   // small pictures are not worth it
    let source;
    try {
      if (f === 'DCTDecode') source = await createImageBitmap(new Blob([o.contents], { type: 'image/jpeg' }));
      else if (f === 'FlateDecode' && num('BitsPerComponent') === 8) {
        const raw = PDFLib.decodePDFRawStream(o).decode(), comps = cs === 'DeviceRGB' ? 3 : 1;
        if (raw.length < W * H * comps) continue;
        const id = new ImageData(W, H);
        for (let i = 0, j = 0; i < W * H; i++, j += comps) { const r = raw[j], g = comps === 3 ? raw[j + 1] : r, b = comps === 3 ? raw[j + 2] : r; id.data.set([r, g, b, 255], i * 4); }
        source = await createImageBitmap(id);
      } else continue;
    } catch { continue; }
    const k = Math.min(1, maxPx / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(source, 0, 0, w, hh); source.close?.();
    const jpeg = new Uint8Array(await (await new Promise(res => c.toBlob(res, 'image/jpeg', q))).arrayBuffer());
    if (jpeg.length >= o.contents.length * 0.9) continue;
    ctx.assign(ref, PDFLib.PDFRawStream.of(ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: w, Height: hh, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' }), jpeg));
  }
  return await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
}
async function compressPdf() {
  if (!S.pages.length) return;
  const level = selectIn([['2400', 'Best quality'], ['1600', 'Balanced'], ['1000', 'Smallest file']], '1600');
  const v = await dialog({ title: 'Reduce file size', body: h('div', { class: 'stack' }, h('p', { class: 'tool-note', text: 'Large pictures are made smaller and saved as JPEG. Text, drawings and fonts stay as they are, and the result is saved as a copy.' }), field('Pictures', level)), buttons: [{ label: 'Cancel', value: null }, { label: 'Make a smaller copy', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  setBusy(true, 'Making the file smaller…');
  try {
    const before = await buildPdf({ forLib: true }), out = await shrinkPdf(before, { maxPx: +level.value, q: { 2400: 0.85, 1600: 0.75, 1000: 0.62 }[level.value] });
    if (out.length >= before.length * 0.95) { toast(`This file is already about as small as it gets (${fmtSize(before.length)}).`); return; }
    await offerFile(out, baseName() + '-smaller.pdf', 'application/pdf');
    toast(`The smaller copy is ${fmtSize(out.length)}, down from ${fmtSize(before.length)}.`);
  } catch (e) { console.error(e); if (!(e instanceof Declined)) toast(`Couldn't make the file smaller. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}

/* ---------- the text in reading order: lines, paragraphs and headings, for Word and the reflow view ---------- */
async function pageParagraphs(pdf, n) {
  const its = (await (await pdf.getPage(n)).getTextContent()).items.filter(it => it.str && it.transform)
    .map(it => ({ s: it.str, x: it.transform[4], y: it.transform[5], h: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10, w: it.width }));
  its.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of its) { const ln = lines.at(-1); if (ln && Math.abs(ln.y - it.y) < Math.max(2, ln.h * 0.45)) { ln.parts.push(it); ln.h = Math.max(ln.h, it.h); } else lines.push({ y: it.y, h: it.h, parts: [it] }); }
  const paras = [];
  let cur = null;
  for (const ln of lines) {
    ln.parts.sort((a, b) => a.x - b.x);
    let t = '', end = null;
    for (const p of ln.parts) { if (end !== null && p.x - end > ln.h * 0.2 && !/\s$/.test(t) && !/^\s/.test(p.s)) t += ' '; t += p.s; end = p.x + p.w; }
    t = t.replace(/\s+/g, ' ').trim(); if (!t) continue;
    if (cur && cur.lastY - ln.y < cur.h * 1.75 && Math.abs(ln.h - cur.h) < cur.h * 0.2) cur.text += (/-$/.test(cur.text) ? '' : ' ') + t;
    else { cur = { h: ln.h, text: t }; paras.push(cur); }
    cur.lastY = ln.y;
  }
  return paras;
}
// Paragraph sizes against the body text's: much larger is a heading.
function headingLevel(p, body) { return p.h >= body * 1.5 ? 1 : p.h >= body * 1.18 && p.text.length < 140 ? 2 : 0; }
const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 12; };

/* ---------- export to Word: the text, with headings and a page break after each page ---------- */
async function exportWord() {
  if (!S.pages.length) return;
  setBusy(true, 'Making the Word file…');
  try {
    const pdf = S.docs[0].pdf, all = [];
    for (let i = 1; i <= pdf.numPages; i++) all.push(await pageParagraphs(pdf, i));
    const body = median(all.flat().map(p => p.h)), x = s => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const para = p => { const lv = headingLevel(p, body); return `<w:p>${lv ? `<w:pPr><w:pStyle w:val="Heading${lv}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${x(p.text)}</w:t></w:r></w:p>`; };
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const doc = `${head}<w:document ${W}><w:body>${all.map((ps, i) => ps.map(para).join('') + (i < all.length - 1 ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '')).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const style = (id, name, size, lvl) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${lvl}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
    const styles = `${head}<w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="22"/></w:rPr></w:style>${style('Heading1', 'heading 1', 32, 0)}${style('Heading2', 'heading 2', 26, 1)}</w:styles>`;
    const R = 'http://schemas.openxmlformats.org', enc = new TextEncoder();
    const parts = [
      ['[Content_Types].xml', `${head}<Types xmlns="${R}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
      ['_rels/.rels', `${head}<Relationships xmlns="${R}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
      ['word/_rels/document.xml.rels', `${head}<Relationships xmlns="${R}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['word/document.xml', doc], ['word/styles.xml', styles],
    ];
    if (!all.some(ps => ps.length)) { toast('This document has no text to export. If it is scanned, use Make searchable first.', 'error'); return; }
    await offerFile(zipStore(parts.map(([name, s]) => ({ name, bytes: enc.encode(s) }))), baseName() + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  } catch (e) { console.error(e); toast(`Couldn't make the Word file. ${e?.message || ''}`, 'error'); }
  finally { setBusy(false); }
}

/* ---------- the reflow view: the text in one readable column, for reading on a narrow window ---------- */
async function showReflow() {
  if (!S.pages.length) return;
  document.querySelector('.reflow')?.remove();
  const art = h('article'), size = { v: 17 };
  const zoom = d => { size.v = clamp(size.v + d, 13, 28); art.style.setProperty('--reflow-size', size.v + 'px'); };
  const close = () => { el.remove(); document.removeEventListener('keydown', esc, true); $('#viewer').focus?.(); };
  const esc = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  const el = h('div', { class: 'reflow', role: 'dialog', 'aria-label': 'Reflow view' },
    h('div', { class: 'reflow-head' }, h('h2', { text: S.fileName }),
      h('button', { class: 'btn outline sm', type: 'button', text: 'A−', 'aria-label': 'Smaller text', onclick: () => zoom(-1) }),
      h('button', { class: 'btn outline sm', type: 'button', text: 'A+', 'aria-label': 'Larger text', onclick: () => zoom(1) }),
      h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Close the reflow view', title: 'Close (Esc)', onclick: close }, icon('close'))),
    h('div', { class: 'reflow-body' }, art));
  document.body.append(el); document.addEventListener('keydown', esc, true); el.querySelector('button').focus();
  const pdf = S.docs[0].pdf, pages = [];
  for (let i = 1; i <= pdf.numPages; i++) pages.push(await pageParagraphs(pdf, i));
  const body = median(pages.flat().map(p => p.h));
  pages.forEach((ps, i) => {
    art.append(h('div', { class: 'pg', text: `Page ${i + 1}` }));
    for (const p of ps) { const lv = headingLevel(p, body); art.append(h(lv === 1 ? 'h2' : lv === 2 ? 'h3' : 'p', { text: p.text })); }
    if (!ps.length) art.append(h('p', { class: 'tool-note', text: 'No text on this page (it may be a picture).' }));
  });
}

/* ---------- autofill: your details, kept on this device, placed with one click ---------- */
const AUTOFILL_KEYS = [['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['address', 'Address'], ['company', 'Company'], ['other', 'Other']];
function autofillData() { const v = lsGet('inkwell.autofill'); const o = v && typeof v === 'object' ? v : {}; return Object.fromEntries(AUTOFILL_KEYS.map(([k]) => [k, typeof o[k] === 'string' ? o[k].slice(0, 300) : ''])); }
async function editAutofill() {
  const d = autofillData(); if (!d.name) d.name = authorName() === 'Inkwell user' ? '' : authorName();
  const ins = Object.fromEntries(AUTOFILL_KEYS.map(([k, label]) => [k, k === 'address' ? h('textarea', { class: 'field-input', rows: 3, 'aria-label': label }) : textIn(d[k], { 'aria-label': label })]));
  ins.address.value = d.address;
  const v = await dialog({ title: 'Your details for forms', body: h('div', { class: 'stack' }, h('p', { class: 'tool-note', text: 'Kept on this device only. With the Text tool on, Autofill places any of them with one click.' }), ...AUTOFILL_KEYS.map(([k, label]) => field(label, ins[k]))), buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  lsSet('inkwell.autofill', Object.fromEntries(AUTOFILL_KEYS.map(([k]) => [k, ins[k].value.trim().slice(0, 300)])));
  toast('Your details are saved on this device.');
}
function autofillMenu(anchor) {
  const d = autofillData(), items = AUTOFILL_KEYS.filter(([k]) => d[k]).map(([k, label]) => ({ label: `${label}: ${d[k].replace(/\s+/g, ' ')}`, run: () => startPlacement({ kind: 'text', text: d[k], size: S.style.text.size, font: S.style.text.font, color: S.style.text.color, label: label.toLowerCase() }) }));
  popMenu(anchor, [...(items.length ? [...items, { sep: true }] : []), { label: items.length ? 'Edit your details…' : 'Add your details…', run: editAutofill }], { align: 'left' });
}

/* ---------- the accessibility check ---------- */
async function accessibilityCheck() {
  if (!S.pages.length) return;
  setBusy(true, 'Checking the document…');
  let rows = [];
  try {
    const doc = await PDFDocument.load(await buildPdf({ forLib: true }), { updateMetadata: false }), cat = doc.catalog, pdf = S.docs[0].pdf;
    const title = doc.getTitle() || '', lang = cat.lookup(PDFName.of('Lang')), vp = cat.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
    const shows = vp?.lookup(PDFName.of('DisplayDocTitle'))?.asBoolean?.() === true || !!S.meta?.showTitle;
    const mark = cat.lookupMaybe(PDFName.of('MarkInfo'), PDFDict)?.lookup(PDFName.of('Marked'))?.asBoolean?.() === true, tree = !!cat.get(PDFName.of('StructTreeRoot'));
    const n = pdf.numPages, sample = Math.min(n, 30); let empty = 0;
    for (let i = 1; i <= sample; i++) { const tc = await (await pdf.getPage(i)).getTextContent(); if (tc.items.reduce((s, it) => s + (it.str || '').trim().length, 0) < 10) empty++; }
    const fields = doc.getForm().getFields(), untitled = fields.filter(f => !f.acroField.dict.get(PDFName.of('TU'))).length;
    const withAnnots = doc.getPages().filter(pg => pg.node.Annots()?.size()), unordered = withAnnots.filter(pg => pg.node.get(PDFName.of('Tabs')) !== PDFName.of('S')).length && !S.meta?.tabOrder;
    const outline = !!cat.get(PDFName.of('Outlines')), langText = S.meta?.lang || (lang ? (lang.decodeText?.() ?? String(lang)) : '');
    rows = [
      [title ? 'ok' : 'bad', 'Document title', title ? `“${title}”` : 'Screen readers announce the file name instead.', title ? null : ['Set a title…', () => showProperties()]],
      [shows ? 'ok' : 'warn', 'Title shown in the window', shows ? 'Readers show the title, not the file name.' : 'Readers show the file name.', shows ? null : ['Show the title', async () => { await ensureMeta(); S.meta = { ...S.meta, showTitle: true }; markDirty(); }]],
      [langText ? 'ok' : 'bad', 'Language', langText ? `Set to ${langText}.` : 'Screen readers cannot tell which language to speak.', langText ? null : ['Set the language…', setLanguage]],
      [mark && tree ? 'ok' : 'bad', 'Tags (structure for screen readers)', mark && tree ? 'The document is tagged.' : 'The document is not tagged. Tag it in the app that made it (for example, export from Word with tags on).', null],
      [empty ? 'bad' : 'ok', 'Real text', empty ? `${empty} of the first ${sample} pages have no text: they are pictures of text.` : 'The pages have real text.', empty ? ['Make searchable', () => makeSearchable()] : null],
      [n <= 20 || outline ? 'ok' : 'warn', 'Bookmarks', outline ? 'The document has bookmarks.' : n <= 20 ? 'Short documents do not need bookmarks.' : 'Long documents are easier to move around with bookmarks.', null],
      [untitled ? 'warn' : 'ok', 'Form field descriptions', !fields.length ? 'There are no form fields.' : untitled ? `${untitled} of ${fields.length} fields have no description for screen readers.` : 'Every field has a description.', null],
      [unordered ? 'warn' : 'ok', 'Tab order', !withAnnots.length ? 'No links, fields or comments to move between.' : unordered ? 'Tab moves between links and fields in no set order.' : 'Tab follows the document’s structure.', unordered ? ['Use the structure order', async () => { await ensureMeta(); S.meta = { ...S.meta, tabOrder: true }; markDirty(); }] : null],
    ];
  } catch (e) { console.error(e); if (!(e instanceof Declined)) toast(`Couldn't check the document. ${e?.message || ''}`, 'error'); return; }
  finally { setBusy(false); }
  const sym = { ok: '✓', warn: '!', bad: '✕' }, label = { ok: 'Passed', warn: 'Worth a look', bad: 'Needs fixing' };
  const list = h('ul', { class: 'tool-list' }, ...rows.map(([st, name, detail, fix]) => h('li', {},
    h('span', { class: 'st ' + st, role: 'img', 'aria-label': label[st], text: sym[st] }),
    h('span', { class: 'tx' }, name, h('small', { text: detail })),
    fix ? h('button', { class: 'btn outline sm', type: 'button', text: fix[0], onclick: async e => { const b = e.currentTarget; await fix[1](); if (fix[0].endsWith('…')) return; b.disabled = true; b.textContent = 'Done, saved with the document'; } }) : null)));
  await dialog({ title: 'Accessibility check', size: '', body: h('div', { class: 'stack' }, h('p', { class: 'tool-note', text: `${rows.filter(r => r[0] === 'ok').length} of ${rows.length} checks passed. Fixes are written when you save.` }), list), buttons: [{ label: 'Close', value: true, primary: true }] });
}
async function ensureMeta() {
  if (S.meta) return;
  const info = (await S.docs[0].pdf.getMetadata().catch(() => null))?.info || {};
  S.meta = { title: info.Title || '', author: info.Author || '', subject: info.Subject || '', keywords: info.Keywords || '' };
}
async function setLanguage() {
  const sel = selectIn([['en-GB', 'English (UK)'], ['en-US', 'English (US)'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['lb', 'Luxembourgish'], ['ru', 'Russian'], ['zh', 'Chinese'], ['sq', 'Albanian']], (navigator.language || 'en-GB'));
  const v = await dialog({ title: 'Document language', body: h('div', { class: 'stack' }, field('The language the document is written in', sel)), buttons: [{ label: 'Cancel', value: null }, { label: 'Set', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  await ensureMeta(); S.meta = { ...S.meta, lang: sel.value }; markDirty();
}

/* ---------- redaction, form fields, links and crop: boxes drawn with their tools ---------- */
const BOX_TOOLS = new Set(['redact', 'field', 'link']);
const FIELD_KINDS = [['text', 'Text'], ['multiline', 'Several lines'], ['check', 'Check box'], ['choice', 'Choice list'], ['signature', 'Signature']];
function toolOptions(kind, a) {
  const note = t => h('span', { class: 'tool-hint', text: t }), btn = (text, onclick, primary) => h('button', { class: 'btn sm ' + (primary ? 'primary' : 'outline'), type: 'button', text, onclick });
  if (kind === 'redact') {
    const n = redactions().length;
    return [note(n ? `${n} area${n === 1 ? '' : 's'} marked.` : 'Drag over what to remove, or find it.'), btn('Find text to redact…', findToRedact), btn(`Apply redactions${n ? ' (' + n + ')' : ''}`, applyRedactions, true)];
  }
  if (kind === 'field') {
    if (a) return [note(`${FIELD_KINDS.find(k => k[0] === a.ftype)?.[1] || 'Text'} field “${a.name}”.`), btn('Field settings…', () => editBoxProps(S.selected.key, a.id))];
    return [h('div', { class: 'seg mini', role: 'group', 'aria-label': 'Kind of field' }, ...FIELD_KINDS.map(([k, label]) => h('button', { class: 'btn', type: 'button', text: label, 'aria-pressed': String((S.fieldKind || 'text') === k), onclick: () => { S.fieldKind = k; updateOptions(); } }))),
      note('Drag where the field goes.'), btn('Find the blanks', detectFields)];
  }
  if (kind === 'link') return a ? [note(a.url || (a.page ? `Goes to page ${a.page}.` : 'Goes nowhere yet.')), btn('Link settings…', () => editBoxProps(S.selected.key, a.id))] : [note('Drag over the area that should be a link.')];
  return [note('Drag over the part of the page to keep.')];
}
function nextFieldName(ftype) {
  const used = new Set(S.pages.flatMap(p => p.annots.filter(x => x.kind === 'field').map(x => x.name)));
  const base = { check: 'Check box', choice: 'Choice', signature: 'Signature', multiline: 'Text' }[ftype] || 'Text';
  let i = 1; while (used.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}
// The settings of a form field or a link. A new link left without a target is removed: it would go nowhere.
async function editBoxProps(key, id, isNew = false) {
  const p = pageByKey(key), a = p?.annots.find(x => x.id === id); if (!a) return;
  const set = patch => commitAnnots(key, pg => { pg.annots = pg.annots.map(x => x.id === id ? touched({ ...x, ...patch }) : x); });
  if (a.kind === 'field') {
    const type = selectIn(FIELD_KINDS, a.ftype || 'text'), name = textIn(a.name), tip = textIn(a.tip || '', { placeholder: 'Read out by screen readers' });
    const opts = h('textarea', { class: 'field-input', rows: 4, placeholder: 'One choice on each line' }); opts.value = (a.options || []).join('\n');
    const req = h('input', { type: 'checkbox', checked: !!a.required }), fo = field('Choices', opts);
    const sync = () => { fo.hidden = type.value !== 'choice'; };
    type.addEventListener('change', sync); sync();
    const v = await dialog({ title: isNew ? 'New form field' : 'Form field', body: h('div', { class: 'stack' }, field('Kind', type), field('Name', name, 'Each field has its own name.'), fo, field('Description', tip), h('label', { class: 'check' }, req, 'Must be filled in')), buttons: [{ label: isNew ? 'Keep as it is' : 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
    if (v !== 'ok') return;
    const others = new Set(S.pages.flatMap(pg => pg.annots.filter(x => x.kind === 'field' && x.id !== id).map(x => x.name)));
    let nm = name.value.trim().replace(/\./g, '_') || nextFieldName(type.value); const base = nm; let k = 2; while (others.has(nm)) nm = `${base} ${k++}`;
    set({ ftype: type.value, name: nm, tip: tip.value.trim(), required: req.checked, options: opts.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 200) });
    return;
  }
  if (a.kind === 'link') {
    const n = S.pages.length, kind = selectIn([['url', 'A web address'], ['page', 'A page of this document']], a.page ? 'page' : 'url');
    const url = textIn(a.url || '', { placeholder: 'https://example.org' }), page = h('input', { class: 'field-input', type: 'number', min: 1, max: n, value: a.page || 1 });
    const fu = field('Web address', url), fp = field('Page', page, `1 to ${n}`), sync = () => { fu.hidden = kind.value !== 'url'; fp.hidden = kind.value !== 'page'; };
    kind.addEventListener('change', sync); sync();
    const v = await dialog({ title: isNew ? 'New link' : 'Link', body: h('div', { class: 'stack' }, field('Goes to', kind), fu, fp), buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
    if (v === 'ok') {
      if (kind.value === 'page') { const pn = Math.floor(+page.value); if (pn >= 1 && pn <= n) { set({ url: '', page: pn }); return; } toast(`Type a page from 1 to ${n}.`, 'error'); }
      else {
        let u = url.value.trim(); if (/^www\./i.test(u)) u = 'https://' + u;
        if (/^(https?:\/\/|mailto:)\S+$/i.test(u)) { set({ url: encodeURI(decodeURI(u)), page: 0 }); return; }
        toast('Type a web address that starts with https://, or an email address as mailto:name@example.org.', 'error');
      }
    }
    if (isNew) commitAnnots(key, pg => { pg.annots = pg.annots.filter(x => x.id !== id); });
  }
}
function addFormField(doc, pg, a) {
  const form = doc.getForm(), taken = new Set(form.getFields().map(f => f.getName()));
  let name = String(a.name || 'Field').replace(/\./g, '_'); const base = name; let k = 2; while (taken.has(name)) name = `${base} ${k++}`;
  const r = { x: a.x0, y: a.y0, width: a.x1 - a.x0, height: a.y1 - a.y0, borderColor: rgb(0.6, 0.64, 0.72), borderWidth: 1 };
  if (a.ftype === 'signature') {   // a signature field: readers offer to sign it
    const ctx = doc.context, ref = ctx.register(ctx.obj({ FT: 'Sig', T: PDFHexString.fromText(name), Type: 'Annot', Subtype: 'Widget', Rect: [a.x0, a.y0, a.x1, a.y1], F: 4, P: pg.ref, ...(a.tip ? { TU: PDFHexString.fromText(a.tip) } : {}) }));
    pg.node.addAnnot(ref); form.acroForm.addField(ref);
    return;
  }
  let f;
  if (a.ftype === 'check') { f = form.createCheckBox(name); f.addToPage(pg, r); }
  else if (a.ftype === 'choice') { f = form.createDropdown(name); f.addOptions(a.options?.length ? a.options : [' ']); f.addToPage(pg, r); }
  else { f = form.createTextField(name); if (a.ftype === 'multiline') f.enableMultiline(); f.addToPage(pg, { ...r, font: undefined }); }
  if (a.tip) f.acroField.dict.set(PDFName.of('TU'), PDFHexString.fromText(a.tip));
  if (a.required) f.enableRequired();
}
function addLinkAnnot(doc, pg, a) {
  const ctx = doc.context, target = a.page ? doc.getPages()[a.page - 1] : null;
  if (!a.url && !target) return;
  const d = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [a.x0, a.y0, a.x1, a.y1], Border: [0, 0, 0], F: 4 });
  if (a.url) d.set(PDFName.of('A'), ctx.obj({ Type: 'Action', S: 'URI', URI: PDFString.of(a.url) }));
  else d.set(PDFName.of('Dest'), ctx.obj([target.ref, PDFName.of('XYZ'), null, null, null]));
  pg.node.addAnnot(ctx.register(d));
}
// Blanks in the document's text ("______") become text fields over them.
async function detectFields() {
  let added = 0;
  const found = [];
  for (const p of S.pages) {
    if (p.doc === null) continue;
    const tc = await (await getProxy(p)).getTextContent();
    for (const it of tc.items) {
      const t = it.transform; if (!it.str || !t || Math.abs(t[1]) > 1e-3 || Math.abs(t[2]) > 1e-3) continue;
      const size = Math.hypot(t[2], t[3]) || 10;
      for (const m of it.str.matchAll(/_{5,}/g)) {
        const k = it.width / it.str.length, x0 = t[4] + m.index * k, x1 = x0 + m[0].length * k;
        if (p.annots.some(a => a.kind === 'field' && a.x0 < x1 && a.x1 > x0 && Math.abs(a.y0 - t[5]) < size)) continue;
        found.push({ p, box: { x0: r2(x0), y0: r2(t[5] - size * 0.15), x1: r2(x1), y1: r2(t[5] + size * 1.1) } });
      }
    }
  }
  if (!found.length) { toast('No blanks (lines of underscores) were found. Drag where each field goes instead.'); return; }
  commitStructure(() => { for (const { p, box } of found) { p.annots = [...p.annots, { id: nid(), type: 'box', kind: 'field', ...box, ftype: 'text', name: nextFieldName('text') }]; added++; } });
  toast(`Added ${added} text field${added === 1 ? '' : 's'} over the blanks. Check them, then save.`);
}
// Crop: the area dragged, on this page, every page or some pages.
async function cropTo(key, box) {
  const i = S.pages.findIndex(p => p.key === key), n = S.pages.length; if (i < 0) return;
  const scope = selectIn([['this', `This page (${i + 1})`], ['all', 'Every page'], ['range', 'Some pages']], 'this'), range = textIn('', { placeholder: 'Such as 1-4' }), fr = field('Pages', range);
  const sync = () => { fr.hidden = scope.value !== 'range'; }; scope.addEventListener('change', sync); sync();
  const v = await dialog({ title: 'Crop pages', body: h('div', { class: 'stack' }, h('p', { class: 'tool-note', text: 'Everything outside the area you dragged is hidden when the pages are shown and printed.' }), field('Crop', scope), fr), buttons: [{ label: 'Cancel', value: null }, { label: 'Crop', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  const which = scope.value === 'this' ? [i] : scope.value === 'all' ? [...Array(n).keys()] : pagesIn(range.value, n);
  if (!which || !which.length) { rangeError(n); return; }
  await applyToDocument('Cropping…', async bytes => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    for (const j of which) {
      const pg = doc.getPage(j), mb = pg.getMediaBox();
      const x0 = Math.max(box.x0, mb.x), y0 = Math.max(box.y0, mb.y), x1 = Math.min(box.x1, mb.x + mb.width), y1 = Math.min(box.y1, mb.y + mb.height);
      if (x1 - x0 >= 18 && y1 - y0 >= 18) pg.setCropBox(x0, y0, x1 - x0, y1 - y0);
    }
    return await doc.save();
  }, `Cropped ${which.length === 1 ? 'the page' : which.length + ' pages'}. Save to keep it.`);
}

/* ---------- redaction: marked areas removed for good ---------- */
const redactions = () => S.pages.flatMap((p, i) => p.annots.filter(a => a.type === 'box' && a.kind === 'redact').map(a => ({ i, p, a })));
const REDACT_FINDS = [
  ['email', 'Email addresses', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['phone', 'Phone numbers', /\+?\d[\d ().-]{7,}\d/g],
  ['card', 'Card numbers', /\b\d(?:[ -]?\d){12,18}\b/g],
  ['iban', 'Bank account numbers (IBAN)', /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g],
];
async function findToRedact() {
  const words = h('textarea', { class: 'field-input', rows: 4, placeholder: 'Words or phrases, one on each line' });
  const boxes = REDACT_FINDS.map(([k, label]) => { const i = h('input', { type: 'checkbox', 'data-k': k }); return [i, h('label', { class: 'check' }, i, label)]; });
  const v = await dialog({ title: 'Find text to redact', body: h('div', { class: 'stack' }, field('Find', words), ...boxes.map(b => b[1]), h('p', { class: 'tool-note', text: 'Each match is marked. Check the marks, then choose Apply redactions.' })), buttons: [{ label: 'Cancel', value: null }, { label: 'Mark them', value: 'ok', primary: true }] });
  if (v !== 'ok') return;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const res = [...words.value.split('\n').map(s => s.trim()).filter(Boolean).map(s => new RegExp(esc(s).replace(/\s+/g, '\\s+'), 'gi')),
    ...boxes.filter(([i]) => i.checked).map(([i]) => REDACT_FINDS.find(f => f[0] === i.dataset.k)[2])];
  if (!res.length) { toast('Type something to find, or tick a kind of information.', 'error'); return; }
  setBusy(true, 'Finding…');
  const found = [];
  try {
    for (const p of S.pages) {
      if (p.doc === null) continue;
      const tc = await (await getProxy(p)).getTextContent();
      for (const it of tc.items) {
        const t = it.transform; if (!it.str?.trim() || !t) continue;
        const size = Math.hypot(t[2], t[3]) || 10, flat = Math.abs(t[1]) < 1e-3 && Math.abs(t[2]) < 1e-3, k = it.width / it.str.length;
        for (const re of res) for (const m of it.str.matchAll(new RegExp(re.source, re.flags))) {
          if (re === REDACT_FINDS[1][2] && m[0].replace(/\D/g, '').length < 8) continue;   // too few digits for a phone number
          const box = flat ? { x0: r2(t[4] + m.index * k - 1), y0: r2(t[5] - size * 0.25), x1: r2(t[4] + (m.index + m[0].length) * k + 1), y1: r2(t[5] + size * 0.95) }
            : { x0: r2(Math.min(t[4], t[4] + t[0] * it.width / size) - size), y0: r2(t[5] - size), x1: r2(Math.max(t[4], t[4] + t[0] * it.width / size) + size), y1: r2(t[5] + size * 2) };   // turned text: its whole line
          found.push({ p, box });
        }
      }
    }
  } finally { setBusy(false); }
  if (!found.length) { toast('Nothing matching was found.'); return; }
  commitStructure(() => { for (const { p, box } of found) p.annots = [...p.annots, { id: nid(), type: 'box', kind: 'redact', ...box }]; });
  if (S.tool !== 'redact') setTool('redact'); else updateOptions();
  toast(`Marked ${found.length} match${found.length === 1 ? '' : 'es'}. Check them, then apply the redactions.`);
}
// Invisible text (rendering mode 3) along a line, stretched to its width, so a page made a picture can still be
// searched, selected and read aloud.
function invisibleText(pg, font, fontKey, text, { x, y, size, width, rot = 0 }) {
  const t = encodable(font, text); if (!t.trim()) return;
  const natural = font.widthOfTextAtSize(t, size), sx = natural > 0 && width > 0 ? clamp(width / natural, 0.2, 5) : 1;
  const r = rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  pg.pushOperators(PDFLib.pushGraphicsState(), PDFLib.beginText(), PDFLib.setFontAndSize(fontKey, size), PDFLib.setTextRenderingMode(PDFLib.TextRenderingMode.Invisible),
    PDFLib.setTextMatrix(sx * c, sx * s, -s, c, x, y), PDFLib.showText(font.encodeText(t)), PDFLib.endText(), PDFLib.popGraphicsState());
}
async function applyRedactions() {
  const marks = redactions();
  if (!marks.length) { toast('Mark something first: drag over it with Redact on, or use Find text to redact.', 'error'); return; }
  const strip = h('input', { type: 'checkbox', checked: true });
  const v = await dialog({ title: `Apply ${marks.length} redaction${marks.length === 1 ? '' : 's'}?`, body: h('div', { class: 'stack' },
    h('p', { text: 'What is marked is removed for good. Each page with a mark becomes a picture of itself with black boxes, so nothing under them can be recovered. The rest of its text is kept, invisible, so it can still be searched and copied; its comments and form fields become part of the picture.' }),
    h('label', { class: 'check' }, strip, 'Also remove the document’s hidden information (title, author, keywords)')),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Apply redactions', value: 'ok', primary: true, danger: true }] });
  if (v !== 'ok') return;
  const byPage = new Map(); for (const { i, a } of marks) { if (!byPage.has(i)) byPage.set(i, []); byPage.get(i).push(a); }
  await applyToDocument('Redacting…', async bytes => {
    const src = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, ...PDFJS_ASSETS }).promise;
    try {
      const doc = await PDFDocument.load(bytes, { updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica), removed = [];
      for (const [i, boxes] of [...byPage].sort((x, y) => x[0] - y[0])) {
        const page = await src.getPage(i + 1), vp = page.getViewport({ scale: 2.5, rotation: 0 });
        const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE }).promise;
        g.fillStyle = '#000';
        for (const b of boxes) { const [x0, y0, x1, y1] = vp.convertToViewportRectangle([b.x0, b.y0, b.x1, b.y1]); g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); }
        const jpeg = new Uint8Array(await (await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92))).arrayBuffer());
        const old = doc.getPage(i), [vx0, vy0, vx1, vy1] = page.view, w = vx1 - vx0, hh = vy1 - vy0;
        const np = doc.insertPage(i, [w, hh]); np.setMediaBox(vx0, vy0, w, hh); np.setRotation(old.getRotation());
        np.drawImage(await doc.embedJpg(jpeg), { x: vx0, y: vy0, width: w, height: hh });
        const fontKey = np.node.newFontDictionary(font.name, font.ref), hit = (b, q) => b.x0 < q[2] && b.x1 > q[0] && b.y0 < q[3] && b.y1 > q[1];
        for (const it of (await page.getTextContent()).items) {
          const t = it.transform; if (!it.str?.trim() || !t) continue;
          const size = Math.hypot(t[2], t[3]) || 10, ang = Math.atan2(t[1], t[0]), c = Math.cos(ang), s = Math.sin(ang);
          // the line's corners, turned with it, give its box on the page; a line touching a mark is left out whole
          const pts = [[0, -0.25], [it.width, -0.25], [it.width, 1], [0, 1]].map(([u, k]) => [t[4] + u * c - k * size * s, t[5] + u * s + k * size * c]);
          const q = [Math.min(...pts.map(pt => pt[0])), Math.min(...pts.map(pt => pt[1])), Math.max(...pts.map(pt => pt[0])), Math.max(...pts.map(pt => pt[1]))];
          if (!boxes.some(b => hit(b, q))) invisibleText(np, font, fontKey, it.str, { x: t[4], y: t[5], size, width: it.width, rot: ang * 180 / Math.PI });
        }
        doc.removePage(i + 1); removed.push(old);
      }
      purgeRemovedPages(doc, removed);   // the old pages, and everything only they used, leave the file
      if (strip.checked) { for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer']) doc.getInfoDict().delete(PDFName.of(k)); doc.catalog.delete(PDFName.of('Metadata')); }
      return await doc.save();
    } finally { src.destroy(); }
  }, `Redacted ${marks.length} area${marks.length === 1 ? '' : 's'}. Save to keep it.`);
  if (S.tool === 'redact') setTool('select');
}

/* ---------- make searchable: text recognition on scanned pages, kept as an invisible layer ---------- */
async function makeSearchable() {
  if (!S.pages.length) return;
  if (!ocrOk()) { toast("Text recognition is part of the desktop app.", "error"); return; }
  setBusy(true, 'Looking for scanned pages…');
  const todo = [];
  try {
    for (const p of S.pages) {
      if (p.doc === null) continue;
      const tc = await (await getProxy(p)).getTextContent();
      if (tc.items.reduce((s, it) => s + (it.str || '').trim().length, 0) < 20 && await drawsImage(p)) todo.push(p);
    }
  } finally { setBusy(false); }
  if (!todo.length) { toast('Every page already has text that can be searched.'); return; }
  if (!(await confirmDialog({ title: `Recognise the text on ${todo.length} page${todo.length === 1 ? '' : 's'}?`, body: `This runs on this computer and takes a few seconds a page. The languages are the ones chosen in Preferences (${ocrLangs().join(', ')}).`, ok: 'Recognise' }))) return;
  const results = new Map();
  for (const p of todo) { const r = await recognise(p); if (r?.lines?.length) results.set(p.key, r); }
  if (!results.size) { toast('No text was recognised on those pages.', 'error'); return; }
  const idx = new Map(S.pages.map((p, i) => [p.key, i]));
  await applyToDocument('Adding the text…', async bytes => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica);
    for (const [key, r] of results) {
      const pg = doc.getPage(idx.get(key)), fontKey = pg.node.newFontDictionary(font.name, font.ref);
      for (const ln of r.lines) invisibleText(pg, font, fontKey, ln.text, { x: ln.x, y: ln.y, size: ln.size, width: ln.rot % 180 ? ln.box[3] - ln.box[1] : ln.box[2] - ln.box[0], rot: ln.rot || 0 });
    }
    return await doc.save();
  }, `${results.size} page${results.size === 1 ? ' is' : 's are'} now searchable. Save to keep it.`);
}

/* ---------- compare: what changed from another version, word by word ---------- */
// Words with their boxes in page space, from the text pdf.js reads.
async function pageWords(pdf, n) {
  const out = [];
  for (const it of (await (await pdf.getPage(n)).getTextContent()).items) {
    const t = it.transform; if (!it.str?.trim() || !t) continue;
    const size = Math.hypot(t[2], t[3]) || 10, flat = Math.abs(t[1]) < 1e-3 && Math.abs(t[2]) < 1e-3, k = it.width / it.str.length;
    for (const m of it.str.matchAll(/\S+/g)) out.push({ t: m[0], box: flat ? [t[4] + m.index * k, t[5] - size * 0.2, t[4] + (m.index + m[0].length) * k, t[5] + size * 0.85] : null });
  }
  return out;
}
// The longest run of words both share, and what is left over on each side: [['=' | '-' | '+', index]].
function diffWords(A, B) {
  const n = A.length, m = B.length;
  if (n * m > 6e6) return [...A.map((_, i) => ['-', i]), ...B.map((_, j) => ['+', j])];   // too large to line up word by word
  const L = new Uint32Array((n + 1) * (m + 1)), at = (i, j) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[at(i, j)] = A[i] === B[j] ? L[at(i + 1, j + 1)] + 1 : Math.max(L[at(i + 1, j)], L[at(i, j + 1)]);
  const ops = []; let i = 0, j = 0;
  while (i < n && j < m) { if (A[i] === B[j]) { ops.push(['=', i]); i++; j++; } else if (L[at(i + 1, j)] >= L[at(i, j + 1)]) ops.push(['-', i++]); else ops.push(['+', j++]); }
  while (i < n) ops.push(['-', i++]);
  while (j < m) ops.push(['+', j++]);
  return ops;
}
async function compareFiles() {
  if (!S.pages.length) return;
  const [f] = await pickFiles('application/pdf,.pdf', false); if (!f) return;
  setBusy(true, 'Comparing…');
  let other;
  try {
    try { other = await pdfjsLib.getDocument({ data: f.bytes.slice(), isEvalSupported: false, ...PDFJS_ASSETS }).promise; }
    catch (e) { toast(`Couldn't read ${f.name}. ${openErrorText(e)}`, 'error'); return; }
    const mine = S.docs[0].pdf, n = Math.max(mine.numPages, other.numPages), boxes = new Map(), changes = [];
    for (let i = 1; i <= n; i++) {
      const a = i <= other.numPages ? await pageWords(other, i) : [], b = i <= mine.numPages ? await pageWords(mine, i) : [];
      const ops = diffWords(a.map(w => w.t), b.map(w => w.t)), key = S.pages[i - 1]?.key;
      let del = [], ins = [];
      const flush = () => { if (del.length || ins.length) changes.push({ page: i, removed: del.join(' '), added: ins.join(' ') }); del = []; ins = []; };
      for (const [op, k] of ops) {
        if (op === '=') { flush(); continue; }
        if (op === '-') del.push(a[k].t); else { ins.push(b[k].t); if (key && b[k].box) { if (!boxes.has(key)) boxes.set(key, []); boxes.get(key).push(b[k].box); } }
      }
      flush();
    }
    S.compare = { name: f.name, boxes, changes };
    for (const p of S.pages) renderOverlays(p);
    showCompareChip();
    if (!changes.length) toast(`No differences in the text from ${f.name}.`);
    else listChanges();
  } finally { setBusy(false); other?.destroy(); }
}
function drawCompare(p, v, vp) {
  for (const b of S.compare?.boxes.get(p.key) || []) { const [l, t, r, bt] = boxView({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }, vp); v.hl.append(sv('rect', { x: l, y: t, width: r - l, height: bt - t, class: 'cmp-add' })); }
}
function showCompareChip() {
  document.querySelector('.cmp-chip')?.remove();
  if (!S.compare) return;
  const n = S.compare.changes.length;
  document.body.append(h('div', { class: 'cmp-chip', role: 'status' }, h('span', { class: 'dot', 'aria-hidden': 'true' }),
    h('span', { text: `${n} difference${n === 1 ? '' : 's'} from ${S.compare.name}` }),
    h('button', { class: 'btn outline sm', type: 'button', text: 'List', onclick: listChanges }),
    h('button', { class: 'btn sm', type: 'button', text: 'Clear', onclick: () => { S.compare = null; document.querySelector('.cmp-chip')?.remove(); for (const p of S.pages) renderOverlays(p); } })));
}
async function listChanges() {
  const c = S.compare; if (!c) return;
  const list = h('ul', { class: 'tool-list' }, ...c.changes.slice(0, 500).map(ch => h('li', {},
    h('span', { class: 'tx' }, `Page ${ch.page}`, ch.removed ? h('small', { text: `Removed: ${ch.removed}` }) : null, ch.added ? h('small', { text: `Added: ${ch.added}` }) : null),
    h('button', { class: 'btn outline sm', type: 'button', text: 'Show', onclick: e => { e.currentTarget.closest('.modal')?.querySelector('.sheet-head .btn')?.click(); goToPage(Math.min(ch.page, S.pages.length) - 1); } }))));
  await dialog({ title: `Differences from ${c.name}`, size: '', body: h('div', { class: 'stack' }, h('p', { class: 'tool-note', text: 'This document compared with the other one: words added here are shaded green on the pages.' }), list), buttons: [{ label: 'Close', value: true, primary: true }] });
}

/* ---------- translate: the text of the pages in another language, worked out on this computer ---------- */
// Bergamot, the engine of Firefox Translations, runs in a worker (src/translate-worker.js, vendor/bergamot), so the page
// never waits for it. Each language's model is downloaded by the desktop app the first time it is needed, once the
// person agrees, and kept on this computer (electron/translation.js); a pair without English goes through English. The
// panel on the right shows the current page's paragraphs (pageParagraphs, as for Word and the reflow view) in the
// chosen language and follows the page being read. The document itself is never changed. The web edition has neither
// the engine nor the downloads, so it shows none of this.
const TR_NAMES = {
  af: 'Afrikaans', ar: 'Arabic', az: 'Azerbaijani', be: 'Belarusian', bg: 'Bulgarian', bn: 'Bengali', bs: 'Bosnian', ca: 'Catalan', cs: 'Czech',
  da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish', et: 'Estonian', eu: 'Basque', fa: 'Persian', fi: 'Finnish', fr: 'French',
  gl: 'Galician', gu: 'Gujarati', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian', hu: 'Hungarian', id: 'Indonesian', is: 'Icelandic', it: 'Italian',
  ja: 'Japanese', kn: 'Kannada', ko: 'Korean', lt: 'Lithuanian', lv: 'Latvian', ml: 'Malayalam', mr: 'Marathi', ms: 'Malay', nb: 'Norwegian Bokmål',
  nl: 'Dutch', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', sk: 'Slovak', sl: 'Slovenian', sq: 'Albanian', sr: 'Serbian',
  sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tl: 'Tagalog', tr: 'Turkish', ug: 'Uyghur', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese',
  'zh-Hans': 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)',
};
// The languages most people ask for, listed first in the pickers.
const TR_MAIN = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'tr', 'ar', 'zh-Hans', 'ja', 'ko', 'hi'];
var translateOpen = false;   // var: the other panels ask about it before this line has run
const tr = {
  list: null, listP: null,             // what the desktop app can download: "fr_en" -> { from, to, size, downloaded, onDisk }
  from: 'auto', to: 'en', detected: null,
  worker: null, pending: new Map(), seq: 0, loaded: [], idle: null, queue: Promise.resolve(),
  cache: new Map(),                    // translated paragraphs, by languages and text
  token: 0, shown: -1, current: null, follow: 0, sel: null, all: null, asking: null, declined: new Set(),
  copy: false,                         // a translated copy is being made (trSaveCopy)
};
const translateOk = () => !!localModels.translate && typeof native?.translation?.list === 'function' && typeof Worker === 'function' && typeof WebAssembly === 'object';
const trName = c => TR_NAMES[c] || c;
const trKey = (from, to) => `${from}_${to}`;
// The models a translation needs: one, or two through English.
const trChain = (from, to) => from === 'en' || to === 'en' ? [[from, to]] : [[from, 'en'], ['en', to]];
const trChainKey = (from, to) => trChain(from, to).map(([a, b]) => trKey(a, b)).join('+');

// Which language a page is in. Most scripts belong to one or two languages; text in Latin letters is told by its most
// frequent short words, as for read aloud (STOPWORDS), with more languages. 'und' when it is too little to tell.
const TR_STOPWORDS = {
  pl: 'w z na do że nie się jest to od jak po co ale są dla przez oraz tak jego',
  tr: 've bir bu için ile olarak çok daha gibi ama kadar sonra olan olduğu değil var',
  cs: 'je se v na že to s z do jako by ale jsou pro jeho které který',
  sv: 'och att det som en är på för med av till inte har om jag',
  da: 'og at det som en er på for med af til ikke har den de',
  nb: 'og at det som en er på for med av til ikke har den jeg',
  fi: 'ja on ei se että oli hän mutta tai kun myös ovat joka',
  hu: 'az és hogy nem is egy meg van csak már még volt ez',
  ro: 'și în la cu pe care din este nu că mai sau sunt pentru',
  id: 'dan yang di ini itu dengan untuk tidak dari dalam akan pada juga ke adalah',
  vi: 'và của là có không được trong cho những một các với này đã người',
  ca: 'el la de que els les amb per una són del al però més és',
  sq: 'të në dhe për që një nga është janë nuk ose por edhe kjo ky si me më do se ka',
};
const TR_STOPSETS = { ...STOPSETS, ...Object.fromEntries(Object.entries(TR_STOPWORDS).map(([k, v]) => [k, new Set(v.split(' '))])) };
// Characters written differently in traditional and simplified Chinese.
const HANT = /[這們個來說國會為與對時學後經發動點關開實體現長間種樣還進機當應總頭東車書業電話處從麼]/gu;
const HANS = /[这们个来说国会为与对时学后经发动点关开实体现长间种样还进机当应总头东车书业电话处从么]/gu;
function trDetect(text) {
  const sample = String(text).slice(0, 6000), letters = sample.match(/\p{L}/gu) || [];
  if (letters.length < 2) return 'und';
  const count = re => (sample.match(re) || []).length, share = re => count(re) / letters.length;
  if (share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.05) return 'ja';
  if (share(/\p{Script=Hangul}/gu) > 0.3) return 'ko';
  if (share(/\p{Script=Han}/gu) > 0.3) return count(HANT) > count(HANS) ? 'zh-Hant' : 'zh-Hans';
  if (share(/\p{Script=Cyrillic}/gu) > 0.3) {
    if (/[іїєґ]/iu.test(sample)) return 'uk';
    if (/ў/iu.test(sample)) return 'be';
    if (/[ђћџљњј]/iu.test(sample)) return 'sr';
    return count(/ъ/giu) > letters.length * 0.01 && !/[ыэ]/iu.test(sample) ? 'bg' : 'ru';
  }
  if (share(/\p{Script=Arabic}/gu) > 0.3) return /[ےںٹڈڑ]/u.test(sample) ? 'ur' : /[ېۆۇۈ]/u.test(sample) ? 'ug' : /[پچژگ]/u.test(sample) ? 'fa' : 'ar';
  for (const [re, lang] of [[/\p{Script=Greek}/gu, 'el'], [/\p{Script=Hebrew}/gu, 'he'], [/\p{Script=Devanagari}/gu, 'hi'], [/\p{Script=Thai}/gu, 'th'],
    [/\p{Script=Bengali}/gu, 'bn'], [/\p{Script=Tamil}/gu, 'ta'], [/\p{Script=Telugu}/gu, 'te'], [/\p{Script=Kannada}/gu, 'kn'],
    [/\p{Script=Malayalam}/gu, 'ml'], [/\p{Script=Gujarati}/gu, 'gu']]) if (share(re) > 0.3) return lang;
  if (share(/\p{Script=Latin}/gu) < 0.5) return 'und';
  const score = {};
  for (const w of sample.toLowerCase().match(/\p{L}+/gu) || []) for (const [k, set] of Object.entries(TR_STOPSETS)) if (set.has(w)) score[k] = (score[k] || 0) + 1;
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  if (!best || best[1] < 2) return 'und';
  return (score.en || 0) >= best[1] * 0.8 ? 'en' : best[0];
}

// The list of models the desktop app knows, and which of them are here.
function trLoadList(fresh = false) {
  if (tr.list && !fresh) return Promise.resolve(tr.list);
  tr.listP ??= native.translation.list().then(l => { tr.list = new Map(l.map(p => [trKey(p.from, p.to), p])); return tr.list; }).finally(() => { tr.listP = null; });
  return tr.listP;
}
function trLangs() {
  const set = new Set(['en']);
  for (const p of tr.list?.values() || []) { set.add(p.from); set.add(p.to); }
  return [...set];
}
// The language to translate into: the last one chosen, else the system's, else English.
function trDefaultTo() {
  const langs = trLangs(), saved = lsGet('inkwell.translateTo');
  if (typeof saved === 'string' && langs.includes(saved)) return saved;
  const [l, ...rest] = String(navigator.language || 'en').toLowerCase().split('-');
  const sys = l === 'zh' ? (rest.some(x => ['tw', 'hk', 'mo', 'hant'].includes(x)) ? 'zh-Hant' : 'zh-Hans') : l === 'no' || l === 'nn' ? 'nb' : l;
  return langs.includes(sys) ? sys : 'en';
}
function trFillPickers() {
  const langs = trLangs(), main = TR_MAIN.filter(l => langs.includes(l));
  const more = langs.filter(l => !main.includes(l)).sort((a, b) => trName(a).localeCompare(trName(b)));
  const groups = () => [h('optgroup', { label: 'Most used' }, ...main.map(l => h('option', { value: l, text: trName(l) }))),
    more.length ? h('optgroup', { label: 'More languages' }, ...more.map(l => h('option', { value: l, text: trName(l) }))) : null];
  $('#trFrom').replaceChildren(h('option', { value: 'auto', text: 'Detect the language' }), ...groups());
  $('#trTo').replaceChildren(...groups());
  if (tr.from !== 'auto' && !langs.includes(tr.from)) tr.from = 'auto';
  tr.to = trDefaultTo();
  $('#trFrom').value = tr.from; $('#trTo').value = tr.to;
  trDetectedLabel();
}
function trDetectedLabel() {
  const o = $('#trFrom option[value="auto"]');
  if (o) o.textContent = tr.detected && tr.detected !== 'und' ? `Detected: ${trName(tr.detected)}` : 'Detect the language';
}

// The download a pair of languages still needs: the models, their languages and their size.
function trMissing(from, to) {
  return trChain(from, to).filter(([a, b]) => !tr.list?.get(trKey(a, b))?.downloaded);
}
function trNeeds(missing, dict = null) {
  const langs = [...new Set(missing.flat().filter(c => c !== 'en'))].map(trName);
  const bytes = missing.reduce((s, [a, b]) => s + (tr.list?.get(trKey(a, b))?.size || 0), 0) + (dict?.size || 0);
  // (only the spelling dictionary missing: the question names it)
  const what = langs.length ? langs.join(' and ') : dict ? `the ${trName(dict.lang)} spelling dictionary` : '';
  return { what, n: langs.length || 1, mb: Math.max(1, Math.round(bytes / 1048576)), how: missing.map(([a, b]) => `${trName(a)} to ${trName(b)}`).join(' and '), dict };
}
// The spelling dictionary of the language a copy is made in, where there is one and it is not on this computer.
function trDictMissing(to) {
  const d = [...(tr.list?.values() || [])].find(p => p.to === to && p.dict)?.dict;
  return d && !d.downloaded ? { lang: to, size: d.size, license: d.license } : null;
}
// 'ok' once the models are here; 'declined' or 'missing' (when it may not ask) otherwise. With `spelling` (a translated
// copy), the language's spelling dictionary is asked for too, in the same question; declined on its own, the copy is
// made without the check.
async function trReady(from, to, ask, spelling = false) {
  await trLoadList();
  let missing = trMissing(from, to);
  const dict = spelling ? trDictMissing(to) : null;
  if (!missing.length) { if (dict && ask === true) await trAskDownload([], dict); return 'ok'; }
  if (missing.some(([a, b]) => !tr.list.has(trKey(a, b)))) return 'unsupported';
  const key = trChainKey(from, to);
  if (!ask || (ask === 'auto' && tr.declined.has(key))) return 'missing';
  const got = await trAskDownload(missing, dict);
  missing = trMissing(from, to);
  if (got && !missing.length) { tr.declined.delete(key); return 'ok'; }
  tr.declined.add(key);
  return 'declined';
}
// The download question, then its progress, in one card. Resolves true once the models are on this computer.
function trAskDownload(missing, dict = null) {
  tr.asking ??= new Promise(resolve => {
    const need = trNeeds(missing, dict), tid = nid('tt');
    const title = h('h2', { id: tid }), x = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Close', title: 'Close' }, icon('close'));
    const body = h('div', { class: 'upd-body' }), foot = h('div', { class: 'sheet-foot' }), live = h('div', { class: 'upd-live', role: 'status' });
    const sheet = h('div', { class: 'sheet small upd tr-dl', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid }, h('div', { class: 'sheet-head' }, title, x), body, foot, live);
    const m = h('div', { class: 'modal' }, sheet);
    let state = '', off = null, settled = false, bar = null, pct = null, mb = null;
    const end = ok => { if (settled) return; settled = true; off?.(); m.remove(); resolve(ok); };
    // Escape, the backdrop, X and Cancel end here; a download under way stops.
    const onCancel = () => { if (state === 'downloading') native.translation.cancel(); end(false); };
    const shut = () => closeModal(m);
    m.addEventListener('pointerdown', e => { if (e.target === m) shut(); });
    x.addEventListener('click', shut);
    const btn = (label, primary, onclick) => h('button', { class: 'btn ' + (primary ? 'primary' : 'outline'), type: 'button', text: label, onclick });
    const render = (s, o = {}) => {
      state = s;
      let kids = [], buttons = [];
      if (s === 'ask' && !missing.length) {
        title.textContent = `Download ${need.what}?`;
        kids = [h('p', { text: `Checking the spelling of a translated copy needs a one-time download of about ${need.mb} MB. Download?` }),
          h('p', { class: 'tool-note', text: `The dictionary is one of the Hunspell dictionaries collected by Titus Wormer (licence: ${dict.license}), downloaded from the npm registry, and stays on this computer. Without it, the copy is made without a spelling check.` })];
        buttons = [btn('Not now', false, shut), btn('Download', true, download)];
      } else if (s === 'ask') {
        title.textContent = `Download ${need.what}?`;
        kids = [h('p', { text: `${need.what} translation needs a one-time download of about ${need.mb} MB. Download?` }),
          h('p', { class: 'tool-note', text: `For translating ${need.how}. The model comes from Mozilla (Firefox Translations) and stays on this computer, so translating works offline from then on. Your text is never sent anywhere.${dict ? ` With it comes the ${trName(dict.lang)} spelling dictionary that checks a translated copy (a Hunspell dictionary from the npm registry, licence: ${dict.license}).` : ''}` })];
        buttons = [btn('Cancel', false, shut), btn('Download', true, download)];
      } else if (s === 'downloading') {
        title.textContent = `Downloading ${need.what}`;
        bar = h('div', { class: 'upd-bar indet', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-labelledby': tid }, h('div', { class: 'upd-fill' }));
        pct = h('span', { text: 'Starting…' }); mb = h('span', {});
        kids = [bar, h('div', { class: 'upd-meta' }, pct, mb)];
        buttons = [btn('Cancel', false, shut)];
      } else {
        title.textContent = `Couldn't download ${need.what}`;
        kids = [h('p', { class: 'upd-err', text: o.message || 'Something went wrong. Try again later.' })];
        buttons = [btn('Close', false, shut), btn('Try again', true, download)];
      }
      live.textContent = title.textContent;
      body.replaceChildren(...kids);
      foot.replaceChildren(h('div', { class: 'spacer' }), ...buttons);
      if (!sheet.contains(document.activeElement) || document.activeElement === sheet) ($('.btn.primary', foot) || $('.btn', foot))?.focus();
    };
    async function download() {
      render('downloading');
      off ??= native.translation.onProgress(p => {
        if (state !== 'downloading' || !p?.total) return;
        const n = Math.min(100, Math.floor(p.received / p.total * 100));
        bar.classList.remove('indet'); bar.firstChild.style.width = n + '%'; bar.setAttribute('aria-valuenow', String(n));
        pct.textContent = n + '%'; mb.textContent = `${fmtMB(p.received)} of ${fmtMB(p.total)}`;
      });
      let r;
      try { r = await native.translation.download(missing.map(([from, to]) => ({ from, to })), dict?.lang ?? null); } catch (e) { r = { ok: false, reason: e?.message || String(e) }; }
      if (settled) return;
      await trLoadList(true).catch(() => {});
      // (only the dictionary asked for, and it could not be had: said here; with models, the copy's summary says it)
      if (r?.ok && !missing.length && r.dictionary === false) render('error', { message: r.dictReason });
      else if (r?.ok) { closeModal(m, true); end(true); toast(`${need.what[0].toUpperCase() + need.what.slice(1)} ${need.n > 1 ? 'are' : 'is'} downloaded.`); }
      else if (!r?.canceled) render('error', { message: r?.reason });
    }
    document.body.append(m);
    openModal(m, onCancel);
    render('ask');
  }).finally(() => { tr.asking = null; });
  return tr.asking;
}

// The worker, started when first needed and ended after a few idle minutes, which frees the models' memory.
function trWorker() {
  clearTimeout(tr.idle); tr.idle = null;
  if (!tr.worker) {
    const w = tr.worker = new Worker(new URL('./translate-worker.js', import.meta.url), { name: 'translate' });
    tr.loaded = [];
    w.onmessage = ({ data: m }) => { const p = tr.pending.get(m?.id); if (!p) return; tr.pending.delete(m.id); if (m.type === 'error') p.rej(new Error(m.message)); else p.res(m); };
    w.onerror = e => { e.preventDefault?.(); trStop(e.message || 'The translation engine stopped.'); };
  }
  return tr.worker;
}
function trCall(msg, transfer = []) {
  const w = trWorker(), id = ++tr.seq;
  return new Promise((res, rej) => { tr.pending.set(id, { res, rej }); w.postMessage({ ...msg, id }, transfer); });
}
function trStop(reason = 'Stopped.') {
  clearTimeout(tr.idle); tr.idle = null;
  tr.worker?.terminate(); tr.worker = null; tr.loaded = [];
  for (const p of tr.pending.values()) p.rej(new Error(reason));
  tr.pending.clear();
}
function trIdle() { clearTimeout(tr.idle); if (tr.worker) tr.idle = setTimeout(() => trStop(), 180000); }
// Translations run one after another, so a model is never loaded twice.
function trSerial(fn) { const run = tr.queue.then(fn, fn); tr.queue = run.catch(() => {}); return run; }
async function trLoadModels(chain) {
  for (const [from, to] of chain) {
    const key = trKey(from, to);
    if (tr.loaded.includes(key)) continue;
    const m = await native.translation.model({ from, to });
    // the worker takes the bytes over, so each file needs a buffer of its own
    const own = u => (u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u : u.slice()).buffer;
    const files = { model: own(m.model), lex: m.lex ? own(m.lex) : null, vocab: m.vocab.map(own) };
    await trCall({ type: 'load', key, from, to, files, precision: m.precision }, [files.model, ...(files.lex ? [files.lex] : []), ...files.vocab]);
    tr.loaded.push(key);
  }
  // the models in use, and the last other one, so switching back and forth between two languages does not reload
  const using = chain.map(([a, b]) => trKey(a, b)), keep = [...using, ...tr.loaded.filter(k => !using.includes(k)).slice(-1)];
  if (keep.length < tr.loaded.length) { await trCall({ type: 'keep', keys: keep }); tr.loaded = tr.loaded.filter(k => keep.includes(k)); }
}
// html: the texts are HTML with inline tags (a translated copy's styled words), which come back around the words they
// became.
function trTranslate(from, to, texts, { html = false } = {}) {
  const chain = trChain(from, to), tag = trChainKey(from, to) + (html ? '\nhtml\n' : '\n');
  return trSerial(async () => {
    const out = texts.map(t => tr.cache.get(tag + t)), todo = out.flatMap((t, i) => t == null ? [i] : []);
    if (todo.length) {
      await trLoadModels(chain);
      const r = await trCall({ type: 'translate', keys: chain.map(([a, b]) => trKey(a, b)), texts: todo.map(i => texts[i]), html });
      todo.forEach((i, j) => { out[i] = r.texts[j]; tr.cache.set(tag + texts[i], r.texts[j]); });
      while (tr.cache.size > 4000) tr.cache.delete(tr.cache.keys().next().value);   // the oldest first
    }
    if (!translateOpen && !tr.all && !tr.copy) trIdle();
    return out;
  });
}

// One page in the chosen languages. state: 'done', 'empty' (no text), 'same' (already in that language), 'unknown',
// 'missing' or 'declined' (the model is not downloaded), 'unsupported' or 'error'. onFrom hears the page's language
// as soon as it is known, before any download question.
async function trPage(p, ask, onFrom = null) {
  const paras = p.doc === null ? [] : await pageParagraphs(S.docs[p.doc].pdf, p.index + 1);
  if (!paras.length) return { state: 'empty' };
  const from = tr.from === 'auto' ? trDetect(paras.map(x => x.text).join('\n')) : tr.from, to = tr.to;
  onFrom?.(from);
  if (from === 'und') return { state: 'unknown', from, to, paras };
  if (from === to) return { state: 'same', from, to, paras };
  const ready = await trReady(from, to, ask);
  if (ready !== 'ok') return { state: ready, from, to, paras };
  try { return { state: 'done', from, to, paras, texts: await trTranslate(from, to, paras.map(x => x.text)) }; }
  catch (e) { console.error('translate', e); trLoadList(true).catch(() => {}); return { state: 'error', from, to, paras, message: e?.message || '' }; }
}
function trRender(i, r) {
  const nodes = [h('div', { class: 'tr-page', text: r.state === 'done' ? `Page ${i + 1} · ${trName(r.from)} to ${trName(r.to)}` : `Page ${i + 1}` })];
  const msg = (text, cls = '') => h('p', { class: 'tr-msg' + cls, text });
  if (r.state === 'busy') nodes.push(h('div', { class: 'upd-bar indet tr-busy', role: 'progressbar', 'aria-label': 'Translating' }, h('div', { class: 'upd-fill' })));
  else if (r.state === 'done') {
    const body = median(r.paras.map(p => p.h));
    r.texts.forEach((t, j) => { if (t) nodes.push(h(headingLevel(r.paras[j], body) ? 'h3' : 'p', { class: 'tr-para', text: t })); });
  } else if (r.state === 'empty') {
    nodes.push(msg(ocrOk() ? 'This page has no text to translate. If it is a scan, Make searchable can recognise its text first.' : 'This page has no text to translate.'));
    if (ocrOk()) nodes.push(h('button', { class: 'btn sm outline', type: 'button', text: 'Make searchable', onclick: () => makeSearchable() }));
  } else if (r.state === 'same') nodes.push(msg(`This page is already in ${trName(r.to)}.`));
  else if (r.state === 'unknown') nodes.push(msg('Inkwell could not tell which language this page is in. Choose it under From.'));
  else if (r.state === 'missing' || r.state === 'declined') {
    const need = trNeeds(trMissing(r.from, r.to));
    nodes.push(msg(`${need.what} translation needs a one-time download of about ${need.mb} MB.`),
      h('button', { class: 'btn sm primary', type: 'button', text: 'Download…', onclick: () => { tr.declined.delete(trChainKey(r.from, r.to)); trShowPage(); } }));
  } else if (r.state === 'unsupported') nodes.push(msg(`Inkwell has no model to translate ${trName(r.from)} to ${trName(r.to)}.`));
  else nodes.push(msg(`Couldn't translate this page. ${r.message || ''}`.trim(), ' tr-err'), h('button', { class: 'btn sm outline', type: 'button', text: 'Try again', onclick: () => trShowPage() }));
  $('#trBody').replaceChildren(...nodes);
}
async function trShowPage() {
  if (!translateOpen || !S.pages.length) return;
  const i = S.cur, p = S.pages[i], token = ++tr.token;
  tr.shown = i;
  trRender(i, { state: 'busy' });
  const heard = from => { if (token === tr.token && tr.from === 'auto') { tr.detected = from; trDetectedLabel(); } };
  let r;
  try { r = await trPage(p, 'auto', heard); } catch (e) { r = { state: 'error', message: e?.message || '' }; }
  if (token !== tr.token || !translateOpen) return;
  if (r.state === 'empty' && tr.from === 'auto') { tr.detected = null; trDetectedLabel(); }
  tr.current = r;
  trRender(i, r);
}
// Called whenever the current page changes (updateNav): the panel follows, once scrolling settles.
function trFollow() {
  if (!translateOpen) return;
  clearTimeout(tr.follow);
  tr.follow = setTimeout(() => { if (S.cur !== tr.shown) trShowPage(); }, 200);
}
// A new document (or the same one rebuilt, as by Make searchable): its own languages, from its own first page.
function trDocument() {
  if (tr.all) tr.all.stop = true;
  tr.from = 'auto'; tr.detected = null; tr.sel = null; tr.current = null; tr.shown = -1;
  if (!translateOpen) return;
  $('#trFrom').value = 'auto'; trDetectedLabel(); trRenderSel(); trShowPage();
}

// The selected text, translated in a card above the page's translation.
function trRenderSel() {
  const box = $('#trSel'), s = tr.sel;
  box.hidden = !s;
  if (!s) { box.replaceChildren(); return; }
  const head = s.state === 'done' ? `Selected text · ${trName(s.from)} to ${trName(s.to)}` : 'Selected text';
  const kids = [h('div', { class: 'tr-sel-head' }, h('span', { text: head }),
    s.state === 'done' ? h('button', { class: 'btn icon sm', type: 'button', 'aria-label': 'Copy the translated selection', title: 'Copy', onclick: () => copyText(s.text) }, icon('copy')) : null,
    h('button', { class: 'btn icon sm', type: 'button', 'aria-label': 'Close the selected text', title: 'Close', onclick: () => { tr.sel = null; trRenderSel(); } }, icon('close'))),
  h('p', { class: 'tr-sel-src', text: s.src })];
  if (s.state === 'busy') kids.push(h('div', { class: 'upd-bar indet tr-busy', role: 'progressbar', 'aria-label': 'Translating' }, h('div', { class: 'upd-fill' })));
  else if (s.state === 'done') kids.push(h('p', { class: 'tr-para', text: s.text }));
  else kids.push(h('p', { class: 'tr-msg', text: s.message }));
  box.replaceChildren(h('section', { class: 'tr-sel', 'aria-label': 'Selected text' }, ...kids));
}
async function trSelection() {
  const src = getSelection().toString().replace(/\s+/g, ' ').trim().slice(0, 5000);
  hideSelMenu();
  if (!src) return;
  if (!translateOpen) setTranslateOpen(true);
  if (!translateOpen) return;
  const me = tr.sel = { src, state: 'busy' };
  trRenderSel();
  await trLoadList().catch(() => {});
  // a few words say little about their language: the page's language decides then
  let from = tr.from;
  if (from === 'auto') { from = trDetect(src); if (from === 'und' || src.length < 40) from = tr.current?.from && tr.current.from !== 'und' ? tr.current.from : from; }
  const to = tr.to, done = o => { if (tr.sel === me) { Object.assign(me, o); trRenderSel(); } };
  if (from === 'und') return done({ state: 'msg', message: 'Inkwell could not tell which language this is in. Choose it under From.' });
  if (from === to) return done({ state: 'msg', message: `This is already in ${trName(to)}.` });
  if (await trReady(from, to, true) !== 'ok') return done({ state: 'msg', message: `${trNeeds(trMissing(from, to)).what} translation is not downloaded yet.` });
  try { done({ state: 'done', from, to, text: (await trTranslate(from, to, [src]))[0] }); }
  catch (e) { console.error('translate', e); done({ state: 'msg', message: `Couldn't translate it. ${e?.message || ''}`.trim() }); }
}

// Every page, one after another, with a progress bar and Stop. Resolves true when all of them are done.
async function trAllPages() {
  if (tr.all || tr.copy) return false;
  const run = tr.all = { stop: false }, n = S.pages.length;
  const bar = $('#trBar'), text = $('#trProgressText');
  const show = i => { const pct = Math.round(i / n * 100); bar.firstChild.style.width = pct + '%'; bar.setAttribute('aria-valuenow', String(pct)); text.textContent = `Translating page ${Math.min(i + 1, n)} of ${n}`; };
  $('#trAll').hidden = true; $('#trProgress').hidden = false; $('#trSave').disabled = true; $('#trCopyPdf').disabled = true; $('#trStop').disabled = false;
  let ok = true, problem = null;
  try {
    for (let i = 0; i < n; i++) {
      if (run.stop || !S.pages[i]) { ok = false; break; }
      show(i);
      const r = await trPage(S.pages[i], true);
      if (['declined', 'missing', 'unsupported', 'error'].includes(r.state)) { ok = false; problem = r; break; }
    }
  } catch (e) { ok = false; problem = { state: 'error', message: e?.message }; }
  finally {
    tr.all = null;
    $('#trAll').hidden = false; $('#trProgress').hidden = true; $('#trSave').disabled = false; $('#trCopyPdf').disabled = false;
  }
  if (problem?.state === 'error') toast(`Couldn't translate every page. ${problem.message || ''}`.trim(), 'error');
  else if (ok) toast(`Translated ${n} page${n === 1 ? '' : 's'}.`);
  if (translateOpen && S.cur !== tr.shown) trShowPage();
  return ok;
}
function trStopAll() { if (tr.all) { tr.all.stop = true; $('#trProgressText').textContent = 'Stopping…'; $('#trStop').disabled = true; } }
// A page's translation as plain text: what is shown in the panel, paragraphs apart.
function trPageText(r) {
  if (r.state === 'done') return r.texts.filter(Boolean).join('\n\n');
  if (r.state === 'same') return r.paras.map(p => p.text).join('\n\n');
  if (r.state === 'empty') return '(No text on this page.)';
  return '(Not translated.)';
}
function copyText(text) {
  if (!text) return;
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast("Couldn't copy the text. Select it and press Ctrl+C.", 'error'));
  else toast("Couldn't copy the text. Select it and press Ctrl+C.", 'error');
}
function trCopy() {
  const r = tr.current;
  if (!r || !['done', 'same'].includes(r.state)) { toast('There is no translation of this page to copy yet.'); return; }
  copyText(trPageText(r));
}
async function trSaveText() {
  if (!S.pages.length || tr.all) return;
  if (!(await trAllPages())) return;
  const to = tr.to, parts = [];
  setBusy(true, 'Writing the translation…');
  try {
    for (const [i, p] of S.pages.entries()) parts.push(`[Page ${i + 1}]\n${trPageText(await trPage(p, false))}`);
  } finally { setBusy(false); }
  await offerFile(new TextEncoder().encode(parts.join('\n\n') + '\n'), `${baseName()} (${trName(to)}).txt`, 'text/plain');
}

function setTranslateOpen(on) {
  if (on && !translateOk()) { toast(LOCAL_MODELS_URL ? 'This copy of Inkwell has no translation engine.' : 'Translation is part of the Inkwell desktop app.', 'error'); return; }
  if (on && !S.pages.length) return;
  if (on) { if (toolsOpen) setToolsOpen(false, false); if (commentsOpen) setCommentsOpen(false); }   // one panel on the right at a time
  translateOpen = on; $('#translatePanel').hidden = !on;
  if (!on) { tr.token++; if (tr.all) trStopAll(); if (!tr.all) trIdle(); return; }
  tr.shown = -1;
  $('#trBody').replaceChildren(h('div', { class: 'upd-bar indet tr-busy', role: 'progressbar', 'aria-label': 'Loading' }, h('div', { class: 'upd-fill' })));
  trRenderSel();
  trLoadList().then(() => { if (translateOpen) { trFillPickers(); trShowPage(); } })
    .catch(e => { if (translateOpen) $('#trBody').replaceChildren(h('p', { class: 'tr-msg tr-err', text: `Couldn't read the list of languages. ${e?.message || ''}`.trim() })); });
}
$('#translateClose').addEventListener('click', () => setTranslateOpen(false));
$('#translatePanel').addEventListener('keydown', e => { if (e.key === 'Escape' && !e.target.closest('select')) { e.preventDefault(); e.stopPropagation(); setTranslateOpen(false); } });
$('#trFrom').addEventListener('change', e => { tr.from = e.target.value; if (tr.from !== 'auto') tr.detected = null; trDetectedLabel(); trShowPage(); });
$('#trTo').addEventListener('change', e => { tr.to = e.target.value; lsSet('inkwell.translateTo', tr.to); trShowPage(); });
$('#trCopy').addEventListener('click', trCopy);
$('#trSave').addEventListener('click', () => trSaveText());
$('#trCopyPdf').addEventListener('click', () => trSaveCopy());
// (off unless asked for: the words the spelling check could not settle are then highlighted in the copy, each with a note)
$('#trMarkSpell').addEventListener('change', e => { tr.markSpell = e.target.checked; });
$('#trAll').addEventListener('click', () => trAllPages());
$('#trStop').addEventListener('click', trStopAll);
// Preferences rows: the languages downloaded for translation, each with the room it takes and a Remove button.
function translatePrefRows() {
  if (!translateOk()) return { nodes: [], save() {} };
  const box = h('div', { class: 'tr-models', role: 'list', 'aria-label': 'Downloaded translation languages' }, h('span', { class: 'note', text: 'Looking…' }));
  const fill = async () => {
    let list;
    try { list = await trLoadList(true); } catch { box.replaceChildren(h('span', { class: 'note', text: "Couldn't read the list of downloaded languages." })); return; }
    const by = new Map();
    for (const p of list.values()) if (p.onDisk > 0) for (const l of [p.from, p.to]) if (l !== 'en') by.set(l, (by.get(l) || 0) + p.onDisk);
    const rows = [...by].sort((a, b) => trName(a[0]).localeCompare(trName(b[0]))).map(([l, bytes]) => h('div', { class: 'tr-model', role: 'listitem' },
      h('span', { class: 'name', text: trName(l) }), h('span', { class: 'size', text: fmtMB(bytes) }),
      h('button', { class: 'btn sm outline', type: 'button', text: 'Remove', 'aria-label': `Remove ${trName(l)}`, onclick: async e => {
        e.currentTarget.disabled = true;
        trStop();   // the worker may hold that model
        try { await native.translation.remove(l); toast(`Removed ${trName(l)}.`); } catch (err) { toast(`Couldn't remove ${trName(l)}. ${err?.message || ''}`.trim(), 'error'); }
        await fill();
        if (translateOpen) trShowPage();
      } })));
    box.replaceChildren(...(rows.length ? rows : [h('span', { class: 'note', text: 'None yet. Translate downloads each language the first time it is needed.' })]));
  };
  fill();
  return { nodes: [h('div', { class: 'label', text: 'Translation' }), h('span', { text: 'Downloaded languages' }), box], save() {} };
}
// The engine's presence is known once vendor/models.json has been read.
localModelsP.then(() => {
  $('#selMenu [data-mark="translate"]').hidden = !translateOk();
  $('#trCopyPdf').hidden = !trCopyOk();   // the hidden window that sets the pages is the desktop app's
  $('#trMarkWrap').hidden = !trCopyOk();
  if (toolsOpen) renderToolsPanel();
});

/* ---------- translated copy: the document again, in another language, with every property of its text ---------- */
// Save translated copy writes a new PDF whose text says what the open document says, in the chosen language, in the
// original's fonts, sizes, alignment, indents and line spacing. Pages of running text (reports, papers, books) are set
// again and flow: each paragraph is translated whole and set at its own size, width, indents, alignment and pitch, in
// its own typeface (the PDF's embedded font when it can draw the translation, else the same font installed on this
// computer, found by PostScript name, else one that stands in for it, noted in the summary); a longer translation
// pushes what follows down and onto new pages of the same size and margins (trFlowPage, trPlace). Formulas and code
// are never translated or set again: inline ones travel as placeholders of their own width, and the original glyphs are
// drawn there; display equations, algorithms, figures, tables (whose cells are translated) and rules move as whole
// bands, clipped from the original page with its old words taken out. Running heads and footers come back on every
// page, page numbers counted again; footnotes stay at the foot of their page; links, named destinations and bookmarks
// follow their text. Pages that are designed rather than flowing (forms, slides, posters) are translated where they
// stand, at full size (trCopyPage). The desktop app prints the lines in a hidden window (electron/typeset.js), and
// each printed page is drawn over its page. The open document is never changed.
const TRC = { chunk: 6, slack: 0.985 };
// What one typeset request may hold (electron/typeset.js, LIMIT): pages go in batches that stay within it.
const TR_LIMIT = { blocks: 4000, spans: 20000, chars: 2000000, fonts: 64, blockSpans: 400, blockText: 20000 };
const TR_RTL = new Set(['ar', 'fa', 'he', 'ur', 'ug']);
const trCopyOk = () => translateOk() && typeof native?.translation?.typeset === 'function';
// A list item's marker: a bullet or dash, or a number or letter with a full stop or bracket.
const LIST_MARK = /^\s*(?:[•◦▪▫■□●○‣⁃∙\-–—*]|\(?\d{1,3}[.)]|\(?[a-z][.)]|\(?[ivx]{1,5}[.)])\s+/u;
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// ---- the page's text, piece by piece, with the content-stream runs that draw it

// pdf.js reads the text (with its real characters); the content-stream reader knows how each piece is drawn. They are
// matched by place, as Edit text does: a piece goes with every run that draws part of it, and takes its colour, font
// and rendering mode from the run that draws most of it.
function trItems(tc, runs) {
  const out = [];
  for (const it of tc.items) {
    if (!it.str || !it.transform) continue;
    const [a, b, c, d, e, f] = it.transform, len = Math.hypot(a, b), s = Math.hypot(c, d) || len;
    if (!(s > 0) || !(len > 0) || !Number.isFinite(e) || !Number.isFinite(f)) continue;
    out.push({ str: it.str, x: e, y: f, ux: a / len, uy: b / len, w: Math.max(0, it.width || 0), s, size: s, rtl: it.dir === 'rtl', runs: [], main: null });
  }
  const R = runs.map(r => { const dx = r.x1 - r.x0, dy = r.y1 - r.y0, L = Math.hypot(dx, dy); return { r, L, ux: L > 1e-6 ? dx / L : null, uy: L > 1e-6 ? dy / L : null }; });
  for (const it of out) {
    const w = Math.max(it.w, it.s * 0.3);
    let best = 0;
    for (const q of R) {
      const r = q.r;
      if (Math.abs(r.size - it.s) > 0.35 * it.s) continue;
      const px = r.x0 - it.x, py = r.y0 - it.y;
      if (Math.abs(py * it.ux - px * it.uy) > 0.4 * it.s) continue;   // not on this piece's baseline
      if (q.ux !== null && q.ux * it.ux + q.uy * it.uy < 0.999) continue;   // turned another way
      const t0 = px * it.ux + py * it.uy;
      // a run with no advance (a font without widths) belongs to the piece it starts in
      const ov = q.ux === null ? (t0 >= -0.2 * it.s && t0 <= w ? 1e-3 : 0) : Math.min(t0 + q.L, w) - Math.max(t0, 0);
      if (ov <= 0 || (q.ux !== null && ov <= Math.min(0.3 * it.s, 0.5 * w, 0.5 * q.L))) continue;
      it.runs.push(r);
      if (ov > best) { best = ov; it.main = r; }
    }
  }
  return out;
}

const trHex = rgbArr => '#' + rgbArr.map(c => Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
// A piece's look, as a key that tells styled words apart: font, colour.
const trLook = it => { const f = it?.main?.font; return `${f?.fd ? trFontId(f.fd) : 'std:' + (f?.base || '')}|${trHex(it?.main?.fill || [0, 0, 0])}`; };
const trFontIds = new WeakMap(); let trFontSeq = 0;
const trFontId = fd => { let id = trFontIds.get(fd); if (!id) trFontIds.set(fd, id = 'f' + (++trFontSeq)); return id; };

// ---- blocks

// Lines are pieces on one baseline; a line splits into chunks at wide gaps and at rules or box edges between them
// (columns, table cells); chunks stack into blocks when they continue one another: the same size and line spacing,
// lined up, no rule between them, the line above not ended early, not a new list item, not a table row. Turned text
// is worked out in its own frame (u along the baseline, v across it).
function trBlocks(items, gfx) {
  const groups = [];
  for (const it of items) {
    const ang = Math.atan2(it.uy, it.ux) * 180 / Math.PI;
    let g = groups.find(x => Math.abs(x.ang - ang) < 0.6);
    if (!g) groups.push(g = { ang, items: [] });
    g.items.push(it);
  }
  const blocks = [];
  for (const { ang, items: its } of groups) {
    const t = ang * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), upright = Math.abs(ang) < 0.6;
    for (const it of its) { it.u0 = it.x * c + it.y * s; it.u1 = it.u0 + it.w; it.v = -it.x * s + it.y * c; }
    const rules = upright ? gfx : [];   // rules and boxes are only read beside upright text
    // lines
    its.sort((a, b) => b.v - a.v || a.u0 - b.u0);
    const lines = [];
    for (const it of its) {
      const ln = lines.slice(-3).find(l => Math.abs(l.v - it.v) <= 0.3 * Math.min(l.s, it.s));
      if (ln) { ln.items.push(it); ln.s = Math.max(ln.s, it.s); } else lines.push({ v: it.v, s: it.s, items: [it] });
    }
    // chunks
    // a rule, or the side of a box taller than the line (a table cell, a frame; not a highlight behind a word)
    const crosses = (a, b, l) => rules.some(g => {
      const lo = l.v - 0.2 * l.s, hi = l.v + 0.7 * l.s, ov = Math.min(g.y1, hi) - Math.max(g.y0, lo);
      return ov > 0.5 * (hi - lo) && (g.x1 - g.x0 <= 3 || g.y1 - g.y0 >= 1.6 * l.s) && [g.x0, g.x1].some(x => x >= a - 0.5 && x <= b + 0.5);
    });
    for (const l of lines) {
      const rtl = l.items.filter(it => it.rtl).length > l.items.length / 2;
      l.items.sort((a, b) => a.u0 - b.u0);
      l.chunks = [];
      let cur = null;
      for (const it of l.items) {
        const gap = cur ? it.u0 - cur.u1 : 0;
        if (!cur || gap > Math.max(1.0 * l.s, 3) || crosses(cur.u1, it.u0, l)) l.chunks.push(cur = { line: l, items: [], u0: it.u0, u1: it.u1, v: l.v, s: 0, rtl });
        cur.items.push(it); cur.u1 = Math.max(cur.u1, it.u1);
      }
      for (const ch of l.chunks) {
        ch.s = median(ch.items.map(it => it.s));
        if (rtl) ch.items.reverse();   // right-to-left lines read from their right end
        ch.text = trJoin(ch.items, ch.s);
      }
      // a table row: three or more chunks, or chunks much shorter than the room up to the next one
      l.tabular = l.chunks.length >= 3 || (l.chunks.length === 2 && l.chunks[0].u1 - l.chunks[0].u0 < 0.6 * (l.chunks[1].u0 - l.chunks[0].u0));
    }
    // blocks
    const open = [];
    // a rule or box edge between two lines, across most of their width (a row's border, a frame's foot; an underline
    // or a highlighted word is not)
    const between = (a, b, lo, hi) => rules.some(g => [g.y0, g.y1].some(y => y > lo && y < hi) && Math.min(g.x1, b) - Math.max(g.x0, a) > 0.5 * (b - a));
    const look = ch => { const n = new Map(); for (const it of ch.items) n.set(trLook(it), (n.get(trLook(it)) || 0) + it.str.length); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const joins = (B, C) => {
      const L = B.lines.at(-1);
      if (L.line === C.line || Math.abs(C.s - B.s) > 0.15 * B.s || C.rtl !== B.rtl) return false;
      const d = L.v - C.v;
      if (d < 0.8 * B.s || d > 2.3 * B.s || (B.lines.length > 1 && Math.abs(d - B.pitch) > 0.25 * B.pitch)) return false;
      const ov = Math.min(B.u1, C.u1) - Math.max(B.u0, C.u0);
      if (ov <= 0.3 * Math.min(B.u1 - B.u0, C.u1 - C.u0)) return false;
      const centred = Math.abs((C.u0 + C.u1) / 2 - (B.u0 + B.u1) / 2) <= B.s;
      const lined = Math.abs(C.u0 - B.u0) <= 1.5 * B.s || Math.abs(C.u1 - B.u1) <= 0.6 * B.s || centred || (B.hang != null && Math.abs(C.u0 - B.hang) <= 0.6 * B.s);
      if (!lined || LIST_MARK.test(C.text)) return false;
      if (L.line.tabular && C.line.tabular) return false;
      if (between(Math.min(B.u0, C.u0), Math.max(B.u1, C.u1), C.v + 0.6 * C.s, L.v - 0.3 * B.s)) return false;
      if (B.lines.length === 1 && look(L) !== look(C)) return false;   // a heading, then the text under it
      // a line alone above lines set closer together, or a size apart from them, is a heading or label of its own
      if (B.lines.length === 1) {
        if (Math.abs(C.s - B.s) > 0.05 * B.s) return false;
        const below = chunks.find(o => o.line !== C.line && o.v < C.v && C.v - o.v < 2.3 * C.s && Math.abs(o.s - C.s) < 0.05 * C.s && Math.min(o.u1, C.u1) > Math.max(o.u0, C.u0));
        if (below && d > 1.25 * (C.v - below.v)) return false;
      }
      // The line above ended early: the next line's first word would have fitted after it, so it ended a paragraph
      // (or an item, or a cell). Centred lines end where they like.
      if (!(centred && Math.abs(C.u0 - L.u0) > B.s)) {
        const room = (C.rtl ? L.u0 - Math.min(B.u0, C.u0) : Math.max(B.u1, C.u1) - L.u1), word = /^\S+/.exec(C.text)?.[0] || '';
        if (room > (C.u1 - C.u0) * word.length / Math.max(1, C.text.length) + 0.25 * B.s) return false;
      }
      return true;
    };
    const chunks = lines.flatMap(l => l.chunks);
    for (const C of chunks) {
      for (let i = open.length - 1; i >= 0; i--) if (open[i].lines.at(-1).v - C.v > 3 * open[i].s) open.splice(i, 1);
      let best = null, bestOv = 0;
      for (const B of open) {
        if (!joins(B, C)) continue;
        const ov = Math.min(B.u1, C.u1) - Math.max(B.u0, C.u0);
        if (ov > bestOv) { bestOv = ov; best = B; }
      }
      if (best) {
        best.pitch = best.lines.length === 1 ? best.lines[0].v - C.v : best.pitch;
        best.lines.push(C); best.u0 = Math.min(best.u0, C.u0); best.u1 = Math.max(best.u1, C.u1);
      } else {
        const B = { ang, upright, lines: [C], u0: C.u0, u1: C.u1, s: C.s, pitch: 0, rtl: C.rtl, hang: null };
        const m = LIST_MARK.exec(C.text);
        if (m) B.hang = C.u0 + (C.u1 - C.u0) * m[0].length / Math.max(1, C.text.length);
        open.push(B); blocks.push(B);
      }
    }
  }
  for (const B of blocks) trShape(B);
  // a one-line block (a subheading, a list item) belongs with the nearest paragraph that starts where it does, if it
  // is close to it: it keeps to that paragraph's width and side
  for (const B of blocks) {
    if (B.n > 1 || !B.upright) continue;
    const gap = o => Math.min(Math.abs(o.vTop - B.vBot), Math.abs(B.vTop - o.vBot));
    B.col = blocks.filter(o => o !== B && o.upright && o.n > 1 && Math.abs(o.u0 - B.u0) < 2 * B.size && o.u1 > B.u0).sort((a, b) => gap(a) - gap(b))[0] || null;
    if (B.col && gap(B.col) > 3 * Math.max(B.size, B.col.size)) B.colFar = true;
  }
  // ...and so does the next item of a list that does
  for (let more = true; more;) {
    more = false;
    for (const B of blocks) {
      if (!B.colFar) continue;
      const by = blocks.find(o => o.col && !o.colFar && o.n === 1 && Math.abs(o.u0 - B.u0) < 0.5 * B.size && Math.min(Math.abs(o.vTop - B.vBot), Math.abs(B.vTop - o.vBot)) < 2 * B.size);
      if (by) { B.colFar = false; B.col = by.col; more = true; }
    }
  }
  return blocks;
}
// The text of some pieces in reading order: a space where they are apart, words split at a line's end joined again.
function trJoin(items, s) {
  let t = '', end = null;
  for (const it of items) {
    const gap = end === null ? 0 : it.rtl ? end - it.u1 : it.u0 - end;
    if (end !== null && gap > s * 0.15 && !/\s$/.test(t) && !/^\s/.test(it.str)) t += ' ';
    t += it.str; end = it.rtl ? it.u0 : it.u1;
  }
  return t.replace(/\s+/g, ' ').trim();
}
// A block's measurements: size, line spacing, box, alignment, first-line indent, and its text with the styled words.
function trShape(B) {
  const L = B.lines, n = L.length;
  const chars = L.flatMap(l => l.items).flatMap(it => Array(Math.max(1, it.str.trim().length)).fill(it.s));
  B.size = median(chars);
  B.pitch = n > 1 ? median(L.slice(1).map((l, i) => L[i].v - l.v)) : 1.2 * B.size;
  B.vTop = L[0].v; B.vBot = L[n - 1].v; B.n = n;
  // lines start where the block does (the first may be indented); they end together only when set so (justified text
  // ends within a hair of the margin; ragged lines end anywhere)
  const tol = 0.6 * B.size, rest = L.slice(1), body = n > 2 ? L.slice(0, -1) : L;
  const lefts = (n > 1 ? rest : L).every(l => Math.abs(l.u0 - B.u0) <= tol), rights = body.every(l => Math.abs(l.u1 - B.u1) <= 0.15 * B.size);
  const centres = L.every(l => Math.abs((l.u0 + l.u1) / 2 - (B.u0 + B.u1) / 2) <= B.size);
  B.align = n === 1 ? null : lefts && rights && n > 2 ? 'justify' : lefts ? 'left' : rights && !lefts ? 'right' : centres ? 'center' : 'left';
  B.indent = n > 1 && lefts && L[0].u0 - B.u0 > 0.5 * B.size ? L[0].u0 - B.u0 : 0;
  if (B.rtl && B.align === 'left' && rights) B.align = 'right';
  // the text, line by line, with a word split by a hyphen at a line's end made whole again
  let text = '';
  const parts = [];   // [look, text] in reading order
  const push = (k, str) => { const last = parts.at(-1); if (last && last[0] === k) last[1] += str; else parts.push([k, str]); };
  L.forEach((l, i) => {
    if (i) {
      const prev = text, next = l.text;
      if (/\p{Ll}-$/u.test(prev) && /^\p{Ll}/u.test(next)) { text = text.slice(0, -1); const last = parts.at(-1); last[1] = last[1].replace(/-$/, ''); }
      else if (!(CJK_CHAR.test(prev.at(-1) || '') && CJK_CHAR.test(next[0] || ''))) { text += ' '; push(parts.at(-1)[0], ' '); }
    }
    let end = null;
    for (const it of l.items) {
      const gap = end === null ? 0 : it.rtl ? end - it.u1 : it.u0 - end;
      let str = it.str;
      if (end !== null && gap > l.s * 0.15 && !/\s$/.test(text) && !/^\s/.test(str)) str = ' ' + str;
      text += str; push(trLook(it), str); end = it.rtl ? it.u0 : it.u1;
    }
  });
  B.text = text.replace(/\s+/g, ' ').trim();
  const count = new Map();
  for (const [k, str] of parts) count.set(k, (count.get(k) || 0) + str.replace(/\s/g, '').length);
  B.look = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  B.parts = parts.map(([k, str]) => [k, str.replace(/\s+/g, ' ')]);
  B.items = L.flatMap(l => l.items);
  const lookItem = new Map(); for (const it of B.items) if (!lookItem.has(trLook(it))) lookItem.set(trLook(it), it);
  B.lookItem = lookItem;
}

// ---- translating blocks, styled words included

const trEscHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// A block as Bergamot's HTML: the main look as plain text, each other look as <span class="sN">. Always well formed,
// since malformed HTML stops the engine.
function trBlockHtml(B, looks) {
  let out = '';
  for (const [k, str] of B.parts) {
    if (k === B.look || !str.trim()) { out += trEscHtml(str); continue; }
    let n = looks.indexOf(k); if (n < 0) { looks.push(k); n = looks.length - 1; }
    const lead = /^\s*/.exec(str)[0], trail = /\s*$/.exec(str)[0];
    out += `${lead}<span class="s${n}">${trEscHtml(str.trim())}</span>${trail}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}
// Bergamot's answer back into runs of text with their looks. Only our own spans are read; anything else means the tags
// could not be placed, and the caller uses the plain translation. null then.
function trParseHtml(html, looks) {
  const out = [], stack = [];
  const ent = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|#39);/gi, (_, e) => {
    const l = e.toLowerCase();
    if (l[0] === '#') { const n = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[l] ?? '';
  });
  const re = /<span class="s(\d+)">|<\/span>|<|[^<]+/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) { const n = +m[1]; if (n >= looks.length) return null; stack.push(looks[n]); }
    else if (m[0] === '</span>') { if (!stack.length) return null; stack.pop(); }
    else if (m[0] === '<') return null;
    else { const t = ent(m[0]); if (t) out.push([stack.at(-1) ?? null, t]); }
  }
  return stack.length ? null : out;
}
// Bergamot's tags follow its word alignment, which is approximate: a styled phrase can come back split around a small
// word, or a stray tag land on a word nearby. Pieces of one style that only a short word parts are joined again, and
// a style keeps no more pieces than it had in the original: its longest ones.
function trTidy(B, runs) {
  const had = new Map();
  for (const [k, t] of B.parts) if (k !== B.look && t.trim()) had.set(k, (had.get(k) || 0) + 1);
  let out = runs.map(([k, t]) => [k === B.look ? null : k, t]);
  for (let i = 0; i + 2 < out.length; i++) {
    const [a, gap, b] = out.slice(i, i + 3);
    if (a[0] && a[0] === b[0] && !gap[0] && /^\s*\S{1,4}\s*$/u.test(gap[1]) && !/[.!?;:]/.test(gap[1])) { out.splice(i, 3, [a[0], a[1] + gap[1] + b[1]]); i--; }
  }
  for (const [k, n] of had) {
    const pieces = out.filter(([kk, t]) => kk === k && t.trim()).sort((x, y) => y[1].trim().length - x[1].trim().length);
    for (const p of pieces.slice(n)) p[0] = null;
  }
  for (const p of out) if (p[0] && !had.has(p[0])) p[0] = null;
  const merged = [];
  for (const [k, t] of out) { const last = merged.at(-1); if (last && last[0] === k) last[1] += t; else merged.push([k, t]); }
  return merged;
}
// Translates a page's blocks: those with styled words through the HTML mode (falling back to plain text for any whose
// tags do not come back whole), the rest as plain text. Sets B.out: [[look or null, text]].
async function trTranslateBlocks(from, to, blocks, job = null) {
  const looks = [], styled = [], plain = [];
  for (const B of blocks) {
    if (B.parts.some(([k, str]) => k !== B.look && str.trim())) { B.html = trBlockHtml(B, looks); styled.push(B); } else plain.push(B);
  }
  if (styled.length) {
    let got = null;
    try { got = await trTranslate(from, to, styled.map(B => B.html), { html: true }); }
    catch (e) { console.warn('translate (html)', e); trStop(); }   // a stopped engine starts again for the plain texts
    styled.forEach((B, i) => { const r = got && trParseHtml(got[i], looks); if (r && r.some(([, t]) => t.trim())) B.out = trTidy(B, r); else plain.push(B); });
  }
  if (plain.length) {
    const got = await trTranslate(from, to, plain.map(B => B.text));
    plain.forEach((B, i) => { B.out = [[null, got[i] || '']]; });
  }
  for (const B of blocks) {
    // whitespace as one space, none at the ends
    // (one run is set as a sentence: its abbreviations' brackets after their long forms, trAcronymText)
    const runs = B.out.map(([k, t]) => [k, (B.out.length === 1 ? trAcronymText(job, trAbbrApply(job, t), B.text) : trCanonApply(job, trAbbrApply(job, t))).replace(/\s+/g, ' ')]);
    if (runs.length) { runs[0][1] = runs[0][1].replace(/^ /, ''); runs.at(-1)[1] = runs.at(-1)[1].replace(/ $/, ''); }
    B.out = runs.filter(([, t]) => t);
    B.outText = B.out.map(([, t]) => t).join('');
    if (!B.outText.trim()) { B.out = B.parts.filter(([, t]) => t); B.outText = B.text; }   // nothing came back: its own words, rather than none
  }
}

// ---- fonts

// The font program a PDF font embeds, when it is TrueType or OpenType (FontFile2, or FontFile3 of subtype OpenType):
// those have a table of the characters they hold. Type 1 and bare CFF programs do not, so they are never reused.
function trFontProgram(ctx, fd) {
  try {
    let desc = fd.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
    if (!desc) {
      const df = fd.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray), d = df && ctx.lookup(df.get(0));
      desc = d instanceof PDFDict ? d.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict) : null;
    }
    if (!desc) return null;
    let file = desc.lookup(PDFName.of('FontFile2'));
    if (!(file instanceof PDFLib.PDFRawStream)) {
      const f3 = desc.lookup(PDFName.of('FontFile3')), sub = f3 instanceof PDFLib.PDFRawStream ? f3.dict.lookup(PDFName.of('Subtype')) : null;
      if (!(sub instanceof PDFName) || sub.toString() !== '/OpenType') return null;
      file = f3;
    }
    return file;
  } catch { return null; }
}
// A stream's decoded bytes, or null past `cap` of them: a small stream can inflate to gigabytes, so Flate is read as
// it unpacks and stopped there; other filters are only undone for small streams.
async function trStreamBytes(stream, cap) {
  let filter = stream.dict.lookup(PDFName.of('Filter')), raw = stream.getContents();
  if (filter instanceof PDFArray && filter.size() === 1) filter = filter.lookup(0);   // [/FlateDecode]
  if (filter === undefined) return raw.length <= cap ? raw.slice() : null;
  if (filter instanceof PDFName && filter.toString() === '/FlateDecode' && stream.dict.get(PDFName.of('DecodeParms')) === undefined) {
    const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return catBytes(...parts);
      if ((n += value.length) > cap) { reader.cancel().catch(() => {}); return null; }
      parts.push(value);
    }
  }
  if (raw.length > 64 * 1024) return null;
  const out = PDFLib.decodePDFRawStream(stream).decode();
  return out.length <= cap ? out : null;
}
const dvOf = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
// An sfnt font's tables, by tag.
function sfntRead(b) {
  const v = dvOf(b), ver = v.getUint32(0);
  if (ver !== 0x00010000 && ver !== 0x74727565 && ver !== 0x4f54544f) return null;   // TrueType, 'true', 'OTTO'
  const n = v.getUint16(4), tables = new Map();
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16, tag = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]), off = v.getUint32(o + 8), len = v.getUint32(o + 12);
    if (off + len <= b.length) tables.set(tag, b.subarray(off, off + len));
  }
  return { ver, tables };
}
// The characters an sfnt font draws: its Unicode character table (format 4 or 12), each with a glyph that has an
// outline (subset programs sometimes keep a full table and empty the glyphs they left out). null without such a table.
function sfntChars(t) {
  const map = sfntCmap(t); if (!map) return null;
  const head = t.get('head'), loca = t.get('loca'), glyf = t.get('glyf');
  if (head && loca && glyf) {
    const long = dvOf(head).getInt16(50) === 1, lv = dvOf(loca), count = long ? loca.length / 4 - 1 : loca.length / 2 - 1;
    const off = g => (long ? lv.getUint32(g * 4) : lv.getUint16(g * 2) * 2);
    for (const [cp, g] of map) if (g >= count || (off(g + 1) <= off(g) && !/\s/.test(String.fromCodePoint(cp)))) map.delete(cp);
  }
  return new Set(map.keys());
}
// An sfnt font's character map: code point -> glyph number, from its Unicode table (or a symbol font's), or null.
function sfntCmap(t) {
  const c = t.get('cmap'); if (!c) return null;
  const v = dvOf(c);
  let at = -1, rank = 0;
  for (let i = 0, n = Math.min(v.getUint16(2), 64); i < n; i++) {
    const pid = v.getUint16(4 + i * 8), eid = v.getUint16(6 + i * 8), off = v.getUint32(8 + i * 8);
    const r = pid === 3 && eid === 10 ? 4 : pid === 0 && eid >= 4 ? 3 : pid === 3 && eid === 1 ? 2 : pid === 0 ? 1 : 0;   // (3, 0) is a symbol font's
    if (r > rank) { rank = r; at = off; }
  }
  if (at < 0) return null;
  // Segments and groups must come in order without overlapping, as the format requires: then the loops below visit
  // each code point once at most, however a hostile font fills its table.
  const map = new Map(), fmt = v.getUint16(at);
  let last = -1;
  if (fmt === 4) {
    const seg = v.getUint16(at + 6) / 2, ends = at + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, ranges = deltas + seg * 2;
    for (let i = 0; i < seg; i++) {
      const end = v.getUint16(ends + i * 2), start = v.getUint16(starts + i * 2), delta = v.getInt16(deltas + i * 2), ro = v.getUint16(ranges + i * 2);
      if (start <= last || end < start) return null;
      last = end;
      for (let cp = start; cp <= end && cp < 0xffff; cp++) {
        let g = ro ? v.getUint16(ranges + i * 2 + ro + (cp - start) * 2) : cp;
        if (ro && !g) continue;
        g = (g + delta) & 0xffff;
        if (g) map.set(cp, g);
      }
    }
  } else if (fmt === 12) {
    for (let i = 0, n = v.getUint32(at + 12); i < n; i++) {
      const s0 = v.getUint32(at + 16 + i * 12), e0 = v.getUint32(at + 20 + i * 12), g0 = v.getUint32(at + 24 + i * 12);
      if (s0 <= last || e0 < s0 || e0 >= 0x110000) return null;
      last = e0;
      for (let cp = s0; cp <= e0; cp++) if (g0 + cp - s0) map.set(cp, g0 + cp - s0);
    }
  } else return null;
  return map;
}
// PDF producers often leave out the tables a font needs outside a PDF (name, OS/2, post); browsers refuse a font
// without them. The missing ones are added, made from what the font has, and the font written out again.
function sfntComplete(ver, tables, bold, italic) {
  const have = new Map(tables);
  for (const need of ['cmap', 'head', 'hhea', 'hmtx', 'maxp']) if (!have.has(need)) return null;
  const hh = dvOf(have.get('hhea')), asc = hh.getInt16(4), desc = hh.getInt16(6), gap = hh.getInt16(8);
  const bytes = (n, fill) => { const b = new Uint8Array(n); fill(new DataView(b.buffer)); return b; };
  if (!have.has('OS/2')) have.set('OS/2', bytes(96, v => {
    v.setUint16(0, 3); v.setInt16(2, 500); v.setUint16(4, bold ? 700 : 400); v.setUint16(6, 5);
    v.setUint32(58, 0x20202020); v.setUint16(62, (italic ? 1 : 0) | (bold ? 32 : 0) | (!bold && !italic ? 64 : 0)); v.setUint16(64, 32); v.setUint16(66, 0xffff);
    v.setInt16(68, asc); v.setInt16(70, desc); v.setInt16(72, gap); v.setUint16(74, Math.max(0, asc)); v.setUint16(76, Math.max(0, -desc)); v.setUint16(92, 32);
  }));
  if (!have.has('post')) have.set('post', bytes(32, v => { v.setUint32(0, 0x00030000); v.setInt16(8, -100); v.setInt16(10, 50); }));
  if (!have.has('name')) {
    const recs = [[1, 'Inkwell embedded'], [2, bold && italic ? 'Bold Italic' : bold ? 'Bold' : italic ? 'Italic' : 'Regular'], [4, 'Inkwell embedded'], [6, 'InkwellEmbedded']];
    const strs = recs.map(([, s]) => { const u = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { u[i * 2] = 0; u[i * 2 + 1] = s.charCodeAt(i); } return u; });
    const base = 6 + recs.length * 12;
    have.set('name', bytes(base + strs.reduce((n, u) => n + u.length, 0), v => {
      v.setUint16(2, recs.length); v.setUint16(4, base);
      let off = 0;
      recs.forEach(([id], i) => { const o = 6 + i * 12; v.setUint16(o, 3); v.setUint16(o + 2, 1); v.setUint16(o + 4, 0x409); v.setUint16(o + 6, id); v.setUint16(o + 8, strs[i].length); v.setUint16(o + 10, off); new Uint8Array(v.buffer).set(strs[i], base + off); off += strs[i].length; });
    }));
  }
  if (have.size === tables.size) return null;   // nothing was missing: the caller keeps the original bytes
  const tags = [...have.keys()].sort(), n = tags.length, sel = Math.floor(Math.log2(n));
  let size = 12 + n * 16; const offs = tags.map(tg => { const o = size; size += (have.get(tg).length + 3) & ~3; return o; });
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  v.setUint32(0, ver); v.setUint16(4, n); v.setUint16(6, (1 << sel) * 16); v.setUint16(8, sel); v.setUint16(10, n * 16 - (1 << sel) * 16);
  tags.forEach((tg, i) => {
    const data = have.get(tg), o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = tg.charCodeAt(k);
    out.set(data, offs[i]);
    let sum = 0; for (let k = 0; k < data.length; k += 4) sum = (sum + v.getUint32(offs[i] + k)) >>> 0;
    v.setUint32(o + 4, sum); v.setUint32(o + 8, offs[i]); v.setUint32(o + 12, data.length);
  });
  return out;
}
// What a translated copy can do with each of the PDF's fonts. A font program the browser takes (its sanitiser checks
// it, as for any web font) is loaded under a name of our own, for measuring; `chars` says what it can draw.
async function trEmbedded(job, ctx, f) {
  const fd = f?.fd; if (!fd) return null;
  if (job.faces.has(fd)) return job.faces.get(fd);
  const done = v => { job.faces.set(fd, v); return v; };
  const file = trFontProgram(ctx, fd); if (!file) return done(null);
  try {
    const raw = await trStreamBytes(file, 16 * 1048576);
    if (!raw || raw.length < 12) return done(null);
    const sf = sfntRead(raw); if (!sf) return done(null);
    const chars = sfntChars(sf.tables); if (!chars?.size) return done(null);
    const bytes = sfntComplete(sf.ver, sf.tables, f.style.bold, f.style.italic) || raw.slice();   // its own buffer: a view would carry the rest over IPC
    const name = `inkwell-copy-${job.faces.size}`, face = new FontFace(name, bytes);
    await face.load();
    document.fonts.add(face); job.loaded.push(face);
    return done({ name, bytes, chars });
  } catch (e) { console.warn('embedded font not usable', f.base, e?.message); return done(null); }
}
// The family a PDF font name stands for, with the substitutes that look the same, then its weight and slant:
// "ABCDEF+Calibri-Bold" is Calibri (or Carlito), bold.
const TR_SUBS = [
  [/^(arial|helvetica)/i, ['Arial', 'Helvetica', 'Liberation Sans', 'Arimo', 'Nimbus Sans']],
  [/^(times|timesnewroman)/i, ['Times New Roman', 'Times', 'Liberation Serif', 'Tinos', 'Nimbus Roman']],
  [/^(courier|couriernew)/i, ['Courier New', 'Courier', 'Liberation Mono', 'Cousine', 'Nimbus Mono PS']],
  [/^calibri/i, ['Calibri', 'Carlito']], [/^cambria/i, ['Cambria', 'Caladea']], [/^georgia/i, ['Georgia', 'Gelasio']],
  [/^(bookantiqua|palatino)/i, ['Book Antiqua', 'Palatino Linotype', 'Palatino', 'TeX Gyre Pagella', 'P052']],
  [/^(segoeui|segoe ui)/i, ['Segoe UI', 'Selawik']], [/^(symbol|zapfdingbats|wingdings)/i, []],
];
function trFamilies(base) {
  const full = String(base || '').replace(/^[A-Z]{6}\+/, '');
  let fam = full.split(/[-,]/)[0].replace(/(PSMT|PS|MT|Std|LT)$/, '').replace(/(Regular|Roman|Book|Bold|Italic|Oblique|Semibold|SemiBold|Medium|Light|Black)+$/, '') || full.split(/[-,]/)[0];
  fam = fam.replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 60);
  const spaced = fam.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
  const sub = TR_SUBS.find(([re]) => re.test(fam.replace(/ /g, '')));
  const list = sub ? sub[1] : [...new Set([fam, spaced])].filter(x => /^[A-Za-z0-9]/.test(x));
  const n = full.toLowerCase();
  const weight = /black|heavy/.test(n) ? 900 : /extrabold|ultrabold/.test(n) ? 800 : /semibold|demibold|demi/.test(n) ? 600 : /bold/.test(n) ? 700 : /medium/.test(n) ? 500 : /extralight|ultralight|thin|hairline/.test(n) ? 200 : /light/.test(n) ? 300 : 400;
  return { list, weight, italic: /italic|oblique|-it$|,it$/.test(n) };
}
// A font that has every character, each an empty glyph with no width (a single cmap format 13 group), for measuring
// what an installed family lacks: listed after the family, it draws whatever the family does not, as nothing.
let trBlankP = null;
function trBlankFont() {
  trBlankP ??= (async () => {
    const mk = (n, f) => { const u = new Uint8Array(n); f(new DataView(u.buffer)); return u; };
    const t = new Map([
      ['head', mk(54, v => { v.setUint32(0, 0x00010000); v.setUint32(12, 0x5f0f3cf5); v.setUint16(16, 3); v.setUint16(18, 1000); v.setUint16(46, 8); v.setInt16(48, 2); })],
      ['hhea', mk(36, v => { v.setUint32(0, 0x00010000); v.setInt16(4, 800); v.setInt16(6, -200); v.setInt16(18, 1); v.setUint16(34, 2); })],
      ['maxp', mk(32, v => { v.setUint32(0, 0x00010000); v.setUint16(4, 2); v.setUint16(14, 2); })],
      ['hmtx', new Uint8Array(8)], ['loca', new Uint8Array(6)], ['glyf', new Uint8Array(4)],
      ['cmap', mk(40, v => { v.setUint16(2, 1); v.setUint16(4, 3); v.setUint16(6, 10); v.setUint32(8, 12); v.setUint16(12, 13); v.setUint32(16, 28); v.setUint32(24, 1); v.setUint32(28, 0x20); v.setUint32(32, 0x10ffff); v.setUint32(36, 1); })],
    ]);
    const face = new FontFace('inkwell-blank', sfntComplete(0x00010000, t, false, false));
    await face.load();
    return face;
  })();
  return trBlankP;
}
// Whether an installed family draws every character of a text itself: measured with the blank font after it, a
// character it lacks has no width. (Marks and format characters have none anyway, and travel with their letters.)
function trFamilyCovers(job, fam, weight, italic, text) {
  const g = job.g ??= document.createElement('canvas').getContext('2d');
  const key = `${fam}|${weight}|${italic}`, known = job.cover.get(key) || new Map();
  job.cover.set(key, known);
  g.font = `${italic ? 'italic ' : ''}${weight} 40px "${fam}", inkwell-blank`;
  for (const ch of new Set(text)) {
    if (/[\s\p{M}\p{Cf}]/u.test(ch)) continue;
    let ok = known.get(ch);
    if (ok === undefined) known.set(ch, ok = g.measureText(ch).width > 1);
    if (!ok) return false;
  }
  return true;
}


// Installed fonts that stand in for a PDF font when the font itself is not on this computer, best first. Each family
// lists its stand-ins as [name, PostScript names (regular, bold, italic, bold italic), how it matches, the Linux package
// that adds it]: "same design" is the same letters drawn again (TeX Gyre Pagella is Palatino, as Book Antiqua is),
// "same metrics" a font whose every letter is as wide as the original's, so lines break where they did (Liberation
// Serif for Times New Roman, Carlito for Calibri). `orig` is the package that adds the original itself.
const TR_FAM = {
  palatino: [['TeX Gyre Pagella', 'TeXGyrePagella-Regular TeXGyrePagella-Bold TeXGyrePagella-Italic TeXGyrePagella-BoldItalic', 'same design', 'fonts-texgyre'],
    ['P052', 'P052-Roman P052-Bold P052-Italic P052-BoldItalic', 'same design', 'fonts-urw-base35'],
    ['URW Palladio', 'URWPalladioL-Roma URWPalladioL-Bold URWPalladioL-Ital URWPalladioL-BoldItal', 'same design', 'gsfonts']],
  times: [['Liberation Serif', 'LiberationSerif LiberationSerif-Bold LiberationSerif-Italic LiberationSerif-BoldItalic', 'same metrics', 'fonts-liberation'],
    ['Tinos', 'Tinos-Regular Tinos-Bold Tinos-Italic Tinos-BoldItalic', 'same metrics', 'fonts-croscore'],
    ['TeX Gyre Termes', 'TeXGyreTermes-Regular TeXGyreTermes-Bold TeXGyreTermes-Italic TeXGyreTermes-BoldItalic', 'same design', 'fonts-texgyre'],
    ['Nimbus Roman', 'NimbusRoman-Regular NimbusRoman-Bold NimbusRoman-Italic NimbusRoman-BoldItalic', 'same design', 'fonts-urw-base35']],
  arial: [['Liberation Sans', 'LiberationSans LiberationSans-Bold LiberationSans-Italic LiberationSans-BoldItalic', 'same metrics', 'fonts-liberation'],
    ['Arimo', 'Arimo-Regular Arimo-Bold Arimo-Italic Arimo-BoldItalic', 'same metrics', 'fonts-croscore'],
    ['TeX Gyre Heros', 'TeXGyreHeros-Regular TeXGyreHeros-Bold TeXGyreHeros-Italic TeXGyreHeros-BoldItalic', 'same metrics', 'fonts-texgyre'],
    ['Nimbus Sans', 'NimbusSans-Regular NimbusSans-Bold NimbusSans-Italic NimbusSans-BoldItalic', 'same metrics', 'fonts-urw-base35']],
  courier: [['Liberation Mono', 'LiberationMono LiberationMono-Bold LiberationMono-Italic LiberationMono-BoldItalic', 'same metrics', 'fonts-liberation'],
    ['Cousine', 'Cousine-Regular Cousine-Bold Cousine-Italic Cousine-BoldItalic', 'same metrics', 'fonts-croscore'],
    ['Nimbus Mono PS', 'NimbusMonoPS-Regular NimbusMonoPS-Bold NimbusMonoPS-Italic NimbusMonoPS-BoldItalic', 'same design', 'fonts-urw-base35']],
  narrow: [['Liberation Sans Narrow', 'LiberationSansNarrow LiberationSansNarrow-Bold LiberationSansNarrow-Italic LiberationSansNarrow-BoldItalic', 'same metrics', 'fonts-liberation'],
    ['Nimbus Sans Narrow', 'NimbusSansNarrow-Regular NimbusSansNarrow-Bold NimbusSansNarrow-Oblique NimbusSansNarrow-BoldOblique', 'same metrics', 'fonts-urw-base35']],
  calibri: [['Carlito', 'Carlito-Regular Carlito-Bold Carlito-Italic Carlito-BoldItalic', 'same metrics', 'fonts-crosextra-carlito']],
  cambria: [['Caladea', 'Caladea-Regular Caladea-Bold Caladea-Italic Caladea-BoldItalic', 'same metrics', 'fonts-crosextra-caladea']],
  georgia: [['Gelasio', 'Gelasio-Regular Gelasio-Bold Gelasio-Italic Gelasio-BoldItalic', 'same metrics', '']],
  schoolbook: [['TeX Gyre Schola', 'TeXGyreSchola-Regular TeXGyreSchola-Bold TeXGyreSchola-Italic TeXGyreSchola-BoldItalic', 'same design', 'fonts-texgyre'],
    ['C059', 'C059-Roman C059-Bold C059-Italic C059-BdIta', 'same design', 'fonts-urw-base35']],
  bookman: [['TeX Gyre Bonum', 'TeXGyreBonum-Regular TeXGyreBonum-Bold TeXGyreBonum-Italic TeXGyreBonum-BoldItalic', 'same design', 'fonts-texgyre'],
    ['URW Bookman', 'URWBookman-Light URWBookman-Demi URWBookman-LightItalic URWBookman-DemiItalic', 'same design', 'fonts-urw-base35']],
  gothic: [['TeX Gyre Adventor', 'TeXGyreAdventor-Regular TeXGyreAdventor-Bold TeXGyreAdventor-Italic TeXGyreAdventor-BoldItalic', 'same design', 'fonts-texgyre'],
    ['URW Gothic', 'URWGothic-Book URWGothic-Demi URWGothic-BookOblique URWGothic-DemiOblique', 'same design', 'fonts-urw-base35']],
  garamond: [['EB Garamond', 'EBGaramond-Regular EBGaramond-Bold EBGaramond-Italic EBGaramond-BoldItalic', 'same design', 'fonts-ebgaramond']],
  verdana: [['DejaVu Sans', 'DejaVuSans DejaVuSans-Bold DejaVuSans-Oblique DejaVuSans-BoldOblique', 'similar design', 'fonts-dejavu-core']],
  // (Symbol's letters are Greek and mathematical signs; these fonts have them under their Unicode values)
  symbol: [['OpenSymbol', 'OpenSymbol OpenSymbol OpenSymbol OpenSymbol', 'a symbol font', 'fonts-opensymbol'],
    ['DejaVu Sans', 'DejaVuSans DejaVuSans-Bold DejaVuSans-Oblique DejaVuSans-BoldOblique', 'a symbol font', 'fonts-dejavu-core']],
};
// A PDF font's family (its PostScript name without the style, in lower case, no spaces) -> [TR_FAM key, the original's
// own name, the package that adds the original].
const TR_FAMS = [
  [/^(arialnarrow|helveticanarrow)/, 'narrow', 'Arial Narrow'],
  [/^(bookantiqua|palatino|palatinolinotype|palladio|urwpalladio)/, 'palatino', 'Palatino'],
  [/^(timesnewroman|times)/, 'times', 'Times New Roman', 'ttf-mscorefonts-installer'],
  [/^(arial|helvetica)/, 'arial', 'Arial', 'ttf-mscorefonts-installer'],
  [/^(couriernew|courier)/, 'courier', 'Courier New', 'ttf-mscorefonts-installer'],
  [/^calibri/, 'calibri', 'Calibri'], [/^cambria/, 'cambria', 'Cambria'], [/^georgia/, 'georgia', 'Georgia', 'ttf-mscorefonts-installer'],
  [/^(centuryschoolbook|newcenturyschlbk|centuryschl)/, 'schoolbook', 'Century Schoolbook'],
  [/^bookman/, 'bookman', 'Bookman'], [/^(centurygothic|avantgarde|itcavantgarde)/, 'gothic', 'Century Gothic'],
  [/^(garamond|adobegaramond|monotypegaramond|ebgaramond)/, 'garamond', 'Garamond'], [/^verdana/, 'verdana', 'Verdana', 'ttf-mscorefonts-installer'],
  [/^symbol/, 'symbol', 'Symbol'],
];
// The stand-ins for a PDF font, by PostScript name, best first: [{ ps, name, rel, pkg }]. The face is chosen by the
// weight and slant in the name ("TimesNewRomanPS-BoldItalicMT", "BookAntiqua,Bold"), else by the font's own flags.
// Computer Modern goes to its successor Latin Modern, at the nearest design size.
function trStandIns(ps, style = {}) {
  const [fam, sty = ''] = ps.split(/[-,]/, 2), s = sty.toLowerCase();
  const b = /bold|black|heavy|semibold|demi/.test(s) || (!sty && !!style.bold), i = /italic|oblique|it$|ital/.test(s) || (!sty && !!style.italic);
  const cm = /^CM(R|BX|TI|SL|SS|SSBX|SSI|TT|CSC|BXTI)(\d+)$/.exec(ps);
  if (cm) {
    const n = +cm[2], k = { R: 'LMRoman#-Regular', BX: 'LMRoman#-Bold', TI: 'LMRoman#-Italic', SL: 'LMRomanSlant#-Regular', SS: 'LMSans#-Regular', SSBX: 'LMSans#-Bold', SSI: 'LMSans#-Oblique', TT: 'LMMono#-Regular', CSC: 'LMRomanCaps#-Regular', BXTI: 'LMRoman#-BoldItalic' }[cm[1]];
    return [n, 10, 12, 9, 8].map(x => ({ ps: k.replace('#', x), name: 'Latin Modern', rel: 'same design', pkg: 'fonts-lmodern' }));
  }
  const lm = /^LM(Roman|Sans|Mono|RomanSlant|RomanCaps|RomanDemi|SansDemiCond)(\d+)-(.+)$/.exec(ps);
  if (lm) return [10, 12, 9, 8, 7, 17].filter(x => x !== +lm[2]).map(x => ({ ps: `LM${lm[1]}${x}-${lm[3]}`, name: 'Latin Modern', rel: 'same design', pkg: 'fonts-lmodern' }));
  const row = trFamOf(fam);
  if (!row) return [];
  const face = b && i ? 3 : b ? 1 : i ? 2 : 0;
  return TR_FAM[row[1]].map(([name, faces, rel, pkg]) => ({ ps: faces.split(' ')[face], name, rel, pkg }));
}
function trFamOf(fam) {
  const F = String(fam || '').replace(/(PS)?MT$/, '').replace(/[ _]/g, '').toLowerCase();
  const row = TR_FAMS.find(([re]) => re.test(F)) || null;
  // (a family's other widths and its mathematics, "ArialBlack", "CambriaMath", have no stand-in of the same metrics)
  return row && row[1] !== 'narrow' && /(narrow|black|condensed|compressed|extended|math)/.test(F) ? null : row;
}
// An installed font by PostScript name, loaded for measuring: { name (for CSS), ps, bytes, chars } or null.
async function trInstalled(job, ps) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._+, -]{0,126}$/.test(ps) || typeof native?.translation?.font !== 'function') return null;
  if (job.installed.has(ps)) return job.installed.get(ps);
  const p = (async () => {
    try {
      const r = await native.translation.font(ps); if (!r?.bytes) return null;
      const sf = sfntRead(r.bytes), chars = sf && sfntChars(sf.tables); if (!chars?.size) return null;
      const name = `inkwell-inst-${job.installed.size}`, face = new FontFace(name, r.bytes);
      await face.load(); document.fonts.add(face); job.loaded.push(face);
      return { name, ps: r.name, bytes: r.bytes, chars };
    } catch (e) { console.warn('installed font not usable', ps, e?.message); return null; }
  })();
  job.installed.set(ps, p);
  return p;
}
// The font for a run of translated text drawn in a given PDF font. In this order: the PDF's own embedded font, when it
// has every character; the same font installed (by PostScript name, the subset prefix taken off); a font that stands
// in for it; the family by name through the browser; a generic serif, sans-serif or monospace. Each choice is noted
// for the summary. Returns { face, family, generic, weight, italic, color, kind }.
async function trFontFor(job, ctx, it, text) {
  const f = it?.main?.font, color = trHex(it?.main?.fill || [0, 0, 0]), orig = trBase(f) || 'a standard font';
  const st = f?.style || fontStyleOf(''), generic = st.family === 'times' ? 'serif' : st.family === 'cour' ? 'monospace' : 'sans-serif';
  const covers = chars => [...text].every(ch => /[\s\p{M}\p{Cf}]/u.test(ch) || chars.has(ch.codePointAt(0)));
  // (a look with no text in it, such as a line of a formula's own, draws nothing, so the summary does not name it)
  const note = (kind, got) => { if (!text.trim()) return; if (!job.fontNotes.has(orig)) job.fontNotes.set(orig, new Map()); job.fontNotes.get(orig).set(got, kind); };
  const own = await trEmbedded(job, ctx, f);
  if (own && covers(own.chars)) { note('own', orig); return { face: own, family: '', generic, weight: 400, italic: false, color, kind: 'own' }; }
  let found = !!own;   // (whether a copy of the font was there, without the letters this language needs)
  if (f?.base) {
    const ins = trStandIns(orig, st);
    for (const [k, c] of [{ ps: orig }, ...ins].entries()) {
      const face = await trInstalled(job, c.ps);
      if (face) found = true;
      if (face && covers(face.chars)) {
        // (the summary says what stood in and how it matches, and, when the best match is not here, how to add it)
        if (k && text.trim()) {
          job.fontWhy.set(orig, { name: c.name, rel: c.rel });
          if (k > 1 && !(await trInstalled(job, ins[0].ps))) job.fontBest.set(orig, ins[0]);
        }
        note(k ? 'stand-in' : 'exact', face.ps);
        return { face, family: '', generic, weight: 400, italic: false, color, kind: k ? 'stand-in' : 'exact' };
      }
    }
    if (ins.length && text.trim() && !(await trInstalled(job, ins[0].ps))) job.fontBest.set(orig, ins[0]);
  }
  const fams = trFamilies(f?.base), weight = fams.weight === 400 && st.bold ? 700 : fams.weight, italic = fams.italic || st.italic;
  for (const fam of fams.list) if (trFamilyCovers(job, fam, weight, italic, text)) { note('family', fam); return { face: null, family: fam, generic, weight, italic, color, kind: 'family' }; }
  note(found ? 'lacks' : 'generic', generic);
  return { face: null, family: '', generic, weight, italic, color, kind: 'generic' };
}
async function trFlowFonts(job, ctx, q) {
  q.fonts = new Map();
  const by = new Map();
  for (const p of q.out) if (!p.atom) by.set(p.look ?? q.look, (by.get(p.look ?? q.look) || '') + p.text); else if (p.atom.word) for (const w of p.atom.word) by.set(w.look, (by.get(w.look) || '') + w.text);
  if (!by.has(q.look)) by.set(q.look, '');
  if (q.label && !q.label.atom) by.set(q.label.look, (by.get(q.label.look) || '') + q.label.text);
  for (const [k, text] of by) q.fonts.set(k, await trFontFor(job, ctx, q.lookItem.get(k) || q.lines[0].items[0], text));
}

// The CSS a font choice is drawn with. electron/typeset.js writes the same declarations (fontCss), so what is measured
// here is what is printed there.
function trApplyFont(el, ft) {
  if (ft.face) Object.assign(el.style, { fontFamily: `${ft.face.name}, ${ft.generic}`, fontWeight: '400', fontStyle: 'normal', fontSynthesis: 'none', color: ft.color });
  else Object.assign(el.style, { fontFamily: `${ft.family ? `"${ft.family}", ` : ''}${ft.generic}`, fontWeight: String(ft.weight), fontStyle: ft.italic ? 'italic' : 'normal', fontSynthesis: 'weight style', color: ft.color });
}

// ---- fitting a block into its room

// The measuring box: off screen, every inherited property back to its initial value (as in the hidden window's page),
// in the target language, which picks fonts and line-breaking rules.
function trMeasureHost(lang) {
  const host = h('div', { class: 'trm', lang, 'aria-hidden': 'true' });
  document.body.append(host);
  return host;
}
// A block's height at a size, in points (measured a little narrower than it is printed, so that a line that just fits
// here is sure to fit there); with `base`, also how far its first baseline is below its top, found with an empty
// inline box at its start, which sits on the baseline (put in only for that: it could move a line break).
function trMeasure(host, B, size, width, base = false) {
  const k = size / B.size, el = B.el;
  Object.assign(el.style, { width: width * TRC.slack + 'pt', fontSize: size + 'pt', lineHeight: B.pitch * k + 'pt', textIndent: B.indent * k + 'pt' });
  if (base) el.prepend(B.marker);
  const r = el.getBoundingClientRect(), out = { h: r.height * 0.75 };
  if (base) { out.base = (B.marker.getBoundingClientRect().bottom - r.top) * 0.75; B.marker.remove(); }
  return out;
}
// A block's translation keeps its size. It may take the room beside it (one line) and below it (down to the next thing
// drawn); what still does not fit is listed in the summary, never made smaller.
function trFit(host, B, room) {
  const S = B.size, H0 = B.n * B.pitch + 0.5, h = trMeasure(host, B, S, room.w).h;
  return { size: S, base: trMeasure(host, B, S, room.w, true).base, over: h > H0 + Math.max(0, room.below) + 0.5 };
}
// The room a block may use: its own width, or for a one-line block (whose box is only as wide as its words) up to the
// next thing beside it on that line, within its table cell or frame; and how far below it nothing is drawn.
function trRoom(B, blocks, gfx, page) {
  const s = B.size, top = B.vTop + 0.85 * s, bottom = B.vBot - (B.n === 1 ? 0.25 : 0.3) * s;
  let w = B.u1 - B.u0, x = B.u0, below = 0;
  if (!B.upright) return { x, w, below };
  const boxes = [...blocks.filter(o => o !== B && o.upright).map(o => ({ x0: o.u0, x1: o.u1, y0: o.vBot - 0.3 * o.size, y1: o.vTop + 0.85 * o.size })), ...gfx];
  const holds = g => g.x0 <= B.u0 + 1 && g.x1 >= B.u1 - 1 && g.y0 <= bottom + 1 && g.y1 >= top - 1;
  // across: the nearest thing on this line's band to each side, a frame it sits in, the page's text area
  if (B.n === 1) {
    const band = g => Math.min(g.y1, top) - Math.max(g.y0, bottom) > 0.3 * s;
    let right = Math.max(B.u1, page.textRight), left = Math.min(B.u0, page.textLeft);
    for (const g of boxes) {
      if (holds(g)) { right = Math.min(right, g.x1 - 0.4 * s); left = Math.max(left, g.x0 + 0.4 * s); continue; }
      if (!band(g)) continue;
      if (g.x0 >= B.u1 - 1) right = Math.min(right, g.x0 - 0.6 * s);
      if (g.x1 <= B.u0 + 1) left = Math.max(left, g.x1 + 0.6 * s);
    }
    if (B.col) right = Math.min(right, B.col.u1);   // in a column of paragraphs, no wider than they are
    right = Math.max(B.u1, Math.min(right, page.x1 - 12)); left = Math.min(B.u0, Math.max(left, page.x0 + 12));
    const a = B.align;   // the side it keeps: it grows away from it
    if (a === 'right') { x = left; w = B.u1 - left; } else if (a === 'center') { const half = Math.min((B.u0 + B.u1) / 2 - left, right - (B.u0 + B.u1) / 2); x = (B.u0 + B.u1) / 2 - half; w = 2 * half; } else { w = right - B.u0; }
  }
  // below: down to the nearest thing under it, the foot of a frame it sits in, or the page's lowest text
  let floor = page.textBottom;
  for (const g of boxes) {
    if (Math.min(g.x1, x + w) - Math.max(g.x0, x) <= 0) continue;
    if (holds(g)) floor = Math.max(floor, g.y0 + 0.2 * s);
    else if (g.y1 <= bottom + 0.5) floor = Math.max(floor, g.y1 + 0.3 * s);
  }
  below = Math.max(0, bottom - floor);
  return { x, w: Math.max(w, s), below };
}

// ---- one page

// A page that is designed rather than flowing (a form, a slide, a poster): its blocks are translated and set where they
// stand, at their own size. Returns what typeset needs for it; its content loses the old words here.
async function trCopyPage(job, P) {
  const ctx = job.lib.context, note = job.notes, { pg, bytes, runs, items, gfx, cb, crop, i } = P;
  const visible = items.filter(it => it.main && it.main.Tr < 3 && it.str.trim());
  const blocks = trBlocks(visible, gfx);
  if (job.autoFrom) {
    const lang = trDetect(blocks.map(B => B.text).join('\n'));
    if (lang === job.to) { note.same.push(i); return null; }
  }
  // what is translated and taken out: blocks with letters; a block of numbers only stays, unless a run it shares
  // with a translated block goes (then it is drawn again as it was)
  const take = new Set();
  for (const B of blocks) { B.redraw = /\p{L}/u.test(B.text); if (B.redraw) for (const it of B.items) for (const r of it.runs) take.add(r); }
  for (let more = true; more;) {
    more = false;
    for (const B of blocks) if (!B.redraw && B.items.some(it => it.runs.some(r => take.has(r)))) { B.redraw = true; more = true; for (const it of B.items) for (const r of it.runs) take.add(r); }
  }
  const todo = blocks.filter(B => B.redraw), words = todo.filter(B => /\p{L}/u.test(B.text));
  if (job.stop) return null;
  // (a block already in the new language is not sent; one that comes back as it was keeps its drawing, glyphs and font
  // program: a university's name on a cover, a title in English)
  const kept = new Set(words.filter(B => trSameLanguage(job, B.text)));
  await trTranslateBlocks(job.from, job.to, words.filter(B => !kept.has(B)), job);
  const fold = t => String(t || '').replace(/\s+/g, ' ').trim();
  for (const B of words) if (kept.has(B) || fold(B.outText) === fold(B.text)) kept.add(B);
  const others = new Set(todo.filter(B => !kept.has(B)).flatMap(B => B.items.flatMap(it => it.runs)));
  for (const B of kept) if (!B.items.some(it => it.runs.some(r => others.has(r)))) { B.redraw = false; for (const it of B.items) for (const r of it.runs) take.delete(r); }
  for (let k = todo.length - 1; k >= 0; k--) if (!todo[k].redraw) todo.splice(k, 1);
  for (const B of todo) if (!B.out) { B.out = B.parts.map(([k, t]) => [k, t]); B.outText = B.text; }
  // fonts, then the layout
  const page = { x0: crop.x0, x1: crop.x1, textLeft: Math.min(...blocks.map(B => B.u0)), textRight: Math.max(...blocks.map(B => B.u1)),
    textBottom: Math.max(crop.y0 + 12, crop.y0 + (Math.min(...blocks.map(B => B.vBot - 0.3 * B.size)) - crop.y0) / 2) };
  const host = job.host, specs = [], rtl = TR_RTL.has(job.to);
  for (const B of todo) {
    const looks = [...new Set([B.look, ...B.out.map(([k]) => k ?? B.look)])], fonts = new Map();
    for (const k of looks) {
      const text = B.out.filter(([kk]) => (kk ?? B.look) === k).map(([, t]) => t).join('');
      fonts.set(k, await trFontFor(job, ctx, B.lookItem.get(k) || B.items[0], k === B.look ? B.outText : text));
    }
    const main = fonts.get(B.look);
    // a one-line block's alignment comes from where it sits: in its frame (a table cell), or on the page's text area
    if (!B.align) {
      const mid = (B.u0 + B.u1) / 2, l = page.textLeft, r = page.textRight;
      const frame = B.upright && gfx.filter(g => g.x0 <= B.u0 + 1 && g.x1 >= B.u1 - 1 && g.y0 <= B.vBot && g.y1 >= B.vTop + 0.7 * B.size && g.x1 - g.x0 < (r - l) * 1.2)
        .sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];   // the innermost: the cell, not its row
      const [fl, fr] = frame ? [frame.x0, frame.x1] : [l, r];
      // (a line that shares its middle with other lines of the page, starting elsewhere, is centred: a title page's)
      const peers = blocks.filter(o => o !== B && o.upright !== false && Math.abs((o.u0 + o.u1) / 2 - mid) < 3 && Math.abs(o.u0 - B.u0) > 3).length;
      B.align = peers >= 2 || (Math.abs(mid - (fl + fr) / 2) < Math.max(B.size, 0.03 * (fr - fl)) && B.u0 - fl > 2 * B.size) ? 'center'
        : (B.rtl || B.u0 - fl > 0.3 * (fr - fl)) && Math.abs(B.u1 - fr) < 1.5 * B.size ? 'right' : 'left';
    }
    // A paragraph set from the start of its lines (the left in English, the right in Arabic) is set from the start in
    // the translation's direction too, and so are the headings and list items next to it. Other single lines (a page
    // header, a caption, a table cell) keep their side of the page, as do blocks set to the other side, centred or
    // justified.
    const dir = words.includes(B) ? (rtl ? 'rtl' : 'ltr') : B.rtl ? 'rtl' : 'ltr', start = B.rtl ? 'right' : 'left';
    B.cssAlign = B.align === start && (B.n > 1 || (B.col && !B.colFar)) ? (dir === 'rtl' ? 'right' : 'left') : B.align;
    // the block, built as typeset.js writes it, to be measured
    const el = B.el = h('div', { class: 'trm-b' });
    B.marker = h('span', { class: 'trm-mark' });
    Object.assign(el.style, { direction: dir, textAlign: B.cssAlign });
    trApplyFont(el, main);
    for (const [k, t] of B.out) {
      const ft = fonts.get(k ?? B.look);
      if (ft === main) el.append(t); else { const sp = h('span', { text: t }); trApplyFont(sp, ft); el.append(sp); }
    }
    host.append(el);
    const room = trRoom(B, blocks, gfx, page), fit = trFit(host, B, room);
    el.remove();
    if (fit.over) note.overflow.add(i);
    // the block's top left corner on the page: in its own frame (u along, v up), then turned back into page space
    const t = B.ang * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), u = room.x, v = B.vTop + fit.base;
    const px = u * c - v * s, py = u * s + v * c;
    // (the embedded font itself for now: it becomes an index into its batch's fonts when the batch is sent)
    const style = ft => ({ face: ft.face || null, family: ft.family, generic: ft.generic, weight: ft.weight, italic: ft.italic, color: ft.color });
    const spans = B.out.length > TR_LIMIT.blockSpans ? [{ text: B.outText }] : B.out.map(([k, text]) => { const ft = fonts.get(k ?? B.look); return ft === main ? { text } : { text, style: style(ft) }; });
    specs.push({
      x: px - crop.x0, y: crop.y1 - py, w: room.w, size: fit.size, line: B.pitch * fit.size / B.size, align: B.cssAlign, dir, rot: Math.abs(B.ang) < 0.01 ? 0 : -B.ang,
      indent: B.indent * fit.size / B.size, style: style(main), spans,
    });
  }
  // A page with more text than one request can hold is kept as it was (before anything is taken out of it).
  const faces = new Set(specs.flatMap(b => [b.style.face, ...b.spans.map(sp => sp.style?.face)]).filter(Boolean));
  const size = { blocks: specs.length, spans: specs.reduce((n, b) => n + b.spans.length, 0), chars: specs.reduce((n, b) => n + b.spans.reduce((m, sp) => m + sp.text.length, 0), 0), faces };
  if (size.blocks > TR_LIMIT.blocks || size.spans > TR_LIMIT.spans || size.chars > TR_LIMIT.chars || faces.size > TR_LIMIT.fonts
    || specs.some(b => b.spans.reduce((m, sp) => m + sp.text.length, 0) > TR_LIMIT.blockText)) { note.dense.push(i); return null; }
  // the old words go, every other mark on the page stays
  if (take.size) {
    rewriteStreams(ctx, pg, bytes, runs, [...take]);
    let depth = 0; for (const o of parseContent(bytes)) { if (o.op === 'q') depth++; else if (o.op === 'Q' && depth) depth--; }
    if (depth) pg.node.addContentStream(ctx.register(ctx.flateStream(' Q'.repeat(depth))));   // so the copy's text is drawn as the page began
  }
  return { w: cb.width, h: cb.height, blocks: specs, size };
}


// ---- flowing pages: reading their structure

// Fonts whose glyphs are mathematics (TeX's math italic, symbols and extension fonts, their OpenType successors, the
// Symbol font) or code (typewriter faces). Text in them is never translated: it stays as the original glyphs.
const MATH_FONT = /(Math|CMMI|CMSY|CMEX|CMBSY|MSAM|MSBM|EUFM|EUSM|EUEX|EURM|RSFS|ESINT|WASY|STMARY|MnSymbol|^Symbol|SymbolMT|TXSY|TXEX|PXSY|PXEX|TXMI|PXMI)/i;
const MONO_FONT = /(Mono|CMTT|Courier|Consol|Menlo|Inconsolata|Cousine|SourceCodePro|FiraCode|LMTT|Typewriter)/i;
const SYMBOLIC = /^[\s\d=+\-−–×·∗*/<>≤≥≠≈∼(),.:;|[\]{}!'′^_∞±→←↔∑∏∫√∂∇∈∉⊂⊆∪∩]*$/u;
// A label that starts a paragraph of its own: [12], RQ1., 3., (a), a), ii., a bullet, a section number before a gap.
const TR_LABEL = /^(\[\d+[a-z]?\]|[A-Z]{1,4}\d+[.:)]|\(?\d{1,3}[.)]|\(?[a-z][.)]|\(?[ivxlc]{1,5}[.)]|[•◦▪‣∙●○■□–—-])$/u;
const SECTION_NO = /^(\d+(\.\d+)*\.?|[A-Z](\.\d+)*\.?)$/;
const CAPTION = /^(Figure|Fig\.|Table|Tab\.|Algorithm|Listing|Abbildung|Tableau|Tabla)\s*\d/i;
const URLISH = /\b(https?:\/\/\S+|www\.\S+|doi:\s?\S+|10\.\d{4,}\/\S+|[\w.+-]+@[\w-]+\.[\w.]+)/gi;

const trBase = f => String(f?.base || '').replace(/^[A-Z]{6}\+/, '');
function trClass(it) { const b = trBase(it.main?.font); return MATH_FONT.test(b) ? 'math' : MONO_FONT.test(b) ? 'mono' : 'text'; }
const trBold = it => { const f = it.main?.font; return !!(f?.style?.bold || /bold|black|heavy|semibold/i.test(trBase(f))); };

// The gap between two columns: a strip in the middle of the page that only a few lines cross (a title, a figure set
// across both), with plenty of text on each side. null on a page of one column.
function trGutter(items, crop) {
  const its = items.filter(it => it.str.trim() && it.w > 0), W = crop.x1 - crop.x0;
  if (its.length < 20) return null;
  const lo = Math.floor(crop.x0 + 0.3 * W), hi = Math.ceil(crop.x1 - 0.3 * W), bins = new Array(hi - lo).fill(0);
  for (const it of its) for (let x = Math.max(lo, Math.floor(it.x)); x < Math.min(hi, Math.ceil(it.x + it.w)); x++) bins[x - lo]++;
  let best = null;
  for (let a = 0; a < bins.length;) {
    if (bins[a] > 0.04 * its.length) { a++; continue; }
    let b = a; while (b < bins.length && bins[b] <= 0.04 * its.length) b++;
    if (b - a >= 6 && (!best || b - a > best[1] - best[0])) best = [lo + a, lo + b];
    a = b;
  }
  if (!best) return null;
  const L = its.filter(it => it.x + it.w <= best[0] + 1), R = its.filter(it => it.x >= best[1] - 1);
  if (L.length <= 0.3 * its.length || R.length <= 0.3 * its.length) return null;
  // (a column of page numbers, as in a table of contents, is no column of text)
  if (R.filter(it => /^\s*([0-9]{1,4}|[ivxlcdm]{1,7})\s*$/i.test(it.str)).length > 0.6 * R.length) return null;
  // The columns run from the higher of the two columns' first full lines to the lower of their last ones; above and
  // below that (a title, names set apart on one line) lines are whole.
  const long = (side, w) => { const rows = new Map(); for (const it of side) { const k = Math.round(it.y / 2); rows.set(k, (rows.get(k) || 0) + it.w); } return [...rows].filter(([, sum]) => sum >= 0.5 * w).map(([k]) => k * 2); };
  const lw = best[0] - Math.min(...L.map(it => it.x)), rw = Math.max(...R.map(it => it.x + it.w)) - best[1], ly = long(L, lw), ry = long(R, rw);
  if (!ly.length || !ry.length) return null;
  // (downwards, the columns run to their lowest text: a paragraph's short last line and a footnote's are in them)
  return [best[0], best[1], Math.min(Math.min(...L.map(it => it.y)), Math.min(...R.map(it => it.y))) - 6, Math.max(Math.max(...ly), Math.max(...ry)) + 6];
}
// Lines: pieces on one baseline, left to right (in two columns, each column's own). A smaller piece just above or
// below a line, beside its text (a subscript, an exponent, a footnote mark), joins that line.
function trLines(items, gutter = null) {
  const its = items.filter(it => it.str).sort((a, b) => b.y - a.y || a.x - b.x), lines = [];
  const side = it => (!gutter || it.y < gutter[2] || it.y > gutter[3] ? 0 : it.x + it.w <= gutter[0] + 1 ? 1 : it.x >= gutter[1] - 1 ? 2 : 3);   // 3: across
  for (const it of its) {
    const ln = lines.slice(-8).find(l => Math.abs(l.y - it.y) <= 0.3 * Math.min(l.size0, it.size) && (!gutter || !it.str.trim() || l.side === 3 || side(it) === 3 || l.side === side(it)));
    if (ln) { ln.items.push(it); if (it.str.trim() && side(it) === 3) ln.side = 3; } else lines.push({ y: it.y, size0: it.size, items: [it], side: it.str.trim() ? side(it) : 0 });
  }
  // a line that crosses the gutter takes in what was split off it on the same baseline (a title, a caption across both)
  for (const l of lines.filter(x => x.side === 3)) for (const o of lines.filter(x => x !== l && x.side !== 3 && Math.abs(x.y - l.y) <= 0.3 * Math.min(x.size0, l.size0))) { l.items.push(...o.items); o.items = []; }
  for (let k = lines.length - 1; k >= 0; k--) if (!lines[k].items.length) lines.splice(k, 1);
  // a line's size: that of most of its letters (sizes a hair apart counted together), exactly as the page has it
  const sizeOf = l => {
    const n = new Map();
    for (const it of l.items) { const k = Math.round(it.size * 10) / 10, e = n.get(k) || { count: 0, size: it.size }; e.count += Math.max(1, it.str.trim().length); n.set(k, e); }
    return [...n.values()].sort((a, b) => b.count - a.count)[0].size;
  };
  for (const l of lines) l.size = sizeOf(l);
  for (const l of [...lines].sort((a, b) => a.size - b.size)) {
    const big = o => Math.max(...o.items.map(it => it.size));   // a line's largest glyphs: a formula's line has small ones too
    const host = lines.find(o => o !== l && (!gutter || o.side === l.side || o.side === 3) && big(l) * 1.12 < big(o) && Math.abs(o.y - l.y) <= 0.75 * big(o)
      && l.items.every(it => o.items.some(q => it.x <= q.x + q.w + 0.5 * o.size && it.x + it.w >= q.x - 0.5 * o.size)));
    if (host) { host.items.push(...l.items); lines.splice(lines.indexOf(l), 1); }
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    const ink = l.items.filter(it => it.str.trim());
    l.x0 = Math.min(...ink.map(it => it.x)); l.x1 = Math.max(...ink.map(it => it.x + it.w));
    l.text = ink.map(it => it.str).join(' ');
    const chars = ink.flatMap(it => [...it.str.replace(/\s/g, '')].map(() => it));
    l.math = chars.filter(it => it.cls === 'math' || (it.cls === 'text' && SYMBOLIC.test(it.str))).length / Math.max(1, chars.length);
    l.mono = chars.filter(it => it.cls === 'mono').length / Math.max(1, chars.length);
    l.bigop = ink.some(it => /Extension|CMEX/i.test(trBase(it.main?.font)) || /[∑∏∫⋃⋂]/.test(it.str));
  }
  return lines.filter(l => Number.isFinite(l.x0)).sort((a, b) => b.y - a.y);
}

// Text pieces of a line in chunks, split where a wide gap or a cell's side parts them (table cells, two names on one line).
function trChunks(line, rules = [], toc = false) {
  const out = [];
  let cur = null;
  for (const it of line.items) {
    if (!it.str.trim()) { if (cur) cur.items.push(it); continue; }
    const gap = cur ? it.x - cur.x1 : 0;
    const ruled = cur && rules.some(g => g.x1 - g.x0 <= 2 && g.x0 > cur.x1 - 0.5 && g.x1 < it.x + 0.5 && g.y0 < line.y + 0.5 * line.size && g.y1 > line.y);
    // (in a table of contents, an entry's number and its title are apart by a tab stop, which may be narrower than a
    // gap between columns: "2.1.1    Menaxhimi i Memories". The title is a cell of its own, so it keeps its place.)
    const label = toc && out.length === 1 && gap > 0.6 * line.size && /^((\d{1,3}|[A-Z]|[IVXLC]{1,6})([.)]\d{1,3})*[.):]?)$/.test(cur.items.map(x => x.str).join('').trim());
    if (!cur || gap > Math.max(1.0 * line.size, 4) || ruled || label) out.push(cur = { items: [], x0: it.x, x1: it.x + it.w, line });
    cur.items.push(it); cur.x1 = Math.max(cur.x1, it.x + it.w);
  }
  for (const c of out) { while (c.items.length && !c.items.at(-1).str.trim()) c.items.pop(); c.text = c.items.map(it => it.str).join('').replace(/\s+/g, ' ').trim(); }
  return out;
}

// Running heads and footers: the top or bottom line of a page, set apart from the text, that is a page number or comes
// back at the same place on other pages (or, in a one-page document, sits at the very edge). They are set again on
// every page of the copy, with the page numbers counted again.
function trFurniture(pages) {
  const cand = [];
  for (const p of pages) {
    const L = p.lines, H = p.crop.y1 - p.crop.y0;
    if (L.length < 2) continue;
    const [a, b] = [L[0], L[1]], [z, y] = [L.at(-1), L.at(-2)];
    // (a page number alone may sit closer to the text, as Word's footers do)
    const apart = l => (/^([\divxlc]{1,6})$/i.test(l.text.trim()) ? 1.5 : 2.2) * l.size;
    if (a.y > p.crop.y1 - 0.15 * H && a.y - b.y > apart(a)) cand.push({ p, line: a, top: true });
    if (z.y < p.crop.y0 + 0.12 * H && y.y - z.y > apart(z)) cand.push({ p, line: z, top: false });
  }
  const key = c => c.line.text.replace(/\d+/g, '#').replace(/\s+/g, ' ');
  for (const c of cand) {
    const number = /^((page|p\.)\s*)?([\divxlc]{1,6})(\s*(of|\/)\s*\d+)?$/i.test(c.line.text.trim());
    const again = cand.some(o => o !== c && o.p !== c.p && o.top === c.top && key(o) === key(c) && Math.abs(o.line.y - c.line.y) < 4);
    const edge = pages.length === 1 && (c.top ? c.line.y > c.p.crop.y1 - 0.1 * (c.p.crop.y1 - c.p.crop.y0) : c.line.y < c.p.crop.y0 + 0.09 * (c.p.crop.y1 - c.p.crop.y0));
    if (!number && !again && !edge) continue;
    c.line.furniture = c.top ? 'head' : 'foot';
    c.line.number = /\d/.test(c.line.text) ? +(/(\d+)(?!.*\d)/.exec(c.line.text)?.[1]) : trRoman(c.line.text.trim());
    c.line.roman = !/\d/.test(c.line.text) && c.line.number != null ? (/^[ivxlcdm]+$/.test(c.line.text.trim()) ? 'lower' : 'upper') : null;
    (c.top ? (c.p.heads ??= []) : (c.p.foots ??= [])).push(c.line);
    c.p.lines.splice(c.p.lines.indexOf(c.line), 1);
  }
}

// A page's columns: one, or two when many lines end before the middle and many start after it.
// The value most of these are near (to the nearest point), exactly: the middle one of that group.
function trUsual(vals) {
  const g = new Map();
  for (const v of vals) { const k = Math.round(v); if (!g.has(k)) g.set(k, []); g.get(k).push(v); }
  const m = [...g.values()].sort((a, b) => b.length - a.length)[0].sort((a, b) => a - b);
  return m[m.length >> 1];
}
// A column's right edge: where most of its long lines end (a line ending in a hyphen or a stop may hang past it).
const trRightEdge = (lines, x0, x1) => { const long = lines.filter(l => l.x1 - l.x0 > 0.75 * (x1 - x0)); return long.length ? trUsual(long.map(l => l.x1)) : x1; };
function trColumns(p) {
  const L = p.lines.filter(l => l.text.length > 3);
  if (p.gutter && L.length) {
    const left = L.filter(l => l.x1 <= p.gutter[0] + 1), right = L.filter(l => l.x0 >= p.gutter[1] - 1);
    if (left.length && right.length) return [left, right].map(side => { const x0 = Math.min(...side.map(l => l.x0)), x1 = Math.max(...side.map(l => l.x1)); return { x0, x1: trRightEdge(side, x0, x1) }; });
  }
  if (!L.length) return [{ x0: p.crop.x0 + 72, x1: p.crop.x1 - 72 }];
  const x0 = Math.min(...L.map(l => l.x0)), x1 = Math.max(...L.map(l => l.x1)), mid = (x0 + x1) / 2;
  const left = L.filter(l => l.x1 < mid - 4), right = L.filter(l => l.x0 > mid + 4);
  if (left.length >= 0.3 * L.length && right.length >= 0.3 * L.length) {
    return [{ x0: Math.min(...left.map(l => l.x0)), x1: Math.max(...left.map(l => l.x1)) }, { x0: Math.min(...right.map(l => l.x0)), x1: Math.max(...right.map(l => l.x1)) }];
  }
  // where most lines start (exactly: the middle one of those), unless that is well in from the leftmost text
  const near = [...L.map(l => l.x0)].sort((a, b) => a - b), groups = new Map();
  for (const v of near) { const k = Math.round(v); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(v); }
  const most = [...groups.values()].sort((a, b) => b.length - a.length)[0], at = most[most.length >> 1];
  return [{ x0: at <= x0 + 2 ? at : x0, x1: trRightEdge(L, x0, x1) }];
}

// The parts of a page that keep their drawing and move as a whole: ruled regions (algorithms, code, tables, whose cells
// are translated), display equations, figures, and lines of code. Each is { box: [x0, y0, x1, y1], lines, kind }.
function trBands(p, body) {
  const g = p.gfx, bands = [], used = new Set();
  const inside = (l, b) => l.y > b[1] && l.y < b[3] && l.x0 >= b[0] - 2 && l.x1 <= b[2] + 2;
  const hr = g.filter(r => r.y1 - r.y0 <= 1.6 && r.x1 - r.x0 >= 20).sort((a, b) => b.y0 - a.y0);
  // ruled regions: rules of the same width, close above one another, with lines between them
  const taken = new Set();
  for (const r of hr) {
    if (taken.has(r)) continue;
    const chain = [r];
    // (not across a picture or a caption between two rules: a table above a figure and a ruled box below it are apart)
    const between = (a, b) => g.some(o => !hr.includes(o) && (o.x1 - o.x0) * (o.y1 - o.y0) > 30 && o.y1 <= a.y0 + 1 && o.y0 >= b.y1 - 1 && o.x1 > r.x0 && o.x0 < r.x1)
      || body.some(l => l.y < a.y0 && l.y > b.y1 && l.x0 >= r.x0 - 2 && l.x1 <= r.x1 + 2 && CAPTION.test(l.text));
    for (const s of hr) if (!taken.has(s) && s !== r && Math.abs(s.x0 - r.x0) < 4 && Math.abs(s.x1 - r.x1) < 4 && s.y0 < chain.at(-1).y0 && chain.at(-1).y0 - s.y0 < 12 * p.body && !between(chain.at(-1), s)) chain.push(s);
    const box = [r.x0 - 1, chain.at(-1).y0 - 1.5, r.x1 + 1, r.y1 + 1.5], lines = body.filter(l => inside(l, box));
    if (chain.length < 2 || !lines.length) continue;
    for (const s of chain) taken.add(s);
    const rows = lines.filter(l => trChunks(l, g).length >= 2);
    bands.push({ kind: rows.length >= 2 ? 'table' : 'ruled', box, lines });
    lines.forEach(l => used.add(l));
  }
  // a footnote's rule: short, low on the page, with smaller text under it
  for (const r of hr) {
    if (taken.has(r)) continue;
    const under = body.filter(l => !used.has(l) && l.y < r.y0 && l.size < p.body * 0.95);
    // (it starts at a column's left edge: a fraction's bar low on a page is set in)
    const atEdge = p.cols.some(c => Math.abs(r.x0 - c.x0) < 3);
    if (atEdge && r.x1 - r.x0 < 0.45 * (p.cols.at(-1).x1 - p.cols[0].x0) && r.y0 < p.crop.y0 + 0.4 * (p.crop.y1 - p.crop.y0) && under.length && under.every(l => l.y < r.y0)) { p.footRule = r; taken.add(r); under.forEach(l => { l.footnote = true; }); }
  }
  // A table of contents: lines that end in a page number at a common right edge, set apart from their entry by a gap
  // or by dot leaders. It is read as a table (trTableCells): each entry translated in its place and wrapping there,
  // its number kept at the right, the leaders drawn again between them (trTocLeaders).
  const pageNo = l => { const its = l.items.filter(it => it.str.trim()), last = its.at(-1); if (!last || its.length < 2) return null;
    const m = /(?:^|[\s.…]{2,})([0-9]{1,4}|[ivxlcdm]{1,7})\s*$/i.exec(last.str); if (!m) return null;
    const before = its.at(-2), gap = last.x + last.w * (1 - m[1].length / last.str.length) - (before.x + before.w);
    const leader = /[.…]{3,}/.test(last.str) || /^[.…\s]{3,}$/.test(before.str);
    return gap > 1.5 * l.size || leader ? { left: last.x + last.w * (1 - m[1].length / last.str.length), right: last.x + last.w, leader } : null; };
  // (the numbers line up on their right edge, or on their left one when the tab stop is a left one)
  const sameStop = (a, b) => { const p = pageNo(a), q = pageNo(b); return Math.abs(p.right - q.right) < 3 || Math.abs(p.left - q.left) < 3; };
  const tocs = body.filter(l => !used.has(l) && !l.footnote && pageNo(l)).sort((a, b) => b.y - a.y);
  for (let k = 0; k < tocs.length;) {
    let j = k;
    // (two entries are three lines apart at most: one that wraps has a line of its own between them)
    while (j + 1 < tocs.length && tocs[j].y - tocs[j + 1].y < 3.6 * tocs[j].size && sameStop(tocs[j], tocs[j + 1])) j++;
    if (j - k + 1 >= 4) {
      const top = tocs[k].y, bottom = tocs[j].y, x0 = Math.min(...tocs.slice(k, j + 1).map(l => l.x0)) - 2, right = Math.max(...tocs.slice(k, j + 1).map(l => pageNo(l).right)) + 2;
      // (and the lines among them without a number: the first lines of entries that wrap)
      // (Word lets such a first line run on past the page numbers' column, almost to the margin)
      const lines = body.filter(l => !used.has(l) && !l.footnote && l.y <= top + 0.5 && l.y >= bottom - 0.5 && l.x0 >= x0 && l.x1 <= right + 4 * l.size), its = lines.flatMap(l => l.items.filter(it => it.str.trim()));
      lines.forEach(l => used.add(l));
      bands.push({ kind: 'table', toc: true, leaders: lines.some(l => pageNo(l)?.leader), lines,
        box: [Math.min(...its.map(it => it.x)) - 1, Math.min(...its.map(it => it.y - 0.35 * it.size)), Math.max(...its.map(it => it.x + it.w)) + 1, Math.max(...its.map(it => it.y + 0.95 * it.size))] });
    }
    k = j + 1;
  }
  // display equations: lines mostly of mathematics, not at the start of the text's lines, and their neighbours
  // (at least one glyph in a math font: a line of digits, like the year a reference ends with, is text)
  // Display mathematics: a line mostly in math fonts set in from its column's margin, one with a big operator, or one set
  // in that ends in an equation number at the margin (words in a formula, like "median", make it look less mathematical)
  const colOf = l => [...p.cols].reverse().find(c => l.x0 >= c.x0 - 2) || p.cols[0];
  const inset = l => l.x0 > colOf(l).x0 + 1.5 * l.size;
  const numbered = l => { const it = l.items.filter(o => o.str.trim()).at(-1); return !!it && /^\(\d+[a-z]?\)$/.test(it.str.trim()) && Math.abs(it.x + it.w - colOf(l).x1) < 3; };
  const disp = body.filter(l => !used.has(l) && !l.footnote && l.items.some(it => it.cls === 'math') && ((l.math >= 0.5 && inset(l)) || (l.bigop && l.math >= 0.3) || (inset(l) && numbered(l))));
  for (const l of disp) {
    if (used.has(l)) continue;
    const group = [l];
    for (let more = true; more;) {
      more = false;
      for (const o of body) if (!used.has(o) && !group.includes(o) && group.some(q => Math.abs(q.y - o.y) < 1.8 * Math.max(q.size, o.size)) && (disp.includes(o) || /^\(\d+[a-z]?\)$/.test(o.text.trim()))) { group.push(o); more = true; }
    }
    group.forEach(o => used.add(o));
    const its = group.flatMap(o => o.items.filter(it => it.str.trim()));
    const box = [Math.min(...its.map(it => it.x)) - 1, Math.min(...its.map(it => it.y - 0.35 * it.size)), Math.max(...its.map(it => it.x + it.w)) + 1, Math.max(...its.map(it => it.y + 0.95 * it.size))];
    for (const r of g) if (r.y0 >= box[1] - 2 && r.y1 <= box[3] + 2 && r.x0 >= box[0] - 2 && r.x1 <= box[2] + 2) { box[1] = Math.min(box[1], r.y0 - 0.5); box[3] = Math.max(box[3], r.y1 + 0.5); }
    bands.push({ kind: 'math', box, lines: group });
  }
  // figures: pictures, forms and drawings (what is not a rule), with the text inside them (labels in a chart)
  const shapes = g.filter(r => !hr.includes(r) && !(r.x1 - r.x0 <= 1.6 && r.y1 - r.y0 >= 10 && bands.some(b => b.kind === 'table')) && !bands.some(b => r.x0 >= b.box[0] - 1 && r.x1 <= b.box[2] + 1 && r.y0 >= b.box[1] - 1 && r.y1 <= b.box[3] + 1) && (r.x1 - r.x0) * (r.y1 - r.y0) > 30);
  const figs = [], gapX = 3 * p.body;
  const close = (a, b) => (a[0] < b[2] + gapX && a[2] > b[0] - gapX && a[1] < b[3] + 6 && a[3] > b[1] - 6);   // side by side on a shared band, or near
  for (const r of shapes) figs.push([r.x0, r.y0, r.x1, r.y1]);
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < figs.length && !merged; a++) for (let b = a + 1; b < figs.length; b++) {
      if (!close(figs[a], figs[b])) continue;
      const [A, B] = [figs[a], figs[b]];
      figs[a] = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])]; figs.splice(b, 1); merged = true; break;
    }
  }
  for (const f of figs) for (const r of hr) if (!taken.has(r) && r.y0 > f[1] - 4 && r.y1 < f[3] + 4 && Math.min(r.x1, f[2]) - Math.max(r.x0, f[0]) > 0.5 * (f[2] - f[0])) { f[0] = Math.min(f[0], r.x0); f[2] = Math.max(f[2], r.x1); f[1] = Math.min(f[1], r.y0); f[3] = Math.max(f[3], r.y1); taken.add(r); }
  for (const f of figs) {
    // a box behind lines of running text (a shaded paragraph) is not a figure
    const lines = body.filter(l => !used.has(l) && inside(l, f));
    if (lines.length >= 2 && lines.every(l => l.text.length > 40)) continue;
    lines.forEach(l => used.add(l));
    // a grid of boxes with rows of cells in it is a table (its cells are translated), not a picture
    const rows = lines.filter(l => trChunks(l, g).length >= 2);
    bands.push({ kind: rows.length >= 2 ? 'table' : 'figure', box: [f[0] - 0.5, f[1] - 0.5, f[2] + 0.5, f[3] + 0.5], lines });
  }
  // code: lines in a typewriter face from end to end; not the rest of an address or a name in that face that the line
  // above, ending in it, broke off (that line's paragraph goes on)
  const above = l => body.filter(o => o !== l && o.y > l.y && o.y - l.y < 1.6 * l.size && o.x0 < l.x1 && o.x1 > l.x0).sort((a, b) => a.y - b.y)[0];
  const brokenOff = l => { const it = above(l)?.items.filter(o => o.str.trim()).at(-1); return !!it && it.cls === 'mono' && above(l).mono < 0.9; };
  for (const l of body) if (!used.has(l) && !l.footnote && l.mono > 0.9 && l.text.length > 1 && !brokenOff(l)) {
    used.add(l);
    const its = l.items.filter(it => it.str.trim());
    bands.push({ kind: 'code', box: [l.x0 - 1, Math.min(...its.map(it => it.y - 0.35 * it.size)), l.x1 + 1, Math.max(...its.map(it => it.y + 0.95 * it.size))], lines: [l] });
  }
  // a rule drawn across the text on its own (not a fraction's bar, an underline or a table's), which moves with it
  for (const r of hr) {
    if (taken.has(r) || bands.some(b => r.x0 >= b.box[0] - 2 && r.x1 <= b.box[2] + 2 && r.y0 >= b.box[1] - 2 && r.y1 <= b.box[3] + 2)) continue;
    if (body.some(l => r.y0 > l.y - 0.45 * l.size && r.y0 < l.y + l.size && r.x0 < l.x1 && r.x1 > l.x0)) continue;
    bands.push({ kind: 'rule', box: [r.x0 - 0.5, r.y0 - 0.5, r.x1 + 0.5, r.y1 + 0.5], lines: [] });
  }
  // neighbouring code lines are one block
  return { bands: trMergeBands(bands.filter(b => b.kind !== 'code'), bands.filter(b => b.kind === 'code')), used };
}
function trMergeBands(bands, code) {
  code.sort((a, b) => b.box[3] - a.box[3]);
  for (const c of code) {
    const prev = bands.find(b => b.kind === 'code' && b.box[1] - c.box[3] < 0.9 * (c.lines[0].size) * 1.6 && b.box[1] >= c.box[3] - 1 && Math.abs(b.box[0] - c.box[0]) < 30);
    if (prev) { prev.box = [Math.min(prev.box[0], c.box[0]), Math.min(prev.box[1], c.box[1]), Math.max(prev.box[2], c.box[2]), Math.max(prev.box[3], c.box[3])]; prev.lines.push(...c.lines); } else bands.push(c);
  }
  return bands;
}

// Paragraphs from a column's lines, top to bottom. A line starts a new paragraph when the line above ended short of
// the margin (and the line's first word would have fitted there), when it is indented past the paragraph's left edge, when it starts with a label, when the space above it
// is wider than the line spacing, when its size changes, or when a heading's style ends.
function trParagraphs(p, lines, col) {
  const paras = [];
  const looks = l => trLook(l.items.find(it => it.str.trim()) || l.items[0]);
  const wholeLook = l => { const k = new Set(l.items.filter(it => /\p{L}/u.test(it.str)).map(trLook)); return k.size === 1 ? [...k][0] : null; };
  const startsLabel = l => { const first = l.items.find(it => it.str.trim()); const t = first?.str.trim().split(/\s+/)[0] || ''; return TR_LABEL.test(t) || (first && first.str.trim().length <= 8 && /[.:)]$/.test(first.str.trim()) && looks(l) !== trLook(l.items.filter(it => /\p{L}/u.test(it.str)).at(-1) || first)); };
  // the right edge of the text around a line: lines near it that start where it starts (or one indent further)
  const right = i => { const L = lines[i], near = lines.slice(Math.max(0, i - 4), i + 5).filter(l => l.x0 >= L.x0 - 1.0 * L.size - (cur ? Math.max(0, L.x0 - cur.left) : 0) && l.x0 <= L.x0 + 2 * L.size); return Math.max(...near.map(l => l.x1)); };
  let cur = null;
  lines.forEach((L, i) => {
    let join = !!cur;
    if (cur) {
      const prev = cur.lines.at(-1), d = prev.y - L.y, pitch = cur.lines.length > 1 ? cur.pitch : null;
      const edge = Math.max(cur.x1 ?? 0, right(i - 1)), full = prev.x1 >= edge - 1.0 * prev.size;
      // (in text set ragged right, a line ends short because the next word did not fit there: one whose first word
      // would have fitted ended its paragraph)
      const first = L.items.find(it => it.str.trim()), word = first ? /\S+/.exec(first.str.trimStart())[0] : '';
      const wrapped = !!first && prev.x1 + 0.25 * prev.size + first.w * word.length / Math.max(1, first.str.trimStart().length) > edge + 0.5;
      const centred = cur.lines.length >= 1 && Math.abs((prev.x0 + prev.x1) / 2 - (L.x0 + L.x1) / 2) < 2 && L.x0 > col.x0 + 2 * L.size && prev.x0 > col.x0 + 2 * prev.size;
      if (Math.abs(L.size - prev.size) > 0.05 * prev.size) join = false;
      else if (d < 0.7 * L.size || d > (pitch ? pitch * 1.15 : 1.6 * L.size)) join = false;
      // (a line alone, further above than the lines after it are apart, is a heading or a label of its own)
      else if (!pitch && lines[i + 1] && Math.abs(lines[i + 1].size - L.size) < 0.05 * L.size && L.y - lines[i + 1].y > 0.7 * L.size && d > 1.25 * (L.y - lines[i + 1].y)) join = false;
      else if (startsLabel(L)) join = false;
      else if (wholeLook(prev) && wholeLook(prev) !== wholeLook(L) && cur.lines.length <= 2 && trBold(prev.items[0])) join = false;
      else if (p.gfx.some(g => g.y1 - g.y0 <= 1.6 && g.y0 < prev.y - 0.25 * prev.size && g.y0 > L.y + 0.8 * L.size && g.x0 < L.x1 && g.x1 > L.x0)) join = false;
      else if (centred) join = true;
      else if (!full && !wrapped) join = false;
      else if (cur.lines.length >= 2 && L.x0 > cur.left + 0.5 * L.size && !(cur.hang && Math.abs(L.x0 - cur.left) < 0.5 * L.size)) join = false;
    }
    if (!join) { cur = { lines: [L], x1: L.x1, left: L.x0, pitch: null, col }; paras.push(cur); return; }
    if (cur.lines.length === 1) {
      cur.pitch = cur.lines[0].y - L.y;
      if (L.x0 > cur.lines[0].x0 + 0.5 * L.size) cur.hang = true;
      cur.left = L.x0;
    }
    cur.lines.push(L); cur.x1 = Math.max(cur.x1, L.x1);
  });
  return paras.map(q => trParaShape(p, q, col));
}

// A paragraph's measurements, from its lines: left edge, width, first-line indent or hanging indent, a label set in a
// column of its own, size, line pitch, and alignment (justified paragraphs end every line but the last at the margin).
function trParaShape(p, q, col) {
  const L = q.lines, n = L.length, first = L[0];
  q.size = median(L.map(l => l.size)); q.pitch = n > 1 ? median(L.slice(1).map((l, i) => L[i].y - l.y)) : p.pitchFor(q.size);
  q.x0 = n > 1 ? (q.hang ? first.x0 : Math.min(...L.slice(1).map(l => l.x0))) : first.x0;
  q.x1 = Math.max(...L.map(l => l.x1));
  q.indent = !q.hang && n > 1 && first.x0 - q.x0 > 0.3 * q.size ? first.x0 - q.x0 : 0;
  q.hangW = q.hang ? L[1].x0 - first.x0 : 0;
  const ends = L.slice(0, -1).map(l => l.x1), starts = L.slice(1).map(l => l.x0);
  // (pdf.js measures a line's end to within a point or two, so "at the margin" allows a quarter of the type size)
  const tol = Math.max(1.5, 0.25 * q.size), atEnd = ends.filter(x => Math.abs(x - q.x1) < tol).length;
  // (one line may stop short, as a line ending in an address that could not be broken does)
  const justified = n > 1 && atEnd >= Math.max(1, ends.length - (ends.length >= 3 ? 1 : 0)) && (n > 2 || Math.abs(L.at(-1).x1 - q.x1) > 2 || first.x0 - q.x0 > 0);
  const lefts = starts.every(x => Math.abs(x - q.x0 - (q.hang ? q.hangW : 0)) < tol);
  // (centred needs a line visibly shorter than the others on the same middle: lines that all fill the measure are
  // justified, whatever their middles)
  const widths = L.map(l => l.x1 - l.x0), mids = L.map(l => (l.x0 + l.x1) / 2);
  const centred = mids.every(m => Math.abs(m - mids[0]) < 2) && first.x0 > col.x0 + 2 * q.size && Math.min(...widths) < 0.9 * Math.max(...widths);
  const fills = n > 1 && L.every(l => Math.abs(l.x1 - q.x1) < Math.max(1.5, 0.25 * q.size)) && Math.abs(q.x1 - col.x1) < Math.max(2, 0.25 * q.size);
  if (n === 1) {
    const cm = (col.x0 + col.x1) / 2;
    q.align = Math.abs(mids[0] - cm) < 1.5 && first.x0 > col.x0 + 2 * q.size && first.x1 < col.x1 - 2 * q.size ? 'center'
      : Math.abs(first.x1 - col.x1) < 1.5 && first.x0 > col.x0 + 0.3 * (col.x1 - col.x0) ? 'right' : 'left';
  } else q.align = (justified || fills) && (lefts || fills) ? 'justify' : centred ? 'center' : lefts ? 'left' : ends.every(x => Math.abs(x - q.x1) < tol) ? 'right' : 'left';
  // A justified paragraph's right edge is where most of its lines end: a line ending in a hyphen or a stop may hang a
  // little past it (margin kerning), which the copy does not repeat.
  if (q.align === 'justify') {
    const at = ends.filter(x => Math.abs(x - q.x1) < tol).sort((a, b) => a - b);
    if (at.length) q.x1 = at[(at.length - 1) >> 1];
    if (Math.abs(q.x1 - col.x1) < tol) q.x1 = col.x1;   // the column's edge, when it is that
  }
  // a label: a section number before a gap, or a list label before the text a hanging indent lines up with. pdf.js may
  // run the label into the text after it, as one piece: it is split off there, at its glyphs.
  const lead = first.items.find(it => it.str.trim());
  const m0 = lead && /^(\s*)(\S+)(\s+)\S/u.exec(lead.str);
  let split = null;
  if (m0 && (SECTION_NO.test(m0[2]) || TR_LABEL.test(m0[2]))) {
    const chars = [...lead.str], boxes = trCharBoxes(lead, chars), cut = [...(m0[1] + m0[2])].length, rest = cut + [...m0[3]].length;
    const a = { ...lead, str: chars.slice(0, cut).join(''), w: boxes[cut - 1][1] - lead.x };
    const b = { ...lead, str: chars.slice(rest).join(''), x: boxes[rest][0], w: lead.x + lead.w - boxes[rest][0] };
    first.items.splice(first.items.indexOf(lead), 1, a, b);
    split = [a, b];
  }
  const words = first.items.filter(it => it.str.trim());
  q.label = null;
  if (words.length > 1) {
    const w0 = words[0], t0 = w0.str.trim(), next = words[1], textAt = q.hang ? first.x0 + q.hangW : next.x;
    if ((SECTION_NO.test(t0) || TR_LABEL.test(t0)) && (q.hang ? Math.abs(next.x - textAt) < 1.5 : next.x - (w0.x + w0.w) > 0.6 * q.size)) {
      q.label = { items: first.items.filter(it => it.x < textAt - 0.5), w: textAt - first.x0, text: t0, it: w0 };
      // (a bullet or other sign is drawn as it was, in its own font's glyph: an atom)
      const signs = q.label.items.filter(it => it.str.trim());
      if (signs.length && /^[^\p{L}\p{N}]+$/u.test(t0.trim())) {
        const x0 = Math.min(...signs.map(it => it.x)), x1 = Math.max(...signs.map(it => it.x + it.w));
        q.label.atom = { items: signs, box: [x0 - 0.2, first.y - 0.32 * first.size, x1 + 0.2, first.y + 0.95 * first.size], base: first.y, w: x1 - x0, P: first.P, text: t0, link: null };
      }
      if (!q.hang) q.labelGap = true;
      // (a list item of one line that the translation makes longer wraps at its text, not at its label)
      if (!q.hang && n === 1) { q.hang = true; q.hangW = q.label.w; }
    }
  }
  // (a number followed by an ordinary space, "1.1 Le cadre", is the heading's first word: the piece goes back whole)
  if (split && !q.label) first.items.splice(first.items.indexOf(split[0]), 2, lead);
  q.srcTop = first.y + 0.8 * q.size; q.srcBottom = L.at(-1).y - 0.3 * q.size; q.firstBase = first.y; q.lastBase = L.at(-1).y;
  q.type = 'para';
  q.heading = n <= 3 && (q.size > p.body * 1.08 || L.every(l => l.items.filter(it => /\p{L}/u.test(it.str)).every(trBold))) && !L.at(-1).text.endsWith('.');
  q.caption = CAPTION.test(first.text);
  if (q.heading && q.align === 'justify') { q.align = 'left'; q.x1 = Math.max(...L.map(l => l.x1)); }   // a heading's lines are not stretched
  return q;
}

// Everything on a flowing page, in reading order: bands and paragraphs, each with where it was ({ srcTop, srcBottom }).
function trElements(p) {
  const body = p.lines;
  const { bands, used } = trBands(p, body);
  for (const b of bands) { b.type = 'band'; b.srcTop = b.box[3]; b.srcBottom = b.box[1]; }
  const rest = body.filter(l => !used.has(l));
  const colOf = x0 => (p.cols.length > 1 ? (x0 >= p.cols[1].x0 - 4 ? 1 : 0) : 0);
  const spans = l => p.cols.length > 1 && l.x0 < p.cols[0].x1 && l.x1 > p.cols[1].x0;
  const groups = new Map();
  for (const l of rest) {
    const key = l.footnote ? 'fn' : spans(l) ? 'full' : colOf(l.x0);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }
  const els = [];
  for (const [key, lines] of groups) {
    const col = key === 'full' || key === 'fn' ? { x0: p.cols[0].x0, x1: p.cols.at(-1).x1 } : p.cols[key];
    for (const q of trParagraphs(p, lines, col)) { q.col = key === 'full' ? -1 : key === 'fn' ? -2 : key; q.footnote = key === 'fn'; els.push(q); }
  }
  for (const b of bands) { b.col = p.cols.length > 1 && b.box[0] < p.cols[0].x1 && b.box[2] > p.cols[1].x0 ? -1 : colOf(b.box[0]); els.push(b); }
  // reading order: what spans both columns above them, the first column, the second, what spans both below them
  const colTop = Math.max(-Infinity, ...els.filter(e => e.col >= 0).map(e => e.srcTop));
  const rank = e => (e.col === -2 ? 4 : e.col === -1 ? (e.srcBottom >= colTop - 1 ? 0 : 3) : 1 + e.col);
  els.sort((a, b) => rank(a) - rank(b) || b.srcTop - a.srcTop);
  // headings and captions above a band stay with what follows; a figure stays with the caption under it
  els.forEach((e, k) => {
    const nx = els[k + 1];
    if (e.type === 'para' && (e.heading || (e.caption && nx?.type === 'band'))) e.keepNext = true;
    // (as does a short lead-in, one or two lines, that ends in a colon or asks a question: a list item's "3. To
    // implement simulation models:", a research question with its answer under it)
    if (e.type === 'para' && e.lines.length <= 2 && /[:?]\s*$/.test(e.lines.at(-1)?.text || '') && nx?.type === 'para' && !nx.heading) e.keepNext = true;
    if (e.type === 'band' && nx?.type === 'para' && nx.caption) e.keepNext = true;
  });
  return els.filter(e => !e.footnote).concat(els.filter(e => e.footnote));
}

// ---- flowing pages: the words of a paragraph

// A paragraph's words as runs of one look, with its formulas and code as atoms: pieces drawn as they were, which the
// translation carries as placeholders. An atom starts at a piece in a math or typewriter font and takes in what belongs
// to it: more such pieces, a smaller roman piece beside them (a subscript like "prev"), digits and operators.
function trParaParts(q) {
  const tokens = [], skip = new Set(q.label?.items || []);
  let atomN = 0;
  const lookOf = it => trLook(it) + (it.link != null ? `|L${it.link}` : '');
  q.lines.forEach((line, li) => {
    if (li) tokens.push({ k: 'break' });
    const its = line.items.filter(it => !skip.has(it));
    let prevEnd = null;
    for (let i = 0; i < its.length;) {
      const it = its[i];
      // (a glyph of no width drawn over the next one, like the stroke of ≠, starts a formula too)
      const overlay = !!it.str.trim() && it.w < 0.5 && !!its[i + 1] && Math.abs(its[i + 1].x - it.x) < 1.5;
      // (and so does small text raised or lowered off the line, such as a citation set as a superscript: it stays as drawn)
      const raised = !!it.str.trim() && it.cls === 'text' && it.size < 0.85 * line.size && Math.abs(it.y - line.y) > 0.12 * line.size;
      if (((it.cls === 'math' || it.cls === 'mono') && it.str.trim()) || overlay || raised) {
        // a glyph drawn over the one before (the stroke of ≠, an accent) belongs with it, whatever its font
        const over = o => { const pr = its[its.indexOf(o) - 1]; return !!pr && !!o.str.trim() && (o.x < pr.x + pr.w - 0.2 || (pr.w < 0.5 && Math.abs(o.x - pr.x) < 1.5)); };
        const mono = it.cls === 'mono', part = o => o && (over(o) || (mono ? o.cls === 'mono' || (!o.str.trim() && its[its.indexOf(o) + 1]?.cls === 'mono')
          : o.cls === 'math' || (!o.str.trim() && ['math'].includes(its[its.indexOf(o) + 1]?.cls)) || (o.cls === 'text' && o.size < 0.85 * line.size) || (o.cls === 'text' && o.str.trim() && SYMBOLIC.test(o.str) && !/^[,.;:!?]+$/.test(o.str.trim()))));
        let j = i; while (j + 1 < its.length && part(its[j + 1])) j++;
        // a sentence's punctuation after it stays text; a bracket that closes one opened inside it does not
        const open = k => { const t = its.slice(i, k).map(o => o.str).join(''); return (t.match(/[([{]/g) || []).length - (t.match(/[)\]}]/g) || []).length; };
        while (j > i && (!its[j].str.trim() || (/^[,.;:!?)]+$/.test(its[j].str.trim()) && its[j].cls !== 'math' && !(/^\)/.test(its[j].str.trim()) && open(j) > 0)))) j--;
        const group = its.slice(i, j + 1).filter(o => o.str.trim());
        const x0 = Math.min(...group.map(o => o.x)), x1 = Math.max(...group.map(o => o.x + o.w));
        const y0 = Math.min(line.y - 0.32 * line.size, ...group.map(o => o.y - 0.32 * o.size)), y1 = Math.max(line.y + 0.95 * line.size, ...group.map(o => o.y + 0.95 * o.size));
        const atom = { id: atomN++, items: group, box: [x0 - 0.2, y0, x1 + 0.2, y1], base: line.y, w: x1 - x0, mono, P: line.P, link: group.find(o => o.link != null)?.link ?? null,
          before: prevEnd === null ? li > 0 || tokens.length > 0 : x0 - prevEnd > 0.12 * line.size || /\s$/.test(its[i - 1]?.str || ''), text: group.map(o => o.str).join('') };
        tokens.push({ k: 'atom', atom });
        prevEnd = x1; i = j + 1;
        const nx = its[i]; if (nx) atom.after = nx.x - x1 > 0.12 * line.size || /^\s/.test(nx.str);
        continue;
      }
      // a gap much wider than a space (two names set apart on one line): kept as an empty box of its width; in a justified
      // paragraph, a stretched space is just a space, short of a gap no stretching makes
      const wide = q.align === 'justify' && li < q.lines.length - 1 ? 4 : 2.5;
      if (prevEnd !== null && it.x - prevEnd > wide * line.size && it.str.trim()) tokens.push({ k: 'atom', atom: { id: atomN++, items: [], box: null, w: it.x - prevEnd, spacer: true, before: false, after: false, text: '' } });
      else if (prevEnd !== null && it.x - prevEnd > 0.15 * line.size && it.str.trim()) tokens.push({ k: 'space' });
      tokens.push({ k: 'text', look: lookOf(it), text: it.str, it });
      if (it.str.trim()) prevEnd = it.x + it.w;
      i++;
    }
  });
  // runs: text of one look, spaces folded in, a word split by a hyphen at a line's end joined again
  const parts = [];
  const add = (look, text) => { const last = parts.at(-1); if (last?.k === 'text' && last.look === look) last.text += text; else parts.push({ k: 'text', look, text }); };
  const tail = () => { for (let k = parts.length - 1; k >= 0; k--) if (parts[k].k === 'text') return parts[k]; return null; };
  tokens.forEach((t, k) => {
    if (t.k === 'atom') { parts.push(t); return; }
    if (t.k === 'space' || t.k === 'break') {
      const last = parts.at(-1), next = tokens[k + 1];
      // (pdf.js may end the line, or start the next, with a space of its own)
      if (t.k === 'break' && last?.k === 'text' && /\p{Ll}-\s*$/u.test(last.text) && next?.k === 'text' && /^\s*\p{Ll}/u.test(next.text)) {
        last.text = last.text.replace(/\s+$/, ''); next.text = next.text.replace(/^\s+/, '');
        if (!trHyphenKept(q, last.text, next.text)) last.text = last.text.slice(0, -1);
        return;
      }
      // a compound broken after its hyphen before a capital or a digit ("P3D-" / "DFS", "High-" / "Performance",
      // "COVID-" / "19") goes on as one word, its hyphen kept
      if (t.k === 'break' && last?.k === 'text' && /[\p{L}\p{N}]-\s*$/u.test(last.text) && next?.k === 'text' && /^\s*[\p{Lu}\p{N}]/u.test(next.text)) {
        last.text = last.text.replace(/\s+$/, ''); next.text = next.text.replace(/^\s+/, '');
        return;
      }
      // an address or a name in a typewriter face, broken at the line's end after a slash, a dot or a dash, goes on
      // without a space
      if (t.k === 'break' && last?.k === 'atom' && next?.k === 'atom' && last.atom.mono && next.atom.mono && /[/._\-=&?#]$/.test(last.atom.text)) { last.atom.after = false; next.atom.before = false; return; }
      if (last?.k === 'text') { if (!/\s$/.test(last.text)) last.text += ' '; } else if (last?.k === 'atom' && t.k === 'break') last.atom.after = true;
      return;
    }
    add(t.look, t.text);
  });
  for (const p of parts) if (p.k === 'text') p.text = p.text.replace(/\s+/g, ' ');
  if (parts[0]?.k === 'text') parts[0].text = parts[0].text.replace(/^ /, '');
  const t = tail(); if (t) t.text = t.text.replace(/ $/, '');
  q.parts = parts.filter(p => p.k !== 'text' || p.text);
  // A citation ("[4]", "[1, 2]") or a reference to an equation ("(2)"): links whose words have no letters need no
  // translating, and their tags would come back misplaced. The whole of it, brackets and commas included, goes to the
  // translation as plain text, where the model keeps it in its place in the sentence; trRelink finds it again and sets
  // it as it was, each number in its own look, with its link.
  const numLink = p => p?.k === 'text' && /\|L\d+$/.test(p.look) && !/\p{L}/u.test(p.text) && p.text.trim();
  const merged = [];
  for (let k = 0; k < q.parts.length; k++) {
    const p = q.parts[k];
    if (!numLink(p)) { merged.push(p); continue; }
    const pieces = [], prev = merged.at(-1);
    if (prev?.k === 'text' && /[[(]$/.test(prev.text)) { pieces.push({ text: prev.text.slice(-1), look: prev.look }); prev.text = prev.text.slice(0, -1); }
    let j = k;
    for (; j < q.parts.length; j++) {
      const c = q.parts[j];
      if (numLink(c)) pieces.push({ text: c.text, look: c.look, link: +/\|L(\d+)$/.exec(c.look)[1] });
      else if (c.k === 'text' && /^[,;\s–-]+$/.test(c.text) && numLink(q.parts[j + 1])) pieces.push({ text: c.text, look: c.look });
      else break;
    }
    const next = q.parts[j];
    if (next?.k === 'text' && /^[\])]/.test(next.text)) { pieces.push({ text: next.text[0], look: next.look }); next.text = next.text.slice(1); }
    // as a citation is written: no space inside its brackets, a comma and one space between numbers (the spaces around
    // it stay around it)
    const lead = /^\s*/.exec(pieces[0].text)[0], trail = /\s*$/.exec(pieces.at(-1).text)[0];
    const norm = [];
    for (const w of pieces) {
      const t = w.text.replace(/\s+/g, '');
      if (w.link == null) { if (t) norm.push({ ...w, text: t }); continue; }
      // punctuation a link's box takes in ("1," of "[1, 2]") is no part of it
      const m = /^(.*?)([,;.]*)$/.exec(t);
      if (m[1]) norm.push({ ...w, text: m[1] });
      if (m[2]) norm.push({ text: m[2], look: w.look.replace(/\|L\d+$/, '') });
    }
    norm.forEach((w, n) => { if (w.link == null && /^[,;]$/.test(w.text) && norm[n + 1]?.link != null) w.text += ' '; });
    pieces.splice(0, pieces.length, ...norm);
    const refText = pieces.map(x => x.text).join('');
    merged.push({ k: 'text', look: null, text: lead + refText + trail, ref: pieces, refText });
    k = j - 1;
  }
  q.parts = merged.filter(p => p.k !== 'text' || p.text);
  q.atoms = q.parts.filter(p => p.k === 'atom').map(p => p.atom);
  q.atoms.forEach((a, k) => { a.id = k; });   // a placeholder's number is its place in this list
  const count = new Map();
  for (const p of q.parts) if (p.k === 'text' && !p.ref) count.set(p.look, (count.get(p.look) || 0) + p.text.replace(/\s/g, '').length);
  q.look = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || trLook(q.lines[0].items[0]);
  for (const p of q.parts) if (p.ref || (p.k === 'text' && !p.text.trim())) p.look = q.look;   // (a space takes the paragraph's own look)
  // A code in a look of its own ("RQ2." in italics, "H1:" in bold): capitals and digits are no words to translate, and
  // the model rewrites them. It travels as a placeholder and is set again as it was.
  q.parts = q.parts.flatMap(p => {
    const t = p.k === 'text' && p.look !== q.look ? p.text.trim() : '';
    if (!t || !/\d/.test(t) || !/^[\p{Lu}\d][\p{Lu}\d.,:+/–-]*$/u.test(t)) return [p];
    const link = /\|L(\d+)$/.exec(p.look);
    const atom = { id: 0, items: [], box: null, w: 0, word: [{ text: t, look: p.look, link: link ? +link[1] : null }], link: null, text: t, before: true, after: true };
    return [...(/^\s/.test(p.text) ? [{ k: 'text', look: q.look, text: ' ' }] : []), { k: 'atom', atom }];
  });
  q.parts = trProtectNames(q, q.lines[0]?.P?.names);
  q.atoms = q.parts.filter(p => p.k === 'atom').map(p => p.atom);
  q.atoms.forEach((a, k) => { a.id = k; });
  q.text = q.parts.map(p => (p.k === 'atom' ? ' ' : p.text)).join('').replace(/\s+/g, ' ').trim();
  q.lookItem = new Map();
  for (const it of q.lines.flatMap(l => l.items)) { const k = lookOf(it); if (!q.lookItem.has(k)) q.lookItem.set(k, it); }
  if (q.label) { q.label.look = lookOf(q.label.it); q.lookItem.set(q.label.look, q.label.it); }
}

// ---- abbreviations, in the new language's form

// A document that defines an abbreviation ("inteligjenca artificiale (IA)", or "IA (inteligjenca artificiale)") has it
// written in the new language's form everywhere in the copy, as its long form is translated: IA is AI in English. The
// form is, in this order: the document's own, when it is already the new language's (an Albanian text that writes
// "High Performance Computing (HPC)" keeps HPC, since "High Performance Computing" stays as it is in English); a
// well-known equivalent (TR_ABBR); from a language other than English, the initials of the translated long form, when
// they make a plausible abbreviation ("Memoria Jo-Volatile (MJV)" is "Non-Volatile Memory", so NVM); else the
// document's own.
// An abbreviation the document does not define (NVM in a text that only ever writes NVM), or one that is a name, a code
// or an identifier, is never changed.
const TR_ABBR = [
  { en: 'AI', fr: 'IA', de: 'KI', es: 'IA', it: 'IA', pt: 'IA', sq: 'IA' },
  { en: 'EU', fr: 'UE', de: 'EU', es: 'UE', it: 'UE', pt: 'UE', sq: 'BE' },
  { en: 'UN', fr: 'ONU', de: 'UNO', es: 'ONU', it: 'ONU', pt: 'ONU', sq: 'OKB' },
  { en: 'WHO', fr: 'OMS', de: 'WHO', es: 'OMS', it: 'OMS', pt: 'OMS', sq: 'OBSH' },
  { en: 'GDP', fr: 'PIB', de: 'BIP', es: 'PIB', it: 'PIL', pt: 'PIB', sq: 'PBB' },
  { en: 'VAT', fr: 'TVA', de: 'MwSt', es: 'IVA', it: 'IVA', pt: 'IVA', sq: 'TVSH' },
  { en: 'CPU', fr: 'CPU', de: 'CPU', es: 'CPU', it: 'CPU', pt: 'CPU', sq: 'NJQP' },
  { en: 'NGO', fr: 'ONG', de: 'NGO', es: 'ONG', it: 'ONG', pt: 'ONG', sq: 'OJQ' },
  { en: 'ICT', fr: 'TIC', de: 'IKT', es: 'TIC', it: 'TIC', pt: 'TIC', sq: 'TIK' },
  { en: 'DNA', fr: 'ADN', de: 'DNA', es: 'ADN', it: 'DNA', pt: 'ADN', sq: 'ADN' },
  { en: 'IMF', fr: 'FMI', de: 'IWF', es: 'FMI', it: 'FMI', pt: 'FMI', sq: 'FMN' },
  { en: 'NATO', fr: 'OTAN', de: 'NATO', es: 'OTAN', it: 'NATO', pt: 'OTAN', sq: 'NATO' },
  { en: 'OECD', fr: 'OCDE', de: 'OECD', es: 'OCDE', it: 'OCSE', pt: 'OCDE', sq: 'OECD' },
  { en: 'SME', fr: 'PME', de: 'KMU', es: 'PYME', it: 'PMI', pt: 'PME', sq: 'NVM' },
];
// The long forms of common technical, scientific and organisational abbreviations in English, for a copy made in
// English when the document itself does not spell one out in English: one long form per abbreviation, everywhere.
const TR_EXPAND = {
  NUMA: 'Non-Uniform Memory Access', HPC: 'High Performance Computing', NVM: 'Non-Volatile Memory', HBM: 'High-Bandwidth Memory', DMA: 'Direct Memory Access',
  FPGA: 'Field-Programmable Gate Array', ReRAM: 'Resistive RAM', DRAM: 'Dynamic Random-Access Memory', SRAM: 'Static Random-Access Memory',
  DVFS: 'Dynamic Voltage and Frequency Scaling', PUE: 'Power Usage Effectiveness', MTTF: 'Mean Time To Failure', MTTR: 'Mean Time To Repair', MTBF: 'Mean Time Between Failures',
  SoA: 'Structure of Arrays', AoS: 'Array of Structures', MPP: 'Massively Parallel Processing', CFD: 'Computational Fluid Dynamics', GPU: 'Graphics Processing Unit',
  CPU: 'Central Processing Unit', TPU: 'Tensor Processing Unit', RAM: 'Random-Access Memory', SSD: 'Solid-State Drive', HDD: 'Hard Disk Drive', HMC: 'Hybrid Memory Cube',
  SCM: 'Storage Class Memory', ML: 'Machine Learning', AI: 'Artificial Intelligence', HPL: 'High Performance Linpack', HPCG: 'High Performance Conjugate Gradients',
  NPB: 'NAS Parallel Benchmarks', MPI: 'Message Passing Interface', DSM: 'Distributed Shared Memory', PCM: 'Phase-Change Memory', PDE: 'Partial Differential Equation',
  EDP: 'Energy-Delay Product', API: 'Application Programming Interface', OS: 'Operating System', SIMD: 'Single Instruction, Multiple Data', TLB: 'Translation Lookaside Buffer',
  ECC: 'Error-Correcting Code', IoT: 'Internet of Things', PGAS: 'Partitioned Global Address Space', CXL: 'Compute Express Link', TM: 'Transactional Memory',
  QPU: 'Quantum Processing Unit', PCA: 'Principal Component Analysis', NN: 'Neural Network', DL: 'Deep Learning', IT: 'Information Technology',
};
// Words a long form's initials pass over ("Organizata Botërore e Shëndetësisë": O, B, SH), in the languages the
// models translate most; they may also give their letter ("Internet of Things", IoT).
const TR_FUNCTION_WORDS = new Set(('of the and for in on to a an with by at from ' + 'e i të së në dhe me për nga mbi ose si deri tek te pa ndaj prej sipas drejt midis ndërmjet gjatë ' + 'de du des la le les l d et pour en à au aux sur par ' +
  'der die das dem den des und für von zur zum im am ' + 'del el los las y para con por ' + 'di della dello dei degli delle il lo gli per ' + 'do da dos das em o os as').split(/\s+/).filter(Boolean));
const trFold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// An abbreviation as written: two to ten letters or digits, starting with a capital, at least two capitals, nothing but
// capitals and digits apart from a plural "s" or a small letter inside (IoT, AoS); its letters, folded.
function trAbbrLetters(a) {
  const core = a.replace(/(?<=\p{Lu})s$/u, '');
  if (!/^\p{Lu}[\p{L}\p{N}]{1,9}$/u.test(core) || (core.match(/\p{Lu}/gu) || []).length < 2 || /\p{Ll}{2}/u.test(core)) return null;
  return [...trFold(core)];
}
// Where a long form ends with `words` and its initials give `letters`, the index of its first word (or -1). Each word
// gives its first letter, or one per part when hyphenated ("Non-Volatile"), or its first two (Albanian "Nj", "Sh"); a
// word like "of" or "e" may give none. The last word and the first must give a letter.
function trLongForm(letters, words) {
  // (a failed search is not repeated: the same letters against the same words give the same answer)
  const ini = w => trFold(w)[0], seen = new Set(), go = (li, wi, first) => {
    if (li < 0) return wi + 1 < words.length && !TR_FUNCTION_WORDS.has(words[wi + 1].toLowerCase()) ? wi + 1 : -1;
    const key = li * 64 + wi * 2 + (first ? 1 : 0); if (seen.has(key)) return -1; seen.add(key);
    if (wi < 0 || words.length - wi > 2 * letters.length + 3) return -1;
    const w = words[wi], parts = w.split(/[-‐‑]/).filter(Boolean), f = trFold(w);
    if (parts.length > 1 && parts.length <= li + 1 && parts.every((p, k) => ini(p) === letters[li - parts.length + 1 + k])) { const r = go(li - parts.length, wi - 1, false); if (r >= 0) return r; }
    if (f[0] === letters[li]) { const r = go(li - 1, wi - 1, false); if (r >= 0) return r; }
    // (a word in capitals gives all its letters: "resistive RAM" is ReRAM)
    if (/^\p{Lu}{2,}$/u.test(w) && f.length <= li + 1 && letters.slice(li - f.length + 1, li + 1).join('') === f) { const r = go(li - f.length, wi - 1, false); if (r >= 0) return r; }
    if (li >= 1 && f.length > 2 && f[0] === letters[li - 1] && f[1] === letters[li]) { const r = go(li - 2, wi - 1, false); if (r >= 0) return r; }
    if (!first && TR_FUNCTION_WORDS.has(w.toLowerCase())) return go(li, wi - 1, false);
    return -1;
  };
  return go(letters.length - 1, words.length - 1, true);
}
// The definitions in the document's own text, each abbreviation with its most frequent long form.
function trFindAbbreviations(pages) {
  const seen = new Map();   // abbreviation -> Map(long form -> times)
  const note = (a, long) => { if (!seen.has(a)) seen.set(a, new Map()); const m = seen.get(a); m.set(long, (m.get(long) || 0) + 1); };
  for (const P of pages) {
    if (!P.lines?.length) continue;
    // the page's text, a word broken at a line's end joined again
    const text = P.lines.map(l => l.text).join('\n').replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ');
    if (text.length > 200000) continue;
    for (const m of text.matchAll(/\(([\p{L}\p{N}]{2,10})\)/gu)) {   // "long form (ABBR)"
      const letters = trAbbrLetters(m[1]); if (!letters) continue;
      const words = text.slice(Math.max(0, m.index - 200), m.index).replace(/["“”„«»'‘’]/g, ' ').trim().split(/\s+/).slice(-(2 * letters.length + 3)).map(w => w.replace(/^[(\[]+|[,.;:)\]]+$/g, ''));
      const at = trLongForm(letters, words);
      if (at >= 0) note(m[1], words.slice(at).join(' '));
    }
    for (const m of text.matchAll(/(?<![\p{L}\p{N}])([\p{Lu}][\p{L}\p{N}]{1,9}) \(([^()]{3,120})\)/gu)) {   // "ABBR (long form)"
      const letters = trAbbrLetters(m[1]); if (!letters) continue;
      const words = m[2].replace(/["“”„«»]/g, ' ').trim().split(/\s+/);
      if (trLongForm(letters, words) === 0) note(m[1], words.join(' '));
    }
  }
  return new Map([...seen].map(([a, longs]) => [a, [...longs].sort((x, y) => y[1] - x[1])[0][0]]));
}
// The initials of a translated long form, its function words passed over: "World Health Organization" is WHO.
function trInitials(long) {
  const out = [];
  for (const w of long.split(/\s+/)) {
    if (!w || TR_FUNCTION_WORDS.has(w.toLowerCase().replace(/[^\p{L}]/gu, ''))) continue;
    for (const part of w.split(/[-‐‑]/)) { const c = part.replace(/^[^\p{L}\p{N}]+/u, '')[0]; if (c) out.push(c.toLocaleUpperCase()); }
  }
  return out.join('');
}
// The table's abbreviations as the copy uses them where the document does not spell them out: { to, long, src, canon,
// own }, `own` false (their long form takes the case of the sentence it is in).
function trTableAbbr(into = new Map()) {
  for (const [k, v] of Object.entries(TR_EXPAND)) if (v && !into.has(k)) into.set(k, { to: k, long: v, src: null, canon: v, own: false });
  return into;
}
// Whether two long forms say the same words, whatever their case, hyphens, plurals and words like "of": the document's
// "structure-of-arrays" is the table's "Structure of Arrays".
function trSameLong(a, b) {
  const key = s => trFold(String(s || '')).split(/[\s‐‑-]+/).filter(w => w && !TR_FUNCTION_WORDS.has(w)).map(w => w.replace(/s$/, '')).join(' ');
  return !!a && !!b && key(a) === key(b);
}
// The forms the copy uses: job.abbr, abbreviation -> { to, long } (the translated long form).
async function trAbbreviations(job, pages) {
  job.abbr = new Map();
  for (const P of pages) P.abbr = job.abbr;   // (read where names are found: a definition's long form is translated)
  const found = trFindAbbreviations(pages);
  if (!found.size) { if (job.to === 'en') trTableAbbr(job.abbr); return; }
  const list = [...found];
  let longs = [];
  try { longs = await trTranslate(job.from, job.to, list.map(([, l]) => l)); } catch { return; }
  list.forEach(([a, long], k) => {
    const t = String(longs[k] || '').trim().replace(/[.!?。]+$/u, ''), letters = trAbbrLetters(a).join(''), same = trFold(t) === trFold(long);
    const ini = trInitials(t), row = TR_ABBR.find(r => r[job.from] === a.replace(/(?<=\p{Lu})s$/u, '') && r[job.to]);
    let to = a;
    // (already the new language's: the translation is the same words, perhaps in another order, or gives its letters)
    const words0 = new Set(trFold(long).split(/[\s-]+/)), sameWords = trFold(t).split(/[\s-]+/).every(w => words0.has(w));
    if (same || sameWords || trFold(ini) === letters) to = a;
    else if (row) to = row[job.to] + (a.endsWith('s') && /\p{Lu}s$/u.test(a) ? 's' : '');
    // (an English abbreviation that is not in the table stays: other languages' technical writing uses HPC, CPU and
    // NVM as they are; a local one, the Albanian MJV, takes the initials of its translation, NVM)
    else if (job.from !== 'en' && ini.length >= 2 && ini.length <= 6 && Math.abs(ini.length - letters.length) <= 1 && /^\p{Lu}+$/u.test(ini)) to = ini;
    // (its one long form: the table's, whatever words the document or the model use for it, "Structure of Arrays" for
    // "structure-of-arrays" and "Power Usage Effectiveness" for "energy use effectiveness"; the document's own only
    // where it means something else by the abbreviation, its long form spelling it with none of the table's words)
    const own = same || sameWords ? long : null, table = job.to === 'en' ? TR_EXPAND[to.replace(/(?<=\p{Lu})s$/u, '')] : null;
    const said = own || t, other = !!table && !!said && trFold(trInitials(said)) === letters && !trSameLong(said, table) &&
      !trFold(said).split(/[\s-]+/).some(w => w.length > 3 && trFold(table).split(/[\s-]+/).some(v => v.slice(0, 4) === w.slice(0, 4)));
    job.abbr.set(a, { to, long: t || long, src: long, canon: (other ? own : table) || own || null, own: !!own });
  });
  // the table's abbreviations the document uses without spelling them out in the new language
  if (job.to === 'en') trTableAbbr(job.abbr);
}
// An abbreviation's one long form, in the number the abbreviation has ("FPGAs": "Field-Programmable Gate Arrays").
function trCanon(m, a) {
  if (!m?.canon) return null;
  return /\p{Lu}s$/u.test(a) && !/s$/.test(m.canon) ? m.canon + 's' : m.canon;
}
const TR_ACRO_ENDINGS = {
  sq: { plural: ['të', 've', 'ave', 't'], other: /^(ja|je|në|së|it|in|i|ës|ët|ash|s|ja|n|së|ra|ri)$/ },
  tr: { plural: ['lar', 'ler', 'ları', 'leri'], other: /^(\p{Ll}{1,4})$/u },
  fi: { plural: ['t', 'iden', 'ita', 'issa'], other: /^(\p{Ll}{1,4})$/u },
  hu: { plural: ['k', 'ek', 'ok'], other: /^(\p{Ll}{1,4})$/u },
  et: { plural: ['d', 'de'], other: /^(\p{Ll}{1,4})$/u },
};
// A long form in the number of the words it replaces: "Graphics Processing Units (GPU)" keeps its plural.
function trPlural(c, last) {
  const a = trFold(String(last || '')), b = trFold(c.split(/\s+/).at(-1));
  return !/s$/.test(c) && (a === b + 's' || a === b + 'es') ? c + 's' : c;
}
// A long form in the case of the words it replaces: the table's, which the sentence spells in lower case, in lower case
// ("computational fluid dynamics (CFD)"); the document's own as the document writes it.
function trCased(m, c, said) {
  return !m.own && /^\p{Ll}/u.test(String(said || '').replace(/^[“"‘]/u, '')) ? c.replace(/\p{Lu}(?=\p{Ll})/gu, ch => ch.toLowerCase()) : c;
}
// A translated text with each abbreviation's one long form where it is spelled out next to it: "NUMA (Not Equal to
// Memory)" is "NUMA (Non-Uniform Memory Access)"; and "high-performance computing (HPC)", the model's own words for the
// long form, the document's ("High Performance Computing (HPC)"). Words are only replaced where they are the long
// form: in brackets after the abbreviation, or the model's translation of the long form right before it.
function trCanonApply(job, text) {
  if (!text || !job?.abbr || !/\(/.test(text)) return text;
  let out = text;
  for (const [a, m] of job.abbr) {
    if (!m?.canon) continue;
    // (and its plural, "FPGAs", with the plural long form)
    const to = m.to + (/\p{Lu}s$/u.test(a) && !/s$/.test(m.to) ? 's' : ''), ab = to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (/s$/.test(to) ? '' : 's?');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${ab})(\\s*)\\(([\\p{L}][\\p{L}\\s'’,-]{2,80})\\)`, 'gu'), (all, x, sp, inner) => (inner.trim().split(/\s+/).length >= 2 ? `${x}${sp}(${trCased(m, trCanon(m, x), inner)})` : all));
    // (words right before "(ABBR)" whose initials spell it, hyphenated words counting a letter a part and words like
    // "and" none, are the one long form: "high-performance computing (HPC)" and "High Band Memory (HBM)" are "High
    // Performance Computing (HPC)" and "High-Bandwidth Memory (HBM)"; inside quotes, the quotes stay)
    const letters = trAbbrLetters(to);
    if (letters) out = out.replace(new RegExp(`((?:[“"‘]?[\\p{L}][\\p{L}'’‐‑-]*[”"]?\\s+){1,${2 * letters.length + 1}})\\((${ab})\\)`, 'gu'), (all, words, x) => {
      const ws = words.trim().split(/\s+/), core = ws.map(w => w.replace(/^[“"‘]|[”"]$/gu, ''));
      let at = trLongForm(letters, core);
      // (or its last two or three words in another order, which the model swapped: "RAM resistant (ReRAM)")
      for (let k = 2; at < 0 && k <= Math.min(3, core.length); k++) {
        const tail = core.slice(-k), orders = k === 2 ? [[1, 0]] : [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
        if (orders.some(o => trLongForm(letters, o.map(j => tail[j])) === 0)) at = core.length - k;
      }
      if (at < 0) return all;
      const take = ws.slice(at), open = /^[“"‘]/u.exec(take[0])?.[0] || '', close = /[”"]$/u.exec(take.at(-1))?.[0] || '';
      return [...ws.slice(0, at), open + trCased(m, trPlural(trCanon(m, x), core.at(-1)), core[at]) + close].join(' ') + ` (${x})`;
    });
    const said = String(m.long || '').trim(); if (!said || /\p{N}/u.test(said)) continue;
    const words = said.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+');
    out = out.replace(new RegExp(`(?<![\\p{L}])${words}(\\s*\\((${ab})\\))`, 'giu'), (all, tail, x) => trCased(m, trPlural(trCanon(m, x), all.slice(0, -tail.length).trim().split(/\s+/).at(-1)), all.slice(0, -tail.length)) + tail);
  }
  return out;
}
// Before translation: the long form a definition spells out in the document's language, "llogaritja me performancë të
// lartë (HPC)" or "Fushat e Programueshme të Portave të Përgjithshme (FPGA)", put in as the copy's one long form ("High
// Performance Computing (HPC)"), so that the model writes the sentence around it with no word of its own inside it
// ("high-performance computing systems (HPC)"). Its words are those right before "(ABBR)" whose initials spell it, or,
// in a language that says them in another order, as many words of substance as the long form has (in "sistemeve të
// kompjuterizimit me performancë të lartë", the last three: "systems" stays outside).
function trLongFormsIn(abbr, text, put = null) {
  if (!abbr?.size || !text || !/\(/.test(text)) return text;
  const hits = [];
  for (const site of trLongFormSites(abbr, text)) {
    // (one in another word order only where its translation was found to say the same thing: trLearnLongForms)
    if (site.how === 'order' && !site.entry.orders?.has(trOrderKey(site.said))) continue;
    // (not where the words are the long form's already, in another case or spelling: "phase-change memory (PCM)" goes
    // as written, set to the one long form after, trCanonApply; written over, the model may stumble on the sentence)
    if (site.said !== site.canon && !trSameLong(site.said, site.canon)) { hits.push(site); put?.push({ a: site.a, said: site.said, canon: site.canon }); }
  }
  let out = text;
  for (const h of hits.reverse()) out = out.slice(0, h.s) + h.canon + out.slice(h.e);
  return out;
}
// The abbreviation's entry, for its plural too ("FPGAs": the entry of "FPGA").
function trAbbrEntry(abbr, a) {
  return abbr?.get(a) || (/\p{Lu}s$/u.test(a) ? abbr?.get(a.slice(0, -1)) : null) || null;
}
// The definitions in a text, "long form (ABBR)", whose abbreviation has a long form in the copy: each with where its
// long form is ({ s, e }), its words (said), the one long form (canon), and how its words were found: their initials
// spell the abbreviation ('initials'), or they are as many words of substance as the long form has ('order').
function trLongFormSites(abbr, text) {
  const out = [];
  for (const m of text.matchAll(/\(([\p{L}\p{N}]{2,10})\)/gu)) {
    const a = m[1], entry = trAbbrEntry(abbr, a), c = trCanon(entry, a), letters = trAbbrLetters(a);
    if (!c || !letters) continue;
    // the words before it, back to a stop, a bracket or an opening quote (a closing quote may end the long form)
    // (in the 400 characters before it, its first word dropped where the window cuts one)
    const toks = [], from = Math.max(0, m.index - 400), ts = [...text.slice(from, m.index).matchAll(/\S+/gu)];
    if (from > 0 && /\S/u.test(text[from - 1] || '')) ts.shift();
    for (const t of ts.reverse()) {
      const raw = t[0], core = raw.replace(/^[“"‘„«]+/u, '').replace(/[”"’»]+$/u, ''), at = from + t.index + raw.indexOf(core);
      if (/^[([]/u.test(raw) || !/^\p{L}[\p{L}‐‑-]*$/u.test(core) || (toks.length && /[.,;:!?)\]]$/u.test(raw.replace(/[”"’»]+$/u, '')))) break;
      toks.unshift({ w: core, s: at, e: at + core.length });
      if (/^[“"‘„«]/u.test(raw) || toks.length > 2 * letters.length + 3) break;
    }
    if (!toks.length || /[.,;:!?]$/u.test(text.slice(toks.at(-1).s, m.index).trim().replace(/[”"’»]+$/u, ''))) continue;
    const words = toks.map(t => t.w);
    let at = trLongForm(letters, words), how = 'initials';
    if (at < 0) { at = trContentSpan(words, c); how = 'order'; }
    if (at < 0) continue;
    // (a long form the document writes in the plural, "Processing Units (GPU)", is the plural one)
    const canon = trPlural(c, words.at(-1));
    out.push({ a, entry, canon, how, s: toks[at].s, e: toks.at(-1).e, said: text.slice(toks[at].s, toks.at(-1).e) });
  }
  return out;
}
// A long form's words as one key, whatever their case, accents, spaces and hyphens (a page's text and a paragraph's
// may join a word broken at a line's end differently).
const trOrderKey = t => trFold(t).replace(/[\s‐‑-]+/gu, '');
// The definitions whose words are in another order than the abbreviation's letters ("efektiviteti i përdorimit të
// energjisë (PUE)"), kept for trLongFormsIn only where their own translation shares words with the one long form
// ("energy use effectiveness", "Power Usage Effectiveness"): "ruajtjes jo të paqëndrueshme (SSD)", non-volatile
// storage, names an example in brackets, not the long form of SSD.
async function trLearnLongForms(job, pages) {
  if (!job.abbr?.size) return;
  const seen = new Map();
  for (const P of pages) {
    if (!P.lines?.length) continue;
    const text = P.lines.map(l => l.text).join('\n').replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ');
    if (text.length > 200000) continue;
    for (const site of trLongFormSites(job.abbr, text)) if (site.how === 'order') seen.set(trOrderKey(site.said) + '\u0000' + site.a, site);
  }
  const list = [...seen.values()].slice(0, 400);
  if (!list.length) return;
  let got = [];
  try { got = await trTranslate(job.from, job.to, list.map(x => x.said)); } catch { return; }
  const stems = t => trFold(t).split(/[\s‐‑-]+/).filter(w => w.length >= 3 && !TR_FUNCTION_WORDS.has(w)).map(w => w.slice(0, 4));
  list.forEach((x, k) => {
    const t = String(got[k] || ''), mine = stems(t), want = stems(x.canon);
    const shared = want.filter(w => mine.includes(w)).length;
    if (trFold(trInitials(t)) === trAbbrLetters(x.a).join('') || shared >= Math.max(1, Math.ceil(want.length / 3))) (x.entry.orders ??= new Set()).add(trOrderKey(x.said));
  });
}
// Where a long form in another word order starts: as many words of substance (hyphenated ones counting a word a part)
// as the one long form has, counted back from its end, or -1.
function trContentSpan(words, canon) {
  const parts = w => w.split(/[‐‑-]/).filter(Boolean), small = w => TR_FUNCTION_WORDS.has(w.toLowerCase());
  const need = canon.split(/\s+/).flatMap(parts).filter(w => !small(w)).length;
  let n = 0;
  for (let k = words.length - 1; k >= 0; k--) {
    const w = words[k];
    if (small(w)) { if (k === words.length - 1) return -1; continue; }
    if (/^\p{Lu}[\p{Lu}\p{N}]+s?$/u.test(w)) return -1;   // (another abbreviation: no long form here)
    n += parts(w).length;
    if (n === need) return k;
    if (n > need) return -1;
  }
  return -1;
}
// The words around an abbreviation in brackets set right, after translation (the model moves a bracket it does not
// understand): "(X)" goes right after its long form, wherever in the sentence that is ("Non-Volatile Memory
// Technologies, (NVM)" is "Non-Volatile Memory (NVM) Technologies,"), before a comma that came between them, and
// inside a long form split around it ("Direct Memory (DMA) Access" is "Direct Memory Access (DMA)"). A bare
// abbreviation does not end up after its sentence's stop ("run on. GPU" is "run on GPUs."), nor before the stop of the
// sentence before the one it opens in the original ("(SSD) NVM. It offers" is "(SSD). NVM offers"), nor before a
// preposition left with nothing after it ("NUMA for, which" is "for NUMA, which"). Then each long form is the one
// long form (trCanonApply). `src`: the paragraph's original text.
const TR_ACRO = '\\p{Lu}[\\p{Lu}\\p{N}]{1,9}';
const TR_PREPS = 'for|in|on|of|to|with|by|at|from|into|onto|across|about';
// (the things one counts, as a long form ends: a bare "GPU" after "on" is "GPUs" in English)
const TR_COUNTABLE = /(Unit|Array|Drive|Disk|Device|Cube|Processor|Accelerator|Node|Core|Network|Computer|Card|Controller|Module|Server|Chip)$/;
function trAcronymText(job, text, src = '') {
  if (!text || !job?.abbr) return text;
  let s = text;
  // a noun the original sets after an abbreviation that names its kind, at the end of a phrase ("arkitekturat NUMA"),
  // which English sets before it: "in architectures NUMA (63)" is "in NUMA architectures (63)" (a plural noun after a
  // preposition only)
  s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${TR_PREPS})\\s+(\\p{Ll}{3,}s)\\s+(${TR_ACRO})(?=\\s*(?:[.,;:!?]|\\(\\d|[\\uE000-\\uF8FF]|$))`, 'gu'), (all, prep, noun, x) =>
    (new RegExp(`\\p{Ll}{3,}\\s+${x}(?=\\s*(?:[.,;:!?(]|$))`, 'u').test(src) ? `${prep} ${x} ${noun}` : all));
  const bare = new RegExp(`^${TR_ACRO}s?$`, 'u');
  // an abbreviation after its paragraph's last stop, where the original ends with it: back before the stop
  s = s.replace(new RegExp(`([\\p{L}\\p{N}])([.!?])\\s+(${TR_ACRO})(s?)\\s*$`, 'u'), (all, prev, stop, x, pl) => {
    if (!new RegExp(`(?<![\\p{L}\\p{N}])${x}\\S{0,4}\\s*[.!?]["”’)]*\\s*$`, 'u').test(src.trim())) return all;
    const m = job.abbr.get(x), before = /(\S+)$/u.exec(s.slice(0, s.length - all.length) + prev)?.[1] || '';
    const many = !pl && new RegExp(`^(${TR_PREPS})$`, 'i').test(before) && TR_COUNTABLE.test(m?.canon || '') ? 's' : pl;
    return `${prev} ${x}${many}${stop}`;
  });
  // an abbreviation that opens a sentence in the original, set in the sentence before it with "It" in its place ("(SSD)
  // NVM. It offers", "NVM storage. It offers"): back where it was; or set at its sentence's start with the pronoun still
  // after it ("NVM It offers")
  const opens = (text, x) => [...text.matchAll(new RegExp(`(?:^|[.!?]\\s+)(${x})(?=\\s)`, 'gu'))].map(m => m[1]);
  for (const x of new Set(opens(src, TR_ACRO))) {
    const xs = x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // (only where the copy opens fewer sentences with it than the original)
    let missing = opens(src, xs).length - opens(s, xs).length;
    for (const m of [...s.matchAll(/([.!?])\s+(?:It|This)\s+(?=\p{Ll})/gu)].reverse()) {
      if (missing <= 0) break;
      const s0 = Math.max(0, ...[...s.slice(0, m.index).matchAll(/[.!?]\s+/gu)].map(k => k.index + k[0].length)), sent = s.slice(s0, m.index);
      const hits = [...sent.matchAll(new RegExp(`(?<![\\p{L}\\p{N}(])${xs}(?![\\p{L}\\p{N})])`, 'gu'))];
      if (hits.length !== 1 || hits[0].index === 0) continue;
      const h = s0 + hits[0].index, gone = s.slice(0, h).replace(/\s+$/u, '') + (/^[\s]*[,.;:!?)]/u.test(s.slice(h + x.length)) ? '' : ' ') + s.slice(h + x.length).replace(/^\s+/u, '');
      const at = m.index - (s.length - gone.length);
      s = gone.slice(0, at) + gone.slice(at).replace(/^([.!?])\s+(?:It|This)\s+/u, `$1 ${x} `);
      missing--;
    }
    s = s.replace(new RegExp(`(^|[.!?]\\s+)(${xs})\\s+(?:It|This)\\s+(?=\\p{Ll})`, 'u'), (all, lead, a) => `${lead}${a} `);
  }
  // a preposition left after an abbreviation, before a comma or a stop: before it
  s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${TR_ACRO}s?)\\s+(${TR_PREPS})(?=[,;:.!?])`, 'gu'), (all, x, prep) => `${prep} ${x}`);
  // each "(X)" right after its long form
  for (const [a, m] of job.abbr) {
    const x = m.to, letters = trAbbrLetters(x); if (!letters) continue;
    const re = new RegExp(`\\(${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\)`, 'gu');
    // (in the original, followed by a stop, a comma or a word like "and": it ends its words there, not inside them)
    const next = new RegExp(`\\(${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\)\\s*(\\S*)`, 'u').exec(src)?.[1] ?? null;
    const ends = next != null && (!next || /^[,.;:!?)]/u.test(next) || TR_FUNCTION_WORDS.has(next.toLowerCase()));
    // (each from the last, its place found again after every move, until none moves: a move shifts the others)
    for (let round = 0, moved = true; moved && round < 3; round++) {
      moved = false;
      for (let k = [...s.matchAll(re)].length - 1; k >= 0; k--) {
        const hit = [...s.matchAll(re)][k]; if (!hit) continue;
        const t = trAcronymPlace(s, hit.index, hit[0], letters, ends);
        if (t !== s) { s = t; moved = true; }
      }
    }
  }
  return trCanonApply(job, s);
}
// A word the model wrote twice running ("processing processing", "more more predictable") once, where the original
// repeats no word of substance (Albanian's "të të dhënave" repeats a small word only).
const TR_REPEAT = /(?<![\p{L}\p{N}])(\p{L}[\p{L}'’-]*)\s+\1(?![\p{L}\p{N}])/giu;
function trNoRepeats(text, src = '') {
  if (!text || [...String(src).matchAll(TR_REPEAT)].some(m => !TR_FUNCTION_WORDS.has(m[1].toLowerCase()))) return text;
  return text.replace(TR_REPEAT, (all, w) => (TR_FUNCTION_WORDS.has(w.toLowerCase()) ? all : w));
}
// One "(X)" at `i` set right after its long form (trAcronymText).
function trAcronymPlace(s, i, br, letters, ends = false) {
  const end = i + br.length;
  // the sentence it is in: from after the stop before it to its own stop
  let s0 = 0;
  for (const m of s.slice(0, i).matchAll(/[.!?]["”’)]*\s+(?=["“‘(]?[\p{Lu}\p{N}])/gu)) s0 = m.index + m[0].length;
  const stop = /[.!?](?=["”’)]*(\s|$))/u.exec(s.slice(end)), s1 = stop ? end + stop.index : s.length;
  const toks = (from, to) => [...s.slice(from, to).matchAll(/\S+/gu)].map(t => {
    const raw = t[0], core = raw.replace(/^[“"‘(]+/u, '').replace(/[”"’),.;:!?]+$/u, '');
    // (ce: where its word ends; qe: after a closing quote that follows it)
    const ce = from + t.index + raw.indexOf(core) + core.length, qe = ce + (/^[”"’]+/u.exec(raw.slice(raw.indexOf(core) + core.length))?.[0].length || 0);
    return { raw, core, s: from + t.index, e: from + t.index + raw.length, ce, qe, punct: /[,.;:!?]$/u.test(raw.replace(/[”"’)]+$/u, '')), word: /^\p{L}[\p{L}‐‑'’-]*$/u.test(core) };
  });
  const before = toks(s0, i), after = toks(end, s1);
  const spells = list => { const ws = []; for (let k = list.length - 1; k >= 0 && list[k].word && (k === list.length - 1 || !list[k].punct); k--) ws.unshift(list[k]); const at = trLongForm(letters, ws.map(t => t.core)); return at < 0 ? null : ws.slice(at); };
  const last = before.at(-1);
  // already right after it
  if (last && !last.punct && spells(before)) return s;
  // a comma or the like between them: before it
  // (the comma goes after it, unless a stop or a comma already follows it: "Memory, (NVM)." is "Memory (NVM).")
  if (last?.punct && last.word && spells(before)) return s.slice(0, last.qe) + ' ' + br + (/^[,.;:!?]/u.test(s.slice(end)) ? '' : s.slice(last.qe, i).replace(/\s+$/u, '')) + s.slice(end);
  // split around it: the words after it that end the long form come before it
  if (last && !last.punct && last.word) {
    for (let j = 1; j < letters.length && j <= after.length; j++) {
      const tail = after.slice(0, j);
      if (tail.some((t, k) => !t.word || (k < j - 1 && t.punct)) || TR_FUNCTION_WORDS.has(tail[0].core.toLowerCase())) break;
      const ws = [...before, ...tail], run = spells(ws);
      if (run && run[0].s < i) return s.slice(0, i).replace(/\s+$/u, '') + s.slice(end, tail.at(-1).qe) + ' ' + br + s.slice(tail.at(-1).qe);
    }
  }
  // elsewhere in the sentence: the nearest run of words that spells it, not already followed by a bracket
  const all = [...before, ...after];
  let best = null;
  for (let k = 0; k < all.length; k++) {
    const t = all[k];
    if (!t.word || /^\s*\(/u.test(s.slice(t.e))) continue;
    const run = spells(all.slice(0, k + 1).filter(u => (u.s < i) === (t.s < i)));
    if (!run) continue;
    const d = t.s < i ? i - t.e : t.s - end;
    if (!best || d < best.d) best = { t, d };
  }
  // no long form in the sentence: where the original has it end its words, it goes past the words the model set after
  // it, to a stop or a word like "and" ("non-volatile (SSD) storage." is "non-volatile storage (SSD).")
  if (!best) {
    if (!ends) return s;
    const run = [];
    for (const t of after) { if (!t.word || !/^\p{Ll}/u.test(t.core) || TR_FUNCTION_WORDS.has(t.core.toLowerCase()) || run.length >= 3) break; run.push(t); if (t.punct) break; }
    const nx = after[run.length];
    if (!run.length || !(run.at(-1).punct || !nx || TR_FUNCTION_WORDS.has(nx.core.toLowerCase()))) return s;
    return s.slice(0, i).replace(/\s+$/u, '') + s.slice(end, run.at(-1).qe) + ' ' + br + s.slice(run.at(-1).qe);
  }
  const at = best.t.e - (best.t.raw.length - best.t.raw.replace(/[,.;:!?]+$/u, '').length);   // (after a closing quote, before a comma)
  const cut = (str, a0, a1) => str.slice(0, a0).replace(/\s+$/u, '') + (/^[\s]*[,.;:!?)]/u.test(str.slice(a1)) ? '' : ' ') + str.slice(a1).replace(/^\s+/u, '');
  if (at < i) return s.slice(0, at) + ' ' + br + cut(s.slice(at), i - at, end - at).replace(/^(?=[^\s,.;:!?)])/u, ' ');
  return cut(s.slice(0, at), i, end) + ' ' + br + s.slice(at);
}
// A translated text with the document's abbreviations in the new language's form: whole words, with their plural or
// possessive ("IA", "IAs", "IA's"); and, from Albanian, an abbreviation's case ending after its hyphen ("HPC-ve",
// "IA-së") left off, as the new language does not write it.
function trAbbrApply(job, text) {
  if (!text || !job?.abbr) return text;
  let out = text;
  for (const [a, m] of job.abbr) {
    if (m.to === a) continue;
    const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?=(?:s|['’]s)?(?![\\p{L}\\p{N}]))`, 'gu'), m.to);
  }
  // (from a language that inflects an abbreviation with an ending after a hyphen or an apostrophe, "GPU-ve", "GPU'lar",
  // it comes out bare, or as a plural where the ending is one)
  const end = TR_ACRO_ENDINGS[job.from];
  if (end && job.to !== job.from) out = out.replace(/(?<![\p{L}\p{N}])(\p{Lu}[\p{Lu}\p{N}]{1,9})[-'’](\p{Ll}{1,4})(?![\p{L}\p{N}])/gu, (all, a, e) => (end.plural.includes(e) ? a + 's' : end.other.test(e) ? a : all));
  return out;
}

// ---- names, which are not translated

// What the model must not translate, because it is a name: "Chapel" would become a chapel, "Waters" water. Names are:
// identifiers and words written in camel case or with digits or pluses (DistributedBag, P3D-DFS, N-Queens, OpenMP,
// MPI+OpenMP, UPC++); addresses (web, DOI, e-mail); the authors of a reference (what comes before its title); a
// capitalised word the document never writes in lower case, where it does not open a sentence (trDocNames); and the name
// of an organisation (capitalised words ending in Laboratory, Project, Forum...). A capitalised word before a number
// ("Table 2", "Section 4") is not a name, nor is an acronym (trAcronym), nor a title's capitalised compound
// ("Work-Stealing"). Each becomes an atom; the authors and addresses always go to the model as placeholders, the other
// names first as words, and as placeholders only if the model lost them (trTranslateFlow).
const TR_ORG = /^(Laborator(y|ies)|Labs?|Universit(y|ies)|Institutes?|Cent(er|re)s?|Projects?|Foundations?|Forums?|Boards?|Groups?|Committees?|Consortium|Society|Association|Department|Council|Agency|Corporation|Inc|Ltd|GmbH|Team|Initiative|Organi[sz]ation)$/;
const TR_JOINERS = new Set(['of', 'for', 'and', 'the', 'on', 'in', 'de', 'du', 'des', 'la', 'le', 'für', 'der', '&', 'e', 'i', 'të', 'së', 'në', 'dhe']);
const TR_MONTHS = /^(January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/;
// An acronym (HPC, MPI, PhD, GPUs): the model keeps it as it is anyway, and seeing it as a word lets it put it where the
// new language wants it ("sistemet HPC" is "HPC systems") or drop it where the language says it otherwise ("PhD thesis"
// is "thèse de doctorat").
function trAcronym(w) {
  return /^\p{Lu}\p{L}{1,4}$/u.test(w.replace(/(?<=\p{Lu})s$/u, '')) && (w.match(/\p{Lu}/gu) || []).length >= 2;
}
function trIdentifier(w) {
  if (/^\.\p{Lu}{2,}$/u.test(w)) return true;   // (".NET": a name that starts with a stop)
  if (!/\p{L}/u.test(w) || trAcronym(w)) return false;
  if (/^\d+(\.\d+)?(st|nd|rd|th)$/.test(w) || /^\d+[-–]\p{Ll}+$/u.test(w)) return false;   // "2.5th", "128-core": words
  // (capitalised words joined by a hyphen are a compound in a title, "Work-Stealing"; "N-Queens", "P3D-DFS" are names)
  const caps = /^\p{Lu}[\p{L}\p{N}]*-\p{Lu}/u.test(w) && !/^\p{Lu}\p{Ll}+(-\p{Lu}\p{Ll}+)+$/u.test(w);
  return /\p{L}\+/u.test(w) || /\p{Ll}\p{Lu}/u.test(w) || (/\p{N}/u.test(w) && (w.match(/\p{L}/gu) || []).length >= 2) || caps;
}
// The document's names: capitalised words that it writes only that way, counted where they do not start a sentence
// and are not followed by a number.
function trDocNames(flow, body) {
  const cap = new Map(), low = new Set();
  for (const p of flow) for (const l of p.lines) {
    if (l.size < 0.8 * body || l.size > 1.08 * body || l.items.every(it => !/\p{L}/u.test(it.str) || trBold(it))) continue;   // (not headings)
    // (nor a line in title case, a contents entry or a heading set at the body's size: its capitals are no names)
    const content = (l.text.match(/\p{L}{4,}/gu) || []);
    if (content.length >= 2 && content.filter(w => /^\p{Lu}/u.test(w)).length >= 0.6 * content.length) continue;
    const toks = [...l.text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’+-]*/gu)];
    toks.forEach((m, k) => {
      const w = m[0].replace(/[-'’]+$/, ''), before = l.text.slice(0, m.index).trimEnd(), after = l.text.slice(m.index + m[0].length).trimStart();
      if (/^\p{Ll}/u.test(w)) { low.add(w.toLowerCase()); return; }
      // counted after a word in lower case, among words mostly in lower case: one after a stop opens a sentence, and
      // capitals among capitals make a title ("Programming Models and Applications")
      if (!/^\p{Lu}/u.test(w) || k === 0 || !/^\p{Ll}/u.test(toks[k - 1][0]) || /[.!?:;]["'’”)]*$/u.test(before) || /^\(?\d/.test(after)) return;
      const near = toks.slice(Math.max(0, k - 3), k + 4).filter((t, j) => j !== Math.min(k, 3) && /^\p{L}/u.test(t[0]) && !TR_JOINERS.has(t[0]));
      if (near.length && near.filter(t => /^\p{Lu}/u.test(t[0])).length >= 0.5 * near.length) return;
      cap.set(w, (cap.get(w) || 0) + 1);
    });
  }
  // (a name is seen three times at least: a word capitalised once or twice, "Ligji i Amdahl", is a word)
  return new Set([...cap.keys()].filter(w => w.length > 1 && cap.get(w) >= 3 && !low.has(w.toLowerCase()) && !TR_MONTHS.test(w)));
}
function trProtectNames(q, names) {
  // (a name keeps the spaces it had on each side: none in "Chapel's" or "(Chapel)")
  const out = [], atomOf = (text, look, before, after) => { const id = /\|L(\d+)$/.exec(look); return { k: 'atom', atom: { id: 0, items: [], box: null, w: 0, word: [{ text, look, link: id ? +id[1] : null }], link: null, text, before, after, exact: true } }; };
  // a reference's authors: its first words, up to the stop that ends them (not an initial's, nor "et al.")
  let authors = -1;
  if (q.label && /^\[[\w+.-]{1,12}\]$/.test(q.label.text) && q.parts[0]?.k === 'text') {
    const t = q.parts[0].text;
    for (const m of t.matchAll(/\.(\s|$)/g)) {
      const word = /(\S+)$/.exec(t.slice(0, m.index))?.[1] || '';
      if (/^(\p{Lu}|\p{Lu}\p{Ll}?\.?-?\p{Lu}|al|Jr|Sr)$/u.test(word.replace(/\.$/, ''))) continue;
      authors = m.index; break;
    }
    const part = authors > 0 ? t.slice(0, authors) : '';
    if (!part || part.split(/\s+/).length > 40 || !/^\s*\p{Lu}/u.test(part)) authors = -1;
  }
  // "Equation (3)", "Table 2" in the middle of an English sentence: the model leaves such a capitalised word as it is,
  // as if it were a name, so it is sent in lower case and translated like any other word
  // An abbreviation's one long form goes in before translation, where the document spells it out next to it: the
  // model then translates a sentence that already has it, in its own words and order (no guessed placement after)
  // (a long form in brackets after the abbreviation is set after translation, trCanonApply: the model may drop words in
  // brackets it already finds in English)
  const abbr0 = q.lines[0]?.P?.abbr;
  // (each noted, q.lf, to be undone if the model breaks it: trLongFormKept)
  if (abbr0?.size) q.parts.forEach(p => { if (p.k === 'text' && !p.ref) p.text = trLongFormsIn(abbr0, p.text, (q.lf ??= [])); });
  q.parts.forEach((p, n) => {
    if (p.k !== 'text' || p.ref) return;
    const refNext = q.parts[n + 1]?.ref;
    p.text = p.text.replace(/(?<=[\p{Ll}\d,;)]\s+)(Equations?|Tables?|Figures?|Sections?|Chapters?|Algorithms?|Appendix|Appendices|Listings?|Theorems?|Lemmas?)(?=\s+\(?\d|\s*$)/gu,
      (w, _1, at, str) => (at + w.length < str.trimEnd().length || refNext ? w.toLowerCase() : w));
  });
  q.parts.forEach((p, n) => {
    if (p.k !== 'text' || p.ref || !p.text.trim()) { out.push(p); return; }
    const t = p.text, spans = [];
    if (n === 0 && authors > 0) spans.push([0, authors, 'authors']);   // the authors, as one (their "and" is translated: trAuthorsAnd)
    if (t.length < 20000) for (const m of t.matchAll(URLISH)) spans.push([m.index, m.index + m[0].replace(/[.,;:)]+$/, '').length, 'url']);
    // (a token is trimmed of brackets and stops at its ends; very long ones, no word, are left alone)
    const toks = [...t.matchAll(/\S+/g)].filter(m => m[0].length <= 200).map(m => { const core = m[0].replace(/^[([“"'‘]+/u, '').replace(/[)\]”"'’,.;:!?]+$/u, ''), s0 = m.index + m[0].indexOf(core); return { w: core, s: s0, e: s0 + core.length }; }).filter(x => x.w);
    // (in a line set in capitals, "FAKULTETI I SHKENCAVE ... DHE", a short word in capitals is no acronym)
    const caps = (t.match(/\p{Lu}/gu) || []).length, smalls = (t.match(/\p{Ll}/gu) || []).length, shouting = caps > 2 * smalls;
    toks.forEach((x, k) => {
      const next = toks[k + 1]?.w || '';
      // (a name in brackets travels with them: the model would leave "()" behind)
      const bracketed = t[x.s - 1] === '(' && t[x.e] === ')' ? [x.s - 1, x.e + 1] : [x.s, x.e];
      if (trIdentifier(x.w)) spans.push(bracketed);
      // (an acronym in capitals, HPC or NVM, is shown as a word but must come back as written: the model may rewrite
      // one it does not know, NVM as "SME"; PhD and the like, which a language may say otherwise, are free)
      else if (trAcronym(x.w) && /^\p{Lu}[\p{Lu}\p{N}]+s?$/u.test(x.w) && !shouting) spans.push(bracketed);
      else if (names?.has(x.w) && !trAcronym(x.w) && !/^\(?\d/.test(next)) spans.push(bracketed);
    });
    // organisations: capitalised words, joined by "of", "for" and the like, ending in Laboratory, Project, Forum...
    for (let k = 0; k < toks.length; k++) {
      if (!/^\p{Lu}/u.test(toks[k].w)) continue;
      let j = k;
      while (j + 1 < toks.length && (/^\p{Lu}/u.test(toks[j + 1].w) || (TR_JOINERS.has(toks[j + 1].w) && /^\p{Lu}/u.test(toks[j + 2]?.w || '')))) j++;
      for (let e = j; e > k; e--) if (TR_ORG.test(toks[e].w)) { spans.push([toks[k].s, toks[e].e]); k = e; break; }
    }
    // (the long form of an abbreviation the document defines is no name: "World Health Organization (WHO)" is
    // translated as usual, and so is the abbreviation's form, by trAbbrApply)
    const abbr = q.lines[0]?.P?.abbr;
    if (abbr?.size && spans.length) {
      const regions = [];
      for (const [a, m] of abbr) {
        const ab = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // (the document's long form, and the one long form put in its place before translation, trLongFormsIn)
        for (const said of [m.src, trCanon(m, a)]) {
          if (!said) continue;
          const long = said.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
          for (const x of t.matchAll(new RegExp(`(${long})["”’']?\\s*\\(${ab}\\)`, 'giu'))) regions.push([x.index, x.index + x[1].length]);
          for (const x of t.matchAll(new RegExp(`${ab}\\s*\\((${long})\\)`, 'gu'))) { const at = x.index + x[0].indexOf('(') + 1; regions.push([at, at + x[1].length]); }
        }
      }
      for (let k = spans.length - 1; k >= 0; k--) if (!spans[k][2] && regions.some(([r0, r1]) => spans[k][0] < r1 && spans[k][1] > r0)) spans.splice(k, 1);
    }
    if (!spans.length) { out.push(p); return; }
    spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged = [];
    for (const sp of spans) {
      const last = merged.at(-1), gap = last ? t.slice(last[1], sp[0]) : '';
      // (names next to each other, or joined by "du", "of" and the like, are one: "Université du Luxembourg"; not two
      // abbreviations, nor a word and an abbreviation, with a preposition between them, "NUMA në HPC", which is "NUMA in
      // HPC": the preposition is translated)
      const acro = w => /^\(?\p{Lu}[\p{Lu}\p{N}]+s?\)?$/u.test(w || '');
      const joined = /^\s+(\S+)\s+$/.test(gap) && TR_JOINERS.has(gap.trim()) && !/^(and|&)$/.test(gap.trim()) && !acro(t.slice(last?.[0], last?.[1]).split(/\s+/).at(-1)) && !acro(t.slice(sp[0], sp[1]).split(/\s+/)[0]);
      if (last && (sp[0] <= last[1] || /^\s+$/.test(gap) || joined)) { last[1] = Math.max(last[1], sp[1]); last[2] = last[2] === 'authors' || sp[2] === 'authors' ? 'authors' : last[2] || sp[2]; }
      else merged.push([...sp]);
    }
    let at = 0;
    for (const [a, b, kind] of merged) {
      if (a > at) out.push({ k: 'text', look: p.look, text: t.slice(at, a) });
      const prev = out.at(-1), before = a > 0 ? /\s/.test(t[a - 1]) : !prev || prev.k !== 'text' || /\s$/.test(prev.text);
      const atom = atomOf(t.slice(a, b), p.look, before, b >= t.length || /\s/.test(t[b]));
      if (kind === 'authors') atom.atom.authors = true;
      else if (kind === 'url') atom.atom.url = true;
      else atom.atom.soft = true;   // (a name the model is first shown as words)
      out.push(atom); at = b;
    }
    if (at < t.length) out.push({ k: 'text', look: p.look, text: t.slice(at) });
  });
  return out;
}

// A word split at a line's end after a hyphen: one word broken for the line ("par-allel"), or two joined by a hyphen
// ("depth-first")? The document's other words tell, where they can: the whole word elsewhere, or the hyphenated pair,
// or both halves as words of their own.
function trHyphenKept(q, before, after) {
  const words = q.lines[0]?.P?.words;
  if (!words) return false;
  const a = /(\p{L}+)-$/u.exec(before)?.[1]?.toLowerCase(), b = /^\p{L}+/u.exec(after)?.[0]?.toLowerCase();
  if (!a || !b) return false;
  if (words.has(a + b)) return false;
  return words.has(`${a}-${b}`) || (a.length >= 3 && b.length >= 3 && words.has(a) && words.has(b));
}

// Pseudocode keywords (if, then, else: the words set in bold in an algorithm's lines), each translated once for the
// whole document, from this list where it has the language and otherwise by the model on its own, so that every "if"
// becomes the same word. They travel as placeholders; the words between them are translated as one sentence.
const TR_KEYWORDS = {
  fr: { if: 'si', then: 'alors', else: 'sinon', 'else if': 'sinon si', elif: 'sinon si', while: 'tant que', do: 'faire', for: 'pour', 'for each': 'pour chaque', foreach: 'pour chaque', each: 'chaque', to: 'à', in: 'dans', return: 'renvoyer', end: 'fin', repeat: 'répéter', until: 'jusqu’à', and: 'et', or: 'ou', not: 'non', function: 'fonction', procedure: 'procédure', input: 'entrée', output: 'sortie', require: 'requiert', ensure: 'garantit', begin: 'début', break: 'sortir', continue: 'continuer', true: 'vrai', false: 'faux' },
  de: { if: 'wenn', then: 'dann', else: 'sonst', 'else if': 'sonst wenn', elif: 'sonst wenn', while: 'solange', do: 'tue', for: 'für', 'for each': 'für jedes', foreach: 'für jedes', each: 'jedes', to: 'bis', in: 'in', return: 'gib zurück', end: 'Ende', repeat: 'wiederhole', until: 'bis', and: 'und', or: 'oder', not: 'nicht', function: 'Funktion', procedure: 'Prozedur', input: 'Eingabe', output: 'Ausgabe', require: 'Voraussetzung', ensure: 'Ergebnis', begin: 'Beginn', break: 'abbrechen', continue: 'weiter', true: 'wahr', false: 'falsch' },
  es: { if: 'si', then: 'entonces', else: 'si no', 'else if': 'si no, si', elif: 'si no, si', while: 'mientras', do: 'hacer', for: 'para', 'for each': 'para cada', foreach: 'para cada', each: 'cada', to: 'hasta', in: 'en', return: 'devolver', end: 'fin', repeat: 'repetir', until: 'hasta que', and: 'y', or: 'o', not: 'no', function: 'función', procedure: 'procedimiento', input: 'entrada', output: 'salida', require: 'requiere', ensure: 'garantiza', begin: 'inicio', break: 'salir', continue: 'continuar', true: 'verdadero', false: 'falso' },
  it: { if: 'se', then: 'allora', else: 'altrimenti', 'else if': 'altrimenti se', elif: 'altrimenti se', while: 'finché', do: 'esegui', for: 'per', 'for each': 'per ogni', foreach: 'per ogni', each: 'ogni', to: 'fino a', in: 'in', return: 'restituisci', end: 'fine', repeat: 'ripeti', until: 'finché non', and: 'e', or: 'o', not: 'non', function: 'funzione', procedure: 'procedura', input: 'input', output: 'output', require: 'richiede', ensure: 'garantisce', begin: 'inizio', break: 'esci', continue: 'continua', true: 'vero', false: 'falso' },
  pt: { if: 'se', then: 'então', else: 'senão', 'else if': 'senão se', elif: 'senão se', while: 'enquanto', do: 'faça', for: 'para', 'for each': 'para cada', foreach: 'para cada', each: 'cada', to: 'até', in: 'em', return: 'retornar', end: 'fim', repeat: 'repetir', until: 'até que', and: 'e', or: 'ou', not: 'não', function: 'função', procedure: 'procedimento', input: 'entrada', output: 'saída', require: 'requer', ensure: 'garante', begin: 'início', break: 'interromper', continue: 'continuar', true: 'verdadeiro', false: 'falso' },
};
async function trKeyword(job, phrase) {
  const key = phrase.toLowerCase();
  job.keywords ??= new Map();
  if (!job.keywords.has(key)) {
    let got = job.from === 'en' && Object.hasOwn(TR_KEYWORDS, job.to) && Object.hasOwn(TR_KEYWORDS[job.to], key) ? TR_KEYWORDS[job.to][key] : null;
    if (!got) { try { got = (await trTranslate(job.from, job.to, [key]))[0]?.trim().replace(/[.!?。]+$/u, ''); } catch { got = null; } }
    job.keywords.set(key, got || phrase);
  }
  const t = job.keywords.get(key);
  return /^\p{Lu}/u.test(phrase) ? t[0].toLocaleUpperCase(job.to) + t.slice(1) : t;
}
// A reference's authors stay as written, but for the word that joins the last two ("A, B and C"), in the new language.
async function trAuthorsAnd(job, a) {
  const w = a.word[0];
  if (!/\s(and|&)\s/.test(w.text) || job.from !== 'en') return;
  const and = await trKeyword(job, 'and');
  w.text = w.text.replace(/(,?)\s(and)\s(?=\S+\s?\S*$)/, (_, comma) => `${job.to === 'en' ? comma : ''} ${and} `);
}
async function trKeywords(job, q) {
  const out = [];
  for (const p of q.parts) {
    const it = p.k === 'text' ? q.lookItem.get(p.look ?? q.look) : null, t = it ? p.text.trim() : '';
    if (!it || !trBold(it) || !/^\p{L}[\p{L} ]*$/u.test(t) || t.split(/\s+/).length > 3) { out.push(p); continue; }
    if (/^\s/.test(p.text)) out.push({ k: 'text', look: q.look, text: ' ' });
    out.push({ k: 'atom', atom: { id: 0, items: [], box: null, w: 0, word: [{ text: await trKeyword(job, t), look: p.look, link: null }], link: null, text: t, before: true, after: true } });
    if (/\s$/.test(p.text)) out.push({ k: 'text', look: q.look, text: ' ' });
  }
  q.parts = out;
  q.atoms = q.parts.filter(p => p.k === 'atom').map(p => p.atom);
  q.atoms.forEach((a, k) => { a.id = k; });
  q.text = q.parts.map(p => (p.k === 'atom' ? ' ' : p.text)).join('').replace(/\s+/g, ' ').trim();
}

// ---- translating paragraphs, their atoms kept

// A paragraph as Bergamot's HTML: other looks as spans, atoms as <img> placeholders, addresses (web, e-mail, DOI) as
// <code>, which it leaves as they are. Always well formed, since malformed HTML stops the engine.
function trFlowHtml(q, looks) {
  let out = '';
  for (const p of q.parts) {
    if (p.k === 'atom') { out += `<img class="a${q.atoms.indexOf(p.atom)}">`; continue; }
    let html = '', last = 0;
    for (const m of p.text.matchAll(URLISH)) { html += trEscHtml(p.text.slice(last, m.index)) + `<code>${trEscHtml(m[0])}</code>`; last = m.index + m[0].length; }
    html += trEscHtml(p.text.slice(last));
    if (p.look === q.look || !p.text.trim()) { out += html; continue; }
    let n = looks.indexOf(p.look); if (n < 0) { looks.push(p.look); n = looks.length - 1; }
    out += `${/^\s*/.exec(html)[0]}<span class="s${n}">${html.trim()}</span>${/\s*$/.exec(html)[0]}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}
// Bergamot's answer back into pieces: [{ look, text }] and [{ atom }], every atom exactly once, or null.
function trParseFlow(html, looks, q) {
  const out = [], stack = [], seen = new Set();
  const ent = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|#39);/gi, (_, e) => {
    const l = e.toLowerCase();
    if (l[0] === '#') { const n = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[l] ?? '';
  });
  const re = /<span class="s(\d+)">|<\/span>|<img class="a(\d+)">|<code>([^<]*)<\/code>|<|[^<]+/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) { if (+m[1] >= looks.length) return null; stack.push(looks[+m[1]]); }
    else if (m[0] === '</span>') { if (!stack.length) return null; stack.pop(); }
    else if (m[2] !== undefined) { const a = q.atoms[+m[2]]; if (!a || seen.has(a)) return null; seen.add(a); out.push({ atom: a }); }
    else if (m[3] !== undefined) out.push({ look: stack.at(-1) ?? null, text: ent(m[3]) });
    else if (m[0] === '<') return null;
    else { const t = ent(m[0]); if (t) out.push({ look: stack.at(-1) ?? null, text: t }); }
  }
  return stack.length || seen.size !== q.atoms.length ? null : out;
}
// Spaces around atoms as the original had them (Bergamot moves the ones beside a placeholder), and runs merged.
function trSpaceAtoms(pieces) {
  const out = [];
  pieces.forEach((p, k) => {
    if (!p.atom) { out.push({ ...p }); return; }
    const prev = out.at(-1);
    if (prev && !prev.atom) {
      // (a name that the model moved next to a word is set apart from it, whatever it touched in the original)
      const before = p.atom.before || (p.atom.exact && /[\p{L}\p{N}]$/u.test(prev.text.trimEnd()));
      if (before && !/\s$/.test(prev.text)) prev.text += ' ';
      if (!before) prev.text = prev.text.replace(/\s+$/, '');
    } else if (prev?.atom && (p.atom.before)) out.push({ look: null, text: ' ' });
    out.push(p);
    const next = pieces[k + 1];
    if (next && !next.atom) {
      const n = { ...next };
      if ((p.atom.after || (p.atom.word && !p.atom.exact) || (p.atom.exact && /^[\p{L}\p{N}]/u.test(n.text))) && !/^[\s,.;:!?)\]’']/.test(n.text)) n.text = ' ' + n.text;   // never glued to the next word
      if (!p.atom.after && /^\s+[,.;:!?)]/.test(n.text)) n.text = n.text.replace(/^\s+/, '');
      pieces[k + 1] = n;
    }
  });
  const merged = [];
  for (const p of out) { const last = merged.at(-1); if (!p.atom && last && !last.atom && last.look === p.look) last.text += p.text; else merged.push(p); }
  return merged.filter(p => p.atom || p.text);
}
// What the model is shown of a paragraph: the names not in `hard` as words, in their own looks; every other atom
// (formulas, codes, keywords, references' authors, addresses, and the names it lost before) as a placeholder, numbered
// in order. `names`: the names shown as words, which the translation must give back as written.
function trFlowView(q, hard) {
  const parts = [], names = [];
  for (const p of q.parts) {
    let t = p;
    if (p.k === 'atom' && p.atom.soft && !hard.has(p.atom)) { names.push(p.atom); t = { k: 'text', look: p.atom.word[0].look, text: p.atom.word[0].text }; }
    const last = parts.at(-1);
    if (t.k === 'text' && last?.k === 'text' && last.look === t.look && !t.ref && !last.ref) last.text += t.text;
    else parts.push(t.k === 'text' ? { ...t } : t);
  }
  return { parts, atoms: parts.filter(p => p.k === 'atom').map(p => p.atom), names, look: q.look };
}
// The names a translation lost: each word of each name must come back as written, as many times as the paragraph has
// it ("Chapel", not "chapelle"; "D. Waters", not "D. Eaux"; "UPC++", not "UPC ++"). Word by word, so that a name may
// be set apart as the language wants: "Chapel’s P3D-DFS framework" is "le cadre P3D-DFS de Chapel". (Initials, an
// "’s" and words like "of" and "du" are not counted.)
function trNameWords(text) {
  return text.split(/\s+/).map(w => w.replace(/^[(\[“"'‘]+|[)\]”"'’,.;:!?]+$/gu, '').replace(/[’']s$/u, '')).filter(w => w.length > 1 && !TR_JOINERS.has(w.toLowerCase()));
}
function trCount(s, w, flags = 'gu') {
  return (s.match(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, flags)) || []).length;
}
function trLostNames(view, pieces, job = null) {
  const out = pieces.filter(p => !p.atom).map(p => p.text).join(' ').replace(/\s+/g, ' ');
  const src = view.parts.filter(p => p.k === 'text').map(p => p.text).join(' ').replace(/\s+/g, ' ');
  // (an abbreviation the model already wrote in the new language's form, AI for IA, is not lost)
  const got = w => trCount(out, w) + (job?.abbr?.get(w)?.to && job.abbr.get(w).to !== w ? trCount(out, job.abbr.get(w).to) : 0);
  return view.names.filter(a => !view.accepted?.has(a) && trNameWords(a.text).some(w => got(w) < Math.max(1, trCount(src, w))));
}
// The articles a language puts before a common noun but not before a name, as they end the text before it: each a
// pattern (what comes before the article is kept) and what the article becomes.
const TR_ARTICLES = {
  fr: [[/(^|\s)(?:de la|de l['’]|du|des)\s*$/iu, 'de '], [/(^|\s)(?:au|aux)\s*$/iu, 'à '], [/(^|\s)(?:la|le|les|l['’])\s*$/iu, '']],
  es: [[/(^|\s)del\s*$/iu, 'de '], [/(^|\s)al\s*$/iu, 'a '], [/(^|\s)(?:el|la|los|las)\s*$/iu, '']],
  it: [[/(^|\s)(?:del|dello|della|dell['’]|dei|degli|delle)\s*$/iu, 'di '], [/(^|\s)(?:il|lo|la|l['’]|i|gli|le)\s*$/iu, '']],
  pt: [[/(^|\s)(?:da|do|das|dos)\s*$/iu, 'de '], [/(^|\s)(?:o|os|as)\s*$/iu, '']],   // ("a" is also "to")
  de: [[/(^|\s)(?:der|die|das|dem|den|des)\s*$/iu, '']],
};
// A name the model translated, written back in its place: when the name's own translation ("Chapel" alone gives
// "Chapelle") is in the paragraph's translation, it is the name, and the sentence around it stays as the model built
// it. True when every lost name was put back so.
async function trNamesBack(job, view, pieces, lost) {
  job.nameTr ??= new Map();
  const left = [];
  for (const a of lost) {
    // (a name in brackets is looked for without them, which the model may set apart from it)
    const name = a.text.replace(/^\((.+)\)$/su, '$1');
    if (!job.nameTr.has(name)) { let t = null; try { t = (await trTranslate(job.from, job.to, [name]))[0]?.trim().replace(/[.!?。]+$/u, ''); } catch { t = null; } job.nameTr.set(name, t); }
    const t = job.nameTr.get(name), p = t && t !== name && t.length > 1 ? pieces.find(x => !x.atom && trCount(x.text, t, 'giu')) : null;
    if (!p) { left.push(a); continue; }
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').exec(p.text);
    // (with the article the model gave the common noun dropped: "les implémentations de la chapelle" is "les
    // implémentations de Chapel")
    let before = p.text.slice(0, m.index);
    // (a place's name in the new language's spelling, capitalised in the middle of a sentence and differing by a letter
    // or two, is a translation to keep: "Europë" is "Europe" in English. "Chapelle", two letters longer, is a chapel.)
    const sentenceStart = !/[\p{Ll}\p{N},;:]\s*$/u.test(pieces.slice(0, pieces.indexOf(p)).filter(x => !x.atom).map(x => x.text).join('') + before);
    if (/^\p{Lu}/u.test(m[0]) && !sentenceStart && Math.abs(m[0].length - name.length) <= 1 && trEdits(trFold(m[0]), trFold(name)) <= 2) { (view.accepted ??= new Set()).add(a); continue; }
    for (const [re, to] of TR_ARTICLES[job.to] || []) if (re.test(before)) { before = before.replace(re, (all, lead) => lead + to); break; }
    p.text = before + name + p.text.slice(m.index + m[0].length);
  }
  return !left.length && !trLostNames(view, pieces, job).length;
}
// How many letters to change, add or take away to turn one word into another (for short words: names).
function trEdits(a, b) {
  if (a.length > 60 || b.length > 60) return Infinity;
  let prev = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// Words between two placeholders that the model dropped ("r = q − 1 for q ∈ {1, 2}" came back as "r = q − 1 q ∈ {1,
// 2}"): put back between the same two atoms, translated on their own.
async function trKeepBetween(job, view, pieces) {
  const P = view.parts;
  for (let k = 0; k + 2 < P.length; k++) {
    const [a, t, b] = [P[k], P[k + 1], P[k + 2]];
    if (a.k !== 'atom' || t.k !== 'text' || b.k !== 'atom' || !/\p{L}/u.test(t.text) || t.text.trim().split(/\s+/).length > 4) continue;
    const ia = pieces.findIndex(p => p.atom === a.atom), ib = pieces.findIndex(p => p.atom === b.atom);
    if (ia < 0 || ib < 0) continue;
    // (the words are lost when the two atoms came back with nothing but spaces or stops between them)
    const mid = pieces.slice(ia + 1, ib);
    if (ib <= ia || mid.some(p => p.atom || /\p{L}/u.test(p.text))) continue;
    const words = await trKeyword(job, t.text.trim().replace(/^[,;:]\s*|\s*[,;:]$/g, ''));
    // (words the model moved to just before the first atom or just after the second are there already)
    const near = `${pieces[ia - 1]?.atom ? '' : (pieces[ia - 1]?.text || '').slice(-40)} ${pieces[ib + 1]?.atom ? '' : (pieces[ib + 1]?.text || '').slice(0, 40)}`;
    if (!words || trCount(near, words, 'giu')) continue;
    const look = t.look === view.look ? null : t.look, punct = mid.map(p => p.text).join('').trim();
    pieces.splice(ia + 1, mid.length, { look, text: ` ${punct ? punct + ' ' : ''}${words} ` });
  }
  return pieces;
}
// Translates a page's paragraphs. Those with other looks or atoms go through the HTML mode, the others as plain text.
// A name goes as words first, so that the model writes the sentence around it as the language wants ("Introduction to
// High Performance Computing", not "Introduction High to Performance Computing"); only a name it lost or translated
// goes again as a placeholder (unless its own translation is found in the sentence and written back: trNamesBack), in
// a second go, then those it lost in that one, and at the last go every name. When an
// atom does not come back exactly once, the text between the atoms is translated piece by piece instead, so no formula
// is ever lost.
async function trTranslateFlow(job, paras) {
  const hard = new Map(paras.map(q => [q, new Set()]));
  let todo = paras;
  for (let go = 0; go < 4 && todo.length; go++) {
    if (go === 3) for (const q of todo) for (const a of q.atoms) if (a.soft) hard.get(q).add(a);
    const views = todo.map(q => trFlowView(q, hard.get(q))), got = views.map(() => null), looks = [], html = [], plain = [];
    views.forEach((v, i) => (v.atoms.length || v.parts.some(p => p.k === 'text' && p.look !== v.look) ? html : plain).push(i));
    if (html.length) {
      let r = null;
      try { r = await trTranslate(job.from, job.to, html.map(i => trFlowHtml(views[i], looks)), { html: true }); } catch (e) { console.warn('translate (html)', e); trStop(); }
      for (const [n, i] of html.entries()) {
        const parsed = r && trParseFlow(r[n], looks, views[i]);
        if (parsed) { got[i] = { pieces: parsed, how: 'html' }; continue; }
        // piece by piece: the words between atoms, each translated alone
        const segs = [[]];
        for (const p of views[i].parts) { if (p.k === 'atom') segs.push(p, []); else segs.at(-1).push(p); }
        const texts = segs.filter(Array.isArray).map(s => s.map(p => p.text).join('').trim());
        const tr2 = await trTranslate(job.from, job.to, texts);
        let k = 0; const pieces = [];
        for (const s of segs) { if (Array.isArray(s)) { const t = tr2[k++]; if (t) pieces.push({ look: null, text: t }); } else pieces.push({ atom: s.atom }); }
        got[i] = { pieces, how: 'pieces' };
      }
    }
    if (plain.length) {
      const src = plain.map(i => views[i].parts.map(p => p.text).join('').replace(/\s+/g, ' ').trim());
      const r = await trTranslate(job.from, job.to, src);
      plain.forEach((i, n) => { got[i] = { pieces: [{ look: null, text: r[n] || src[n] }], how: 'plain' }; });
    }
    const again = [];
    for (const [i, v] of views.entries()) {
      const q = todo[i];
      let lost = go < 3 ? trLostNames(v, got[i].pieces, job) : [];
      // (a text that came back as it went, "Fig. 12: NUMA në HPC", was left alone because of its names: again, with
      // its names as placeholders, so that the words around them are translated)
      const fold = t => trFold(t).replace(/\s+/g, ' ').trim(), sent = v.parts.filter(x => x.k === 'text').map(x => x.text).join('');
      if (go < 3 && !lost.length && v.names.length && /\p{Ll}{2,}/u.test(sent) && fold(got[i].pieces.filter(x => !x.atom).map(x => x.text).join('')) === fold(sent)) { for (const a of v.names) hard.get(q).add(a); again.push(q); continue; }
      if (window.__trDebug && new RegExp(window.__trDebug).test(q.text)) console.warn('TRDBG', go, JSON.stringify({ src: v.parts.map(p => p.k === 'atom' ? `[${p.atom.text}]` : p.text).join(''), names: v.names.map(a => a.text), how: got[i].how, out: got[i].pieces.map(p => p.atom ? `[${p.atom.text}]` : p.text).join(''), lost: lost.map(a => a.text) }));
      if (lost.length && !(await trNamesBack(job, v, got[i].pieces, lost))) { for (const a of trLostNames(v, got[i].pieces, job)) hard.get(q).add(a); again.push(q); continue; }
      if (go < 3 && !trLongFormKept(job, q, got[i].pieces, sent)) { again.push(q); continue; }
      q.view = v; q.got = got[i];
    }
    todo = again;
  }
  for (const q of paras) {
    const v = q.view, g = q.got; if (!g) continue;
    q.out = g.how === 'html' ? trTightLinks(v, trSpaceAtoms(trTidyFlow(v, await trKeepBetween(job, v, g.pieces)))) : g.how === 'pieces' ? trSpaceAtoms(g.pieces) : g.pieces;
    delete q.view; delete q.got;
  }
  for (const q of paras) {
    if (!q.out) continue;
    // the document's abbreviations in the new language's form, in the words and in the names shown as words
    // (their long forms and brackets are set at the end, trAcronymPieces)
    for (const p of q.out) { if (!p.atom) p.text = trAbbrApply(job, p.text); else if (p.atom.soft) for (const w of p.atom.word) w.text = trAbbrApply(job, w.text); }
    // (an abbreviation kept as a placeholder, its long form in brackets after it in the words that follow)
    q.out.forEach((p, k) => {
      const n = q.out[k + 1], a = p.atom?.word?.[0]?.text?.trim(), m = a && job.abbr?.get(a), c = trCanon(m, a);
      if (c && n && !n.atom) n.text = n.text.replace(/^(\s*)\(([\p{L}][\p{L}\s'’,-]{2,80})\)/u, (all, sp, inner) => (inner.trim().split(/\s+/).length >= 2 ? `${sp}(${c})` : all));
    });
    // a citation mark the source set before a stop ("text⁽⁹⁹⁾."), which the model put after it ("text. ⁽⁹⁹⁾"), goes
    // back before it: the stop follows the mark again
    q.out.forEach((p, k) => {
      if (!p.atom?.box) return;
      const i = q.parts.findIndex(x => x.atom === p.atom), after = q.parts[i + 1], c = after?.k === 'text' ? /^[.,;:]/.exec(after.text)?.[0] : null;
      const prev = q.out[k - 1], next = q.out[k + 1];
      if (!c || !prev || prev.atom || !new RegExp(`\\${c}\\s*$`).test(prev.text) || (next && !next.atom && next.text.trimStart().startsWith(c))) return;
      prev.text = prev.text.replace(new RegExp(`\\s*\\${c}\\s*$`), '');
      if (next && !next.atom) next.text = c + (/^\s/.test(next.text) || !next.text ? next.text : ' ' + next.text); else q.out.splice(k + 1, 0, { look: null, text: c });
    });
    // (no space before a stop, a comma or a closing bracket, which the HTML mode sometimes leaves next to a tag)
    for (const p of q.out) if (!p.atom) p.text = p.text.replace(/\s+/g, ' ').replace(/ +([.,)\]])(?![\p{L}\p{N}])/gu, '$1');   // (".NET" keeps its space)
    q.out.forEach((p, k) => { if (!p.atom && k && /^ [.,)\]]/.test(p.text)) p.text = p.text.slice(1); });
    if (!q.out.some(p => p.atom || p.text.trim())) q.out = q.parts.map(p => (p.k === 'atom' ? { atom: p.atom } : { look: p.look, text: p.text }));
    q.out = q.out.map(p => (p.atom ? p : { look: p.look === q.look ? null : p.look, text: p.text }));
    trAcronymPieces(job, q);
  }
}
// Whether the long forms put in before translation (trLongFormsIn) came back whole, each right before its abbreviation
// once the brackets are set right. One the model broke ("Partial Differential Equations (PDEs)" came back as "the
// Differential Equations (PDEs) Party") is given back the document's own words, for the paragraph to go again: the model
// translates those well enough, and its words become the one long form after (trCanonApply).
function trLongFormKept(job, q, pieces, src) {
  const open = q.lf?.filter(x => !x.back);
  if (!open?.length) return true;
  const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = trAcronymText(job, trAbbrApply(job, pieces.map(p => (p.atom ? (p.atom.word ? p.atom.word.map(w => w.text).join('') : ' ') : p.text)).join('')), src);
  const broken = open.filter(x => !new RegExp(`${esc(x.canon).replace(/(\\?[\s-])+/g, '[\\s‐‑-]+')}["”’']?\\s*\\(${esc(trAbbrEntry(job.abbr, x.a)?.to || x.a)}s?\\)`, 'iu').test(text));
  for (const x of broken) {
    x.back = true;
    // (in the text right before its "(ABBR)", which may be an atom of its own)
    q.parts.some((p, k) => {
      if (p.k !== 'text') return false;
      const nx = q.parts[k + 1], tail = nx?.k === 'atom' && nx.atom.word?.[0]?.text === `(${x.a})` ? '$' : `(?=["”’']?\\s*\\(${esc(x.a)}\\))`;
      const re = new RegExp(`${esc(x.canon)}(["”’']?\\s*)${tail}`, 'u');
      if (!re.test(p.text)) return false;
      p.text = p.text.replace(re, (all, sp) => x.said + sp);
      return true;
    });
  }
  return !broken.length;
}
// The abbreviations of a translated paragraph set right and given their one long form (trAcronymText), and a word the
// model wrote twice written once (trNoRepeats), across the paragraph's pieces: a name kept as a placeholder that is an
// abbreviation in the paragraph's look is a word again (it is drawn as one anyway), and every other atom a mark that
// the rules move no word across.
function trAcronymPieces(job, q) {
  if (!job.abbr || !q.out?.length) return;
  const src = q.parts.map(p => (p.k === 'atom' ? (p.atom.word ? p.atom.word.map(w => w.text).join('') : ' ') : p.text)).join('');
  const out = q.out.map(p => {
    const w = p.atom?.soft && p.atom.word?.length === 1 ? p.atom.word[0] : null;
    return w && w.link == null && w.look === q.look && /^\(?\p{Lu}[\p{L}\p{N}]{1,9}\)?$/u.test(w.text.trim()) && trAbbrLetters(w.text.trim().replace(/[()]/g, '')) ? { look: null, text: w.text } : p;
  });
  const merged = [];
  for (const p of out) { const last = merged.at(-1); if (!p.atom && last && !last.atom && last.look === p.look) last.text += p.text; else merged.push({ ...p }); }
  const marks = merged.filter(p => p.atom);
  // (one look only, and no character of the marks' range in the words: otherwise piece by piece)
  if (merged.some(p => !p.atom && (p.look != null || /[\uE000-\uF8FF]/u.test(p.text))) || marks.length > 6000) {
    q.out = merged.map(p => (p.atom ? p : { ...p, text: trAcronymText(job, trNoRepeats(p.text, src), src) }));
    return;
  }
  const flat = merged.map(p => (p.atom ? String.fromCharCode(0xE000 + marks.indexOf(p)) : p.text)).join('');
  const fixed = trAcronymText(job, trNoRepeats(flat, src), src), pieces = [];
  let buf = '';
  for (const ch of fixed) {
    const k = ch.charCodeAt(0) - 0xE000;
    if (k >= 0 && k < marks.length) { if (buf) pieces.push({ look: null, text: buf }); buf = ''; pieces.push(marks[k]); } else buf += ch;
  }
  if (buf) pieces.push({ look: null, text: buf });
  const order = pieces.filter(p => p.atom);
  q.out = order.length === marks.length && order.every((p, k) => p === marks[k]) ? pieces : merged.map(p => (p.atom ? p : { ...p, text: trCanonApply(job, p.text) }));
}
// Citations and references to numbered things, sent as plain text (trParaParts), get their links back: each is found
// in the translation, in order (spaces inside it may differ), and set as it was: each number in its own look, with its
// link, the brackets and commas as written. One the translation dropped or rewrote stays as the model wrote it, unlinked,
// and the summary says so.
function trRelink(job, q) {
  const refs = q.parts.filter(p => p.ref);
  if (!refs.length) return;
  let out = q.out, piece = 0;   // each one is looked for after the one before
  for (const r of refs) {
    const body = [...r.refText.replace(/\s+/g, '')].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    const re = new RegExp(`(?<![\\p{N}])${body}(?![\\p{N}])`, 'u');
    let hit = null;
    for (let k = piece; k < out.length && !hit; k++) {
      const p = out[k]; if (p.atom) continue;
      const m = re.exec(p.text);
      if (m) hit = { k, s: m.index, e: m.index + m[0].length };
    }
    if (!hit) { job.notes.unlinked = (job.notes.unlinked || 0) + 1; continue; }
    const p = out[hit.k], atom = { items: [], box: null, w: 0, word: r.ref.map(w => ({ ...w })), link: null, text: r.refText };
    const parts = [{ ...p, text: p.text.slice(0, hit.s) }, { atom }, { ...p, text: p.text.slice(hit.e) }].filter(x => x.atom || x.text);
    out = [...out.slice(0, hit.k), ...parts, ...out.slice(hit.k + 1)];
    piece = out.indexOf(atom) + 1;
  }
  q.out = out;
}
// A link set tight against its neighbours (a citation's number in "[12]") stays tight: the translation tends to put
// spaces around the tag.
function trTightLinks(q, pieces) {
  const tight = new Map();
  q.parts.forEach((p, k) => {
    if (p.k !== 'text' || !/\|L\d+$/.test(p.look)) return;
    const prev = q.parts[k - 1], next = q.parts[k + 1];
    tight.set(p.look, { before: prev?.k === 'text' && /\S$/.test(prev.text) && /^\S/.test(p.text), after: next?.k === 'text' && /^\S/.test(next.text) && /\S$/.test(p.text) });
  });
  const out = pieces.map(p => ({ ...p }));
  out.forEach((p, k) => {
    const t = !p.atom && tight.get(p.look); if (!t) return;
    if (t.before) p.text = p.text.trimStart();   // only the sides the original had tight
    if (t.after) p.text = p.text.trimEnd();
    if (t.before && out[k - 1] && !out[k - 1].atom) out[k - 1].text = out[k - 1].text.replace(/\s+$/, '');
    if (t.after && out[k + 1] && !out[k + 1].atom) out[k + 1].text = out[k + 1].text.replace(/^\s+/, '');
  });
  return out.filter(p => p.atom || p.text);
}
// trTidy for pieces with atoms: atoms stay where they are and part the text around them.
function trTidyFlow(q, pieces) {
  const out = [], run = [];
  const flush = () => { if (run.length) out.push(...trTidy({ parts: q.parts.filter(p => p.k === 'text').map(p => [p.look, p.text]), look: q.look }, run.map(p => [p.look ?? q.look, p.text])).map(([k, t]) => ({ look: k, text: t }))); run.length = 0; };
  for (const p of pieces) { if (p.atom) { flush(); out.push(p); } else run.push(p); }
  flush();
  return out;
}

// ---- flowing pages: setting a paragraph into lines

// Lays a translated paragraph out at its own size, width, indents, alignment and line pitch, the way the hidden window
// will draw it, and reads back what lands on each line: the words (with their fonts and links), the atoms' places, and
// where the first baseline sits in a line. Each line is then printed on its own, so pages can break between any two.
function trSetLines(job, q, W) {
  const el = h('div', { class: 'trm-b' }), px = 0.75, main = q.fonts.get(q.look);
  Object.assign(el.style, { width: W * TRC.slack + 'pt', fontSize: q.size + 'pt', lineHeight: q.pitch + 'pt', direction: q.dir, textAlign: q.cssAlign === 'fill' ? 'justify' : q.cssAlign });
  if (q.hang) Object.assign(el.style, { paddingLeft: q.hangW + 'pt', textIndent: -q.hangW + 'pt' }); else el.style.textIndent = q.indent + 'pt';
  trApplyFont(el, main);
  const marker = h('span', { class: 'trm-mark' }), nodes = [];
  el.append(marker);
  let label = null;
  if (q.label) { label = h('span', { class: 'trm-box', text: q.label.text }); label.style.width = q.label.w + 'pt'; trApplyFont(label, q.fonts.get(q.label.look) || main); el.append(label); }
  // (no line breaks between a word and a citation or formula set against it, nor before the stop after one: a word
  // joiner on each side, which the words read back leave out)
  const out = q.out.map(p => ({ ...p }));
  out.forEach((p, k) => {
    if (!p.atom) return;
    const prev = out[k - 1], next = out[k + 1];
    if (prev && !prev.atom && /\S$/.test(prev.text)) prev.text += '\u2060';
    // (a citation mark set apart from its word by a space keeps to it too: the space does not break)
    else if (prev && !prev.atom && /\s$/.test(prev.text) && /^[\s[(]*\d/.test(p.atom.text || '')) prev.text = prev.text.replace(/\s+$/, '\u00a0');
    if (next && !next.atom && /^[.,;:!?)\]]/.test(next.text)) next.text = '\u2060' + next.text;
  });
  // A word set against an atom (a citation, a formula), the atom, and the stop after it go into one unbreakable group:
  // the last word of the text before is moved into it, and the stop after (both marked with a word joiner above).
  let glue = null;
  const group = afterAtom => {
    const last = nodes.at(-1), t = last?.text;
    const g = h('span'); g.style.whiteSpace = 'nowrap';
    if (t && t.parentNode && /[\u00a0\u2060]$/.test(t.data)) {
      // the last word before the atom (and the no-break space or joiner after it) goes into the group; when there is
      // no word there, only that space, the atom before it (a name, a formula) goes in with it
      const i = t.data.search(/[^ \t\n\u00a0\u2060]*[\u00a0\u2060]+$/), holder = t.parentNode === el ? null : t.parentNode;
      if (i > 0) { const tail = t.splitText(i); if (holder) { const sp = holder.cloneNode(false); sp.append(tail); g.append(sp); } else g.append(tail); nodes.push({ text: tail, ft: last.ft, link: last.link }); }
      else {
        const node = holder || t, pre = node.previousSibling;
        g.append(node);
        if (!/[^\s\u00a0\u2060]/.test(t.data) && pre && pre.nodeType === 1 && pre !== marker && !pre.classList.contains('trm-box-label')) g.prepend(pre);
      }
    } else if (afterAtom && el.lastElementChild && el.lastChild === el.lastElementChild && el.lastElementChild !== marker) g.append(el.lastElementChild);   // (set right after another atom: with it)
    el.append(g);
    return g;
  };
  const textNode = (txt, ft, link, into) => {
    if (ft === main && link === null) { const t = document.createTextNode(txt); into.append(t); nodes.push({ text: t, ft, link }); }
    else { const sp = h('span', { text: txt }); trApplyFont(sp, ft); into.append(sp); nodes.push({ text: sp.firstChild, ft, link }); }
  };
  for (const [pi, p] of out.entries()) {
    const afterAtom = !!out[pi - 1]?.atom && !p.atom?.exact;
    if (p.atom?.word) {
      // (a list of names may break across lines: only a citation or a code is glued to its word)
      const g = p.atom.exact ? el : group(afterAtom);
      const keep = h('span'); if (!p.atom.exact) keep.style.whiteSpace = 'nowrap';   // a citation is not broken across lines; a list of names may be
      for (const [k, w] of p.atom.word.entries()) {
        const ft = q.fonts.get(w.look) || main, sp = h('span', { text: w.text }); trApplyFont(sp, ft); keep.append(sp);
        nodes.push({ text: sp.firstChild, ft, link: w.link ?? null, glued: k > 0 });
      }
      g.append(keep); glue = p.atom.exact ? null : g;
      continue;
    }
    if (p.atom) { const g = group(afterAtom), a = h('span', { class: 'trm-box' }); a.style.width = p.atom.w + 'pt'; g.append(a); nodes.push({ atom: p.atom, el: a }); glue = g; continue; }
    const id = /\|L(\d+)$/.exec(p.look ?? q.look), ft = q.fonts.get(p.look ?? q.look) || main, link = id ? +id[1] : null;
    let txt = p.text;
    const lead = glue && /^\u2060\S*/.exec(txt);
    if (lead) { textNode(lead[0], ft, link, glue); txt = txt.slice(lead[0].length); }
    glue = null;
    if (txt) textNode(txt, ft, link, el);
  }
  job.host.append(el);
  const box = el.getBoundingClientRect(), base = (marker.getBoundingClientRect().bottom - box.top) * px;
  const frags = [];
  if (label) frags.push({ label: true, rect: label.getBoundingClientRect() });
  let endsSpace = false;
  for (const n of nodes) {
    if (n.atom) { frags.push({ atom: n.atom, rect: n.el.getBoundingClientRect(), space: endsSpace }); endsSpace = false; continue; }
    const t = n.text; if (!t) continue;
    const s = t.data;
    for (const m of s.matchAll(/\S+/g)) {
      const space = m.index > 0 ? /\s/.test(s[m.index - 1]) : n.glued ? false : endsSpace;
      const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length);
      const rects = [...r.getClientRects()].filter(x => x.width > 0);
      if (rects.length <= 1) { if (m[0] !== '\u2060') frags.push({ text: m[0].replace(/\u2060/g, ''), ft: n.ft, link: n.link, rect: rects[0] || r.getBoundingClientRect(), space }); continue; }
      // a word too long for a line, broken inside it: its pieces, line by line
      let from = 0, top = null;
      for (let c = 0; c <= m[0].length; c++) {
        let tt = null;
        if (c < m[0].length) { const rc = document.createRange(); rc.setStart(t, m.index + c); rc.setEnd(t, m.index + c + 1); tt = Math.round(rc.getBoundingClientRect().top); }
        if (c === m[0].length || (top !== null && Math.abs(tt - top) > 2)) {
          const rr = document.createRange(); rr.setStart(t, m.index + from); rr.setEnd(t, m.index + c);
          frags.push({ text: m[0].slice(from, c).replace(/\u2060/g, ''), ft: n.ft, link: n.link, rect: rr.getBoundingClientRect(), space: from ? false : space });
          from = c;
        }
        top = tt;
      }
    }
    endsSpace = /\s$/.test(s);
  }
  el.remove();
  // lines: fragments whose middles are within half a line of one another
  const pitchPx = q.pitch / px, lines = [];
  for (const f of frags) {
    const mid = f.atom || f.label ? f.rect.bottom - 0.3 * q.size / px : (f.rect.top + f.rect.bottom) / 2;
    let ln = lines.at(-1);
    if (!ln || mid - ln.mid > 0.5 * pitchPx) lines.push(ln = { mid, frags: [] });
    ln.frags.push(f);
  }
  return {
    base,
    lines: lines.map((ln, k) => {
      const offset = q.cssAlign === 'center' || q.cssAlign === 'right' ? 0 : q.hang ? (k ? q.hangW : 0) : (k ? 0 : q.indent);
      const spans = [], atoms = [], links = [];
      for (const f of ln.frags) {
        const x0 = (f.rect.left - box.left) * px, x1 = (f.rect.right - box.left) * px;
        if (f.label && q.label.atom) { spans.push({ text: '', w: q.label.w, atom: q.label.atom }); atoms.push({ atom: q.label.atom, x: x0 }); continue; }
        if (f.label) { spans.push({ text: q.label.text, w: q.label.w, ft: q.fonts.get(q.label.look) || main }); continue; }
        if (f.atom) { if (f.space && spans.length) spans.push({ text: ' ', ft: spans.at(-1).ft }); spans.push({ text: '', w: f.atom.w, atom: f.atom }); atoms.push({ atom: f.atom, x: x0 }); if (f.atom.link != null) links.push({ link: f.atom.link, x0, x1 }); continue; }
        const last = spans.at(-1), text = (f.space && spans.length ? ' ' : '') + f.text;
        if (last && !last.w && last.ft === f.ft && last.link === f.link) last.text += text; else spans.push({ text, ft: f.ft, link: f.link });
        if (f.link != null) { const l = links.find(o => o.link === f.link && Math.abs(o.x1 - x0) < 8); if (l) l.x1 = Math.max(l.x1, x1); else links.push({ link: f.link, x0, x1 }); }
      }
      const last = k === lines.length - 1, start = q.dir === 'rtl' ? 'right' : 'left';
      const align = q.cssAlign === 'fill' ? (last ? start : 'fill') : q.cssAlign;
      const end = Math.max(0, ...ln.frags.map(f => (f.rect.right - box.left) * px));   // where its words end
      return { offset, w: W - offset, align, spans, atoms, links, end };
    }),
  };
}

// ---- flowing pages: pages of the copy

// A new page of the copy, the size of the page its first text comes from, with that page's running heads and footers.
function trNewPage(job, P) {
  const fl = job.flow, page = { home: P, crop: P.crop, blocks: [], draws: [], links: [], foot: [], spots: [] };
  fl.pages.push(page); fl.page = page; fl.colIdx = 0;
  if (!P.decorated) { P.decorated = true; for (const b of P.decor || []) page.draws.push({ P, box: b, dx: 0, dy: 0 }); }
  fl.bottom = job.frame.bottom; fl.colTop = job.frame.top;
  return page;
}
// The next place for text: the next column, or a new page; floats waiting go at its top.
function trNextRegion(job, P) {
  const fl = job.flow;
  if (job.frame.cols.length > 1 && fl.colIdx === 0) { fl.colIdx = 1; fl.y = fl.colTop; fl.fresh = true; }
  else { trNewPage(job, P); fl.y = job.frame.top; fl.fresh = true; }
  trFlushFloats(job);
}
// A float that starts at element k (a captioned figure, table or algorithm: the band and the caption above or below
// it): the index of its last element, or -1.
function trFloatEnd(els, k) {
  const e = els[k], n = els[k + 1], floats = b => b?.type === 'band' && ['figure', 'table', 'ruled'].includes(b.kind);
  if (e.type === 'para' && e.caption && e.keepNext && floats(n)) return n.keepNext && els[k + 2]?.caption ? k + 2 : k + 1;
  if (floats(e) && e.keepNext && n?.type === 'para' && n.caption) return k + 1;
  return -1;
}
function trFloatHeight(job, els) {
  // (a figure and its caption from one page: as tall as they were there, and what the caption's translation added)
  if (els.every(e => e.srcTop != null && e.srcBottom != null) && new Set(els.map(e => e.P || els[0].P)).size === 1 && els[0].srcTop >= els.at(-1).srcBottom) {
    const grew = els.reduce((h, e) => h + (e.type === 'band' ? e.grow || 0 : Math.max(0, ((e.set?.lines.length || e.lines?.length || 1) - (e.lines?.length || 1)) * e.pitch)), 0);
    return els[0].srcTop - els.at(-1).srcBottom + grew;
  }
  return els.reduce((h, e) => h + (e.type === 'band' ? e.box[3] - e.box[1] + (e.grow || 0) : (e.set?.lines.length || 1) * e.pitch + 0.3 * e.size), 0) + job.body * els.length;
}
// The floats waiting, placed from here on in their order while they fit (the first one always does, at a region's
// top), then a line's space before the text.
function trFlushFloats(job) {
  const fl = job.flow;
  if (fl.flushing || !fl.floats?.length) return;
  fl.flushing = true;
  try {
    let placed = false;
    while (fl.floats.length) {
      const g = fl.floats[0];
      if (!fl.fresh && trTopFor(job, g.P, g.els[0]) - fl.bottom < trFloatHeight(job, g.els)) break;
      fl.floats.shift();
      g.els.forEach((e, j) => trPlace(job, g.P, e, g.els[j + 1]));
      placed = true;
    }
    if (placed) { fl.y -= job.pitch; fl.prev = null; }
  } finally { fl.flushing = false; }
}
// The first baseline of a new page or column: where the document's pages set their first line of body text (a line
// of another size, a heading, below the region's top as usual).
function trFirstBase(job, el, top) {
  return job.firstBase != null && Math.abs(el.size - job.body) < 0.3 && top >= job.frame.top - 0.5 ? job.firstBase : top - 0.8 * el.size;
}
function trRegion(job, el) {
  const F = job.frame, fl = job.flow;
  return el.col === -1 || F.cols.length === 1 ? { x0: F.cols[0].x0, x1: F.cols.at(-1).x1 } : F.cols[fl.colIdx];
}
// Where an element goes after the one before: the gap they had, or, from another page or column, the usual space.
function trTopFor(job, P, el) {
  const fl = job.flow, prev = fl.prev;
  // (a page's first element, at a new page's top, stands where it stood: a usual top a little lower would push what
  // fills the original page to the brim onto the next)
  if (fl.fresh) return el.srcTop != null && P.els?.find(e => !e.footnote && !e.merged) === el ? Math.max(fl.y, Math.min(el.srcTop, P.crop.y1)) : fl.y;
  if (prev && prev.P === P && prev.el.col === el.col && prev.el.srcBottom > el.srcTop - 0.5 && !el.footnote) return fl.y - Math.max(0, prev.el.srcBottom - el.srcTop);
  // (two elements the original had apart, on two pages or around a figure: the space the document usually leaves)
  const kind = e => (e.type === 'band' ? 'b' : e.heading ? 'h' : e.caption ? 'c' : 'p');
  // (in one column only: two columns' elements meet across the gutter, where no gap is learned)
  const learned = prev && !el.footnote && job.frame.cols.length === 1 ? job.gaps?.get(kind(prev.el) + kind(el)) : null;
  if (learned != null) return fl.y - learned;
  return fl.y - (el.type === 'para' ? Math.max(0, el.pitch - 1.1 * el.size) + (el.heading ? el.size : 0) : 0.6 * job.body);
}
// Places one element: a paragraph line by line (a page may break between lines), a band whole.
function trPlace(job, P, el, next) {
  const fl = job.flow, F = job.frame;
  if (el.col === -1 && F.cols.length > 1 && fl.colIdx === 1) { trNextRegion(job, P); }
  let top = trTopFor(job, P, el);
  // below text across both columns (a title), the second column starts where the first one's text does
  if (el.col >= 0 && fl.prev?.el.col === -1 && fl.colIdx === 0 && F.cols.length > 1) fl.colTop = top;
  const room = () => top - fl.bottom;
  const height = e => (e.type === 'band' ? e.box[3] - e.box[1] + (e.grow || 0) : (Math.min(2, e.set?.lines.length || 1) - 1) * e.pitch + 1.1 * e.size);
  if (el.keepNext && next && !fl.fresh && !el.fitChecked && room() < height(el) + (el.keepH != null ? el.keepH : height(next) + job.body)) { trNextRegion(job, P); top = fl.y; }
  const R = () => trRegion(job, el), srcLeft = el.col >= 0 && P.cols[el.col] ? P.cols[el.col].x0 : P.cols[0].x0;
  if (el.type === 'band') {
    const hgt = height(el);
    if (room() < hgt && !fl.fresh) { trNextRegion(job, P); top = fl.y; }
    // (at a region's top, a band whose top is a line of text, a table of contents' first row, sets that line where a
    // page's first line goes: the region's top is a line's height above a baseline, and the band's box reaches a
    // little higher than that)
    const L = fl.fresh && Math.abs(top - job.frame.top) < 0.5 && el.lines?.length ? el.lines.reduce((a, l) => (l.y > a.y ? l : a)) : null;
    if (L && el.box[3] - (L.y + 0.8 * L.size) >= 0 && el.box[3] - (L.y + 0.8 * L.size) < 0.3 * L.size) top = trFirstBase(job, L, top) + (el.box[3] - L.y);
    const x = R().x0 + (el.box[0] - srcLeft), dx = x - el.box[0], dy = top - el.box[3];
    trPlaceBand(job, P, el, dx, dy);
    job.map.push({ P, srcY: el.box[3], srcY0: el.box[1], page: fl.page, y: top });
    fl.y = top - hgt;
  } else {
    const set = el.set;
    let base = fl.fresh ? trFirstBase(job, el, top) : top - 0.8 * el.size;
    const n = set.lines.length;
    // Where the paragraph breaks if it does not fit: never leaving its first line alone at the page's foot (an orphan)
    // nor its last alone at the next page's top (a widow); when both cannot be had, the whole paragraph goes over.
    let breakAt = -1;
    if (!fl.fresh && n >= 2) {
      let fits = 0; while (fits < n && base - fits * el.pitch - 0.3 * el.size >= fl.bottom) fits++;
      if (fits < n) breakAt = fits < 2 ? 0 : n - fits === 1 ? (fits - 1 >= 2 ? fits - 1 : 0) : fits;
    }
    if (breakAt === 0) { trNextRegion(job, P); base = trFirstBase(job, el, fl.y); }
    set.lines.forEach((line, k) => {
      if (k) base -= el.pitch;
      if (k && (k === breakAt || base - 0.3 * el.size < fl.bottom)) { trNextRegion(job, P); base = trFirstBase(job, el, fl.y); }
      if (!k && base - 0.3 * el.size < fl.bottom && !fl.fresh) { trNextRegion(job, P); base = trFirstBase(job, el, fl.y); }
      fl.fresh = false;
      const left = R().x0 + (el.x0 - srcLeft);
      trPlaceLine(job, P, el, line, left, base, set.base);
      job.map.push({ P: el.lines[Math.min(k, el.lines.length - 1)].P || P, srcY: el.lines[Math.min(k, el.lines.length - 1)].y + 0.8 * el.size, srcY0: el.lines[Math.min(k, el.lines.length - 1)].y - 0.3 * el.size, page: fl.page, y: base + 0.8 * el.size });
    });
    fl.y = base - 0.3 * el.size;
  }
  fl.fresh = false; fl.prev = { P, el };
  if (el.col === -1 && F.cols.length > 1) fl.colTop = fl.y;
}
function trPlaceLine(job, P, q, line, left, base, baseOff) {
  const page = job.flow.page, x = left + line.offset;
  page.blocks.push({ x, base, baseOff, w: line.w, size: q.size, line: q.pitch, align: line.align, dir: q.dir, main: q.fonts.get(q.look), spans: line.spans });
  for (const a of line.atoms) if (a.atom.box) page.draws.push({ P: a.atom.P || P, box: a.atom.box, dx: left + a.x - a.atom.box[0] - 0.2, dy: base - a.atom.base });
  for (const l of line.links) page.links.push({ P, link: l.link, rect: [left + l.x0, base - 0.28 * q.size, left + l.x1, base + 0.88 * q.size] });
}
// A band: its drawing moved whole; a table's rows each moved down by what the rows above them grew, its translated cells
// set in their columns.
function trPlaceBand(job, P, b, dx, dy) {
  const page = job.flow.page;
  // (a band's links move with it)
  if (!b.rows) { page.draws.push({ P, box: b.box, dx, dy }); for (const l of b.links || []) page.links.push({ P, link: l.link, rect: [l.rect[0] + dx, l.rect[1] + dy, l.rect[2] + dx, l.rect[3] + dy] }); return; }
  let shift = 0;
  const shiftAt = y => b.rows.filter(r => r.y0 > y).reduce((s, r) => s + r.grow, 0);   // what the rows above a height grew
  for (const g of b.rules) page.draws.push({ P, box: [g.x0 - 0.8, g.y0 - 0.9, g.x1 + 0.8, g.y1 + 0.9], dx, dy: dy - shiftAt(g.y1) });
  for (const row of b.rows) {
    // the row's drawing, less its cells (set again below) and its rules (moved above)
    let x = b.box[0];
    for (const c of [...row.cells].sort((m, n) => m.span[0] - n.span[0])) { if (c.span[0] > x) page.draws.push({ P, box: [x, row.y0, c.span[0], row.y1], dx, dy: dy - shift }); x = Math.max(x, c.span[1]); }
    if (x < b.box[2]) page.draws.push({ P, box: [x, row.y0, b.box[2], row.y1], dx, dy: dy - shift });
    // (a contents entry's page number goes on the entry's last line: placed after the entry, from where it ended)
    const order = [...row.cells].sort((m, n) => (m.pinTo ? 1 : 0) - (n.pinTo ? 1 : 0));
    for (const c of order) {
      if (c.mergedCell) continue;
      const at = c.pinTo?.lastBase ?? c.base + dy - shift;
      c.set.lines.forEach((line, k) => trPlaceLine(job, P, c, line, c.x0 + dx, at - k * c.pitch, c.set.base));
      c.lastBase = c.base + dy - shift - (c.set.lines.length - 1) * c.pitch;
    }
    shift += row.grow;
  }
}

// Footnotes stay on the page where the text before them lands: they are set at its foot, and the text above them stops
// short of them.
function trPlaceFootnotes(job, P, notes) {
  const fl = job.flow, F = job.frame, page = fl.page;
  const hgt = notes.reduce((s, q) => s + q.set.lines.length * q.pitch, 0) + (P.footRule ? job.body : 0);
  let base = F.bottom + hgt - 0.8 * notes[0].size;
  if (P.footRule) page.draws.push({ P, box: [P.footRule.x0 - 0.5, P.footRule.y0 - 0.5, P.footRule.x1 + 0.5, P.footRule.y1 + 0.5], dx: F.cols[0].x0 - P.cols[0].x0, dy: base + notes[0].size * 1.2 - P.footRule.y1 });
  for (const q of notes) for (const line of q.set.lines) { trPlaceLine(job, P, q, line, F.cols[0].x0 + (q.x0 - P.cols[0].x0), base, q.set.base); base -= q.pitch; }
  fl.bottom = Math.max(fl.bottom, F.bottom + hgt + 0.5 * job.body);
}

// ---- flowing pages, one source page at a time


// Which words each link covers: a word's look then carries the link, so it follows the word wherever it goes. Links
// over a band move with it; links over nothing that moves stay where they were.
function trPageLinks(job, P) {
  P.links = [];
  for (const a of P.annots) if (a.sub === 'Link' && a.rect) { const l = { id: job.links.size, dict: a.dict, rect: a.rect }; job.links.set(l.id, l); P.links.push(l); }
  // pdf.js gives a stretch of text in one font as one piece; a link over part of it (a citation's number) splits it there.
  // Where each character is comes from the glyphs the piece's runs draw (pdf.js's spaces are the gaps between them).
  for (const line of [...P.lines, ...(P.heads || []), ...(P.foots || [])]) {
    line.items = line.items.flatMap(it => {
      const chars = [...it.str], n = chars.length, over = P.links.filter(k => it.x < k.rect[2] && it.x + it.w > k.rect[0] && it.y + 0.3 * it.size > k.rect[1] - 1 && it.y + 0.3 * it.size < k.rect[3] + 1);
      if (!over.length || n < 2 || (over.length === 1 && it.x >= over[0].rect[0] - 1 && it.x + it.w <= over[0].rect[2] + 1)) return [it];
      const boxes = trCharBoxes(it, chars);
      const which = c => { const m = (boxes[c][0] + boxes[c][1]) / 2; return over.find(k => m >= k.rect[0] && m <= k.rect[2])?.id ?? -1; };
      const out = [];
      chars.forEach((ch, c) => { const k = /\s/.test(ch) && out.length ? out.at(-1).k : which(c), last = out.at(-1); if (last && last.k === k) { last.str += ch; last.w = boxes[c][1] - last.x; } else out.push({ ...it, str: ch, x: boxes[c][0], w: boxes[c][1] - boxes[c][0], k }); });
      return out.map(({ k, ...o }) => o);
    });
  }
  const its = P.lines.flatMap(l => l.items).concat(...(P.heads || []).map(l => l.items), ...(P.foots || []).map(l => l.items));
  for (const it of its) {
    const cx = it.x + it.w / 2, cy = it.y + 0.3 * it.size;
    const l = P.links.find(k => cx >= k.rect[0] - 1 && cx <= k.rect[2] + 1 && cy >= k.rect[1] - 1 && cy <= k.rect[3] + 1);
    if (l) { it.link = l.id; l.used = true; }
  }
}
// Where each glyph of a run falls along its baseline, on the page (as trEmitRun walks a run). null when the run cannot
// be measured.
function trGlyphXs(run) {
  const f = run.font;
  if (!f?.width || !run.tm || !(run.tfs > 0)) return null;
  const [a, , , , e] = run.tm, two = f.two, out = [];
  const parts = run.op === 'TJ' ? (Array.isArray(run.args[0]) ? run.args[0] : []) : [run.args.at(-1)];
  let x = 0;
  for (const part of parts) {
    if (typeof part === 'number') { x -= part / 1000; continue; }
    const s = part?.str; if (!s) continue;
    for (let i = 0; i < s.length; i += two ? 2 : 1) {
      const code = two ? (s[i] << 8) | (s[i + 1] ?? 0) : s[i];
      const w = f.width(code) / 1000 + (run.Tc + (!two && code === 32 ? run.Tw : 0)) / run.tfs;
      out.push({ x0: a * x + e, x1: a * (x + w) + e, space: !two && code === 32 });
      x += w;
    }
  }
  return out;
}
// Each character of a text piece, its left and right on the page: a glyph each (taken in turn; a ligature's two
// letters share out the glyphs around them), a space from the glyph before to the glyph after. Without glyphs, the
// piece's width shared out evenly.
function trCharBoxes(it, chars) {
  const glyphs = (it.runs || []).flatMap(r => trGlyphXs(r) || []).filter(g => !g.space && (g.x0 + g.x1) / 2 > it.x - 0.5 && (g.x0 + g.x1) / 2 < it.x + it.w + 0.5).sort((p, q) => p.x0 - q.x0);
  const solid = chars.map((ch, c) => (/\s/.test(ch) ? -1 : c)).filter(c => c >= 0);
  if (!glyphs.length || !solid.length) { const cw = it.w / chars.length; return chars.map((_, c) => [it.x + cw * c, it.x + cw * (c + 1)]); }
  const boxes = new Array(chars.length);
  // Fewer glyphs than letters: ligatures (TeX draws each "ff", "fi", "fl", "ffi", "ffl" as one glyph). When counting them
  // makes up the difference, each ligature's letters share its glyph; otherwise letters are spread over the glyphs.
  const groups = [];
  for (let k = 0; k < solid.length;) {
    const run = solid.slice(k, k + 3).every((c, j) => c === solid[k] + j) ? chars.slice(solid[k], solid[k] + 3).join('') : chars[solid[k]];
    const n = /^ff[il]/.test(run) ? 3 : /^f[fil]/.test(run) ? 2 : 1;
    groups.push(solid.slice(k, k + n)); k += n;
  }
  if (glyphs.length !== solid.length && groups.length === glyphs.length) groups.forEach((cs, k) => { for (const c of cs) boxes[c] = [glyphs[k].x0, glyphs[k].x1]; });
  else solid.forEach((c, k) => { const g = glyphs[glyphs.length === solid.length ? k : Math.min(glyphs.length - 1, Math.floor(k * glyphs.length / solid.length))]; boxes[c] = [g.x0, g.x1]; });
  chars.forEach((ch, c) => {
    if (boxes[c]) return;
    const before = boxes.slice(0, c).reverse().find(Boolean), after = boxes.slice(c + 1).find(Boolean);
    boxes[c] = [before ? before[1] : it.x, after ? after[0] : before ? before[1] + 0.3 * it.size : it.x + it.w];
  });
  return boxes;
}
// A table's cells: each chunk of each row line, set as a small paragraph in its column. Rows grow when a translated
// cell needs more lines than the original.
// A ruled box (an algorithm, pseudocode) with words in it, not only formulas and code.
const trHasProse = b => b.lines.some(l => l.items.filter(it => it.cls === 'text' && /\p{L}{2}/u.test(it.str)).map(it => it.str).join(' ').split(/\s+/).filter(w => /\p{L}{2}/u.test(w)).length >= 2);
// A table of contents' dot leaders, drawn again from the end of the translated entry before them to the page number:
// as many dots as fit, in the leaders' own font and size.
function trTocLeader(job, q, els) {
  const row = els.flatMap(b => b.rows || []).find(r => r.cells.includes(q));
  const entry = row && [...row.cells].filter(c => c !== q && c.span[0] < q.lines[0].x0 && /\p{L}/u.test(c.lines[0].text)).sort((a, b) => b.x0 - a.x0)[0];
  const lead = q.pinTo || entry;   // (the entry's last line: where the dots start)
  const from = lead?.set ? lead.x0 + (lead.set.lines.at(-1)?.end ?? 0) + 0.3 * q.size : q.lines[0].x0, to = q.lines[0].x1;
  const ft = q.fonts.get(q.look), probe = h('span', { text: '.'.repeat(20) });
  trApplyFont(probe, ft); probe.style.fontSize = q.size + 'pt'; probe.style.whiteSpace = 'pre';
  job.host.append(probe);
  const dot = probe.getBoundingClientRect().width * 0.75 / 20;
  probe.remove();
  const n = dot > 0 ? Math.max(0, Math.floor((to - from) / dot) - 1) : 0;
  q.x0 = to - n * dot - 0.5; q.x1 = to; q.align = 'right';
  q.out = n ? [{ look: null, text: '.'.repeat(n) }] : [{ look: null, text: ' ' }];
}
// An algorithm's lines are cells of a table of one column: each keeps its indent and, when its translation is longer
// than the box, wraps under itself with a hanging indent; the box grows by the lines added.
function trTableCells(P, b, algo = false) {
  const lines = [...b.lines].sort((x, y) => y.y - x.y);
  const chunks = algo ? lines.map(l => { const its = l.items.filter(it => it.str.trim()); return [{ items: l.items, x0: Math.min(...its.map(it => it.x)), x1: Math.max(...its.map(it => it.x + it.w)), line: l, text: l.text }]; }) : lines.map(l => trChunks(l, P.gfx, !!b.toc));
  // columns: the chunks of all rows, overlapping ones merged (numbers set to the right start in different places)
  const cols = [];
  for (const c of chunks.flat().sort((x, y) => x.x0 - y.x0)) { const last = cols.at(-1); if (last && c.x0 < last.x1 - 0.5) last.x1 = Math.max(last.x1, c.x1); else cols.push({ x0: c.x0, x1: c.x1 }); }
  // A wrapped entry in a table of contents: its first line has no page number, and its words go on in the next line,
  // which has; the two are one cell, in the first line's row (merged below, once the rows are made).
  const pageOnly = t => /^([0-9]{1,4}|[ivxlcdm]{1,7})$/i.test(t.trim());
  b.rows = lines.map((l, r) => {
    // a row runs from halfway to the row above to halfway to the row below, stopping short of a rule between them (a
    // stroked rule's box has no height: its line's width is allowed for)
    const rules = P.gfx.filter(g => g.y1 - g.y0 <= 1.6 && g.x1 - g.x0 > 20 && g.x0 >= b.box[0] - 2 && g.x1 <= b.box[2] + 2 && g.y0 >= b.box[1] - 2 && g.y1 <= b.box[3] + 2);
    b.rules = rules;
    const ruleBetween = (hi, lo) => rules.filter(g => g.y0 < hi && g.y1 > lo);
    let up = r ? (lines[r - 1].y + l.y) / 2 : b.box[3], down = r < lines.length - 1 ? (l.y + lines[r + 1].y) / 2 : b.box[1];
    for (const g of ruleBetween(r ? lines[r - 1].y : b.box[3] + 1, l.y)) up = Math.min(up, g.y0 - 1);
    for (const g of ruleBetween(l.y, r < lines.length - 1 ? lines[r + 1].y : b.box[1] - 1)) down = Math.max(down, g.y1 + 1);
    const cells = chunks[r].map((c, ci) => {
      // (a cell may grow to the right up to the next column; in a table of contents, whose levels start at different
      // places, up to the next thing on its own line: an entry runs to its page number, a number to its entry)
      const k = cols.findIndex(o => c.x0 >= o.x0 - 0.5 && c.x0 <= o.x1), col = cols[k], after = chunks[r][ci + 1];
      const end = b.toc ? (after ? after.x0 - 0.5 * l.size : b.box[2] - 1) : k + 1 < cols.length ? cols[k + 1].x0 - 0.5 * l.size : b.box[2] - 1;
      // a column whose chunks end together (numbers) is set to the right; one whose middles line up, centred
      const same = chunks.flat().filter(o => o.x0 >= col.x0 - 0.5 && o.x0 <= col.x1);
      const right = same.length > 1 && same.every(o => Math.abs(o.x1 - col.x1) < 1.2) && same.some(o => Math.abs(o.x0 - col.x0) > 1.2);
      const centre = !right && same.length > 1 && same.every(o => Math.abs((o.x0 + o.x1) / 2 - (col.x0 + col.x1) / 2) < 1.2) && same.some(o => Math.abs(o.x0 - col.x0) > 1.2);
      const line = { y: l.y, size: l.size, items: c.items, x0: c.x0, x1: c.x1, text: c.text, P: l.P };
      if (algo) return { type: 'para', cell: true, algo: true, lines: [line], x0: c.x0, x1: b.box[2] - 1, size: l.size, pitch: lines[r + 1] ? Math.min(1.25 * l.size, l.y - lines[r + 1].y) : 1.2 * l.size, indent: 0, hang: true, hangW: 1.5 * l.size, label: null, align: 'left', base: l.y, col: b.col, span: [c.x0 - 1, b.box[2] - 0.5] };
      // (a number set to the right has room to its left: in a stand-in font it may come out a little wider)
      const x0 = right ? Math.min(col.x0, col.x1 - 1.5 * (col.x1 - col.x0) - l.size) : centre ? col.x0 : c.x0, x1 = right ? col.x1 : centre ? col.x1 : b.toc ? Math.max(c.x1, end) : Math.max(col.x1, end);
      // (in a table of contents, a run of dots between an entry and its page number is drawn again to fit: trTocLeader)
      const leader = !!b.toc && /^[.…·\s]{3,}$/.test(c.text);
      // (a cell of one word, such as a page number, never wraps: a stand-in font may set it a hair wider)
      const one = !/\s/.test(c.text.trim());
      return { type: 'para', cell: true, leader, lines: [line], x0, x1: leader ? c.x1 : x1 + (one && !right ? l.size : 0), size: l.size, pitch: 1.2 * l.size, indent: 0, hang: false, label: null, align: right ? 'right' : centre ? 'center' : 'left', base: l.y, col: b.col, span: [Math.min(x0, c.x0) - 1, Math.max(x1, c.x1) + 0.5] };
    });
    return { y0: down, y1: up, cells, grow: 0 };
  });
  if (b.toc) for (let r = 0; r + 1 < b.rows.length; r++) {
    const row = b.rows[r], next = b.rows[r + 1];
    if (row.cells.some(c => pageOnly(c.lines[0].text))) continue;
    const words = c => /\p{L}{2}/u.test(c.lines[0].text) && !c.leader;
    const a = row.cells.filter(words).sort((x, y) => y.x1 - x.x1)[0], nb = next.cells.filter(words).sort((x, y) => x.x0 - y.x0)[0];
    if (!a || !nb) continue;
    // (its lines go on at the pitch they had, the rows' own)
    if (a.lines.length === 1) a.pitch = Math.max(a.pitch, a.lines[0].y - nb.lines[0].y);
    a.lines.push(nb.lines[0]); a.x0 = Math.min(a.x0, nb.x0); a.spanRows = (a.spanRows || 1) + 1;
    // (the continuation stays in its row as a cell that is neither translated nor drawn: its place is not the page's to show)
    nb.mergedCell = true;
    a.headRow = row;
  }
  // An entry's page number (and its dot leaders) sit on the last line of the entry's text, wherever the translation
  // ends: on the entry's own row, or on the row it wrapped onto.
  if (b.toc) b.rows.forEach((row, r) => {
    const tail = row.cells.filter(c => !c.mergedCell && (pageOnly(c.lines[0].text) || c.leader));
    if (!tail.length) return;
    const own = row.cells.filter(c => !c.mergedCell && !tail.includes(c) && /\p{L}{2}/u.test(c.lines[0].text)).sort((x, y) => y.x1 - x.x1)[0];
    const merged = row.cells.find(c => c.mergedCell) && b.rows.slice(0, r).flatMap(o => o.cells).find(c => c.spanRows && c.lines.includes(row.cells.find(m => m.mergedCell).lines[0]));
    const entry = merged || own;
    if (entry) for (const c of tail) c.pinTo = entry;
  });
}
// A flowing page's elements, read once: its paragraphs and bands, its links, its tables' cells. The first column's
// last paragraph and the second's first are joined when one runs on into the other.
function trPrepFlowPage(job, P) {
  if (P.els) return;
  for (const l of P.lines) l.P = P;
  trPageLinks(job, P);
  const els = trElements(P);
  P.els = els;
  for (const b of els.filter(e => e.type === 'band')) {
    b.links = P.links.filter(l => !l.used && l.rect[0] >= b.box[0] - 2 && l.rect[2] <= b.box[2] + 2 && l.rect[1] >= b.box[1] - 2 && l.rect[3] <= b.box[3] + 2).map(l => { l.used = true; return { link: l.id, rect: l.rect }; });
    if (b.kind === 'table') trTableCells(P, b);
    else if (b.kind === 'ruled' && trHasProse(b)) trTableCells(P, b, true);   // an algorithm: its words are translated
  }
  // A references section (after a heading "Bibliografia", "References" and the like, up to the next heading as big) is
  // kept exactly as it is drawn: entries are names, titles and numbers, which the model would only damage. Its heading
  // is translated. And a paragraph already in the new language elsewhere is kept as drawn too.
  for (const q of els) {
    if (q.type !== 'para' || q.footnote) continue;
    const text = q.lines.map(l => l.text).join(' ').trim();
    if (q.heading) { if (TR_REFS.test(text.replace(/^[\d.\s]+/, ''))) job.inRefs = { size: q.size }; else if (job.inRefs && q.size >= job.inRefs.size - 0.3) job.inRefs = null; continue; }
    if (job.inRefs) q.refEntry = true;
  }
  for (const q of els) if (q.type === 'para' && !q.footnote && (q.refEntry || trSameLanguage(job, q.lines.map(l => l.text).join(' ')))) {
    q.type = 'band'; q.kind = 'kept'; q.kept = true;
    q.box = [Math.min(...q.lines.map(l => l.x0)) - 0.5, q.lines.at(-1).y - 0.32 * q.size, Math.max(...q.lines.map(l => l.x1)) + 0.5, q.lines[0].y + 0.95 * q.size];
    q.srcTop = q.box[3]; q.srcBottom = q.box[1];
    // (its links go with it, as a band's do)
    q.links = (P.links || []).filter(l => l.rect[0] >= q.box[0] - 2 && l.rect[2] <= q.box[2] + 2 && l.rect[1] >= q.box[1] - 2 && l.rect[3] <= q.box[3] + 2).map(l => { l.used = true; return { link: l.id, rect: l.rect }; });
  }
  for (const q of els) if (q.type === 'para' && !q.footnote && !q.heading && q.lines.length > 1) {
    job.paras.all++;
    if (q.indent > 0.3 * q.size && !q.label && !q.hang) job.paras.indented++;
    if (q.align === 'justify') job.paras.justified++;
  }
  // In a justified document, a paragraph of one long line is justified too: if its translation takes two lines, the
  // first fills the line as the original's lines do. It is set to the column's edge.
  if (job.paras.justified > 0.6 * job.paras.all) for (const q of els) {
    const col = q.col >= 0 && P.cols[q.col] ? P.cols[q.col] : null;
    if (col && q.type === 'para' && q.lines.length === 1 && q.align === 'left' && !q.heading && !q.footnote && q.lines[0].x1 > col.x0 + 0.6 * (col.x1 - col.x0)) { q.align = 'justify'; q.x1 = col.x1; }
  }
  if (P.cols.length > 1) {
    const flow = els.filter(e => e.type === 'para' && !e.footnote);
    const a = flow.filter(e => e.col === 0).at(-1), b = trFirstText(els.filter(e => e.col === 1));
    if (trContinues(job, P, a, P, b)) trJoinParas(P, a, b);
  }
}
// Whether paragraph b (first in its column or page) carries on paragraph a (last in the one before): b starts at its
// margin, unlabelled, at a's size, and a's last line is full and does not end a sentence (or the document indents its
// paragraphs, so an unindented one is not new), or a ends on a word split by a hyphen.
function trContinues(job, Pa, a, Pb, b) {
  if (!a || !b || a === b || b.merged || [a, b].some(q => q.type !== 'para' || q.heading || q.caption || q.footnote || q.cell || q.furniture) || b.label || b.hang) return false;
  if (Math.abs(a.size - b.size) > 0.15 || ['center', 'right'].includes(b.align)) return false;
  const colB = b.col >= 0 && Pb.cols[b.col] ? Pb.cols[b.col] : Pb.cols[0], colA = a.col >= 0 && Pa.cols[a.col] ? Pa.cols[a.col] : Pa.cols.at(-1);
  // (it starts at the margin, or at the text column of the list item it carries on)
  const textAt = a.hang ? a.x0 + a.hangW : a.label ? a.lines[0].x0 + a.label.w : a.x0;
  if (Math.abs(b.lines[0].x0 - colB.x0) > 1.5 && Math.abs(b.lines[0].x0 - textAt) > 1.5) return false;
  const last = a.lines.at(-1), end = last.text.trimEnd(), next = b.lines[0].text.trimStart();
  const lower = /^\p{Ll}/u.test(next);
  if (/\p{L}-$/u.test(end) && lower) return true;
  if (last.x1 < Math.max(a.x1, colA.x1) - Math.max(1.5, 0.25 * a.size)) return false;
  const indents = job.paras.indented >= 2 && job.paras.indented >= 0.3 * job.paras.all;
  return lower || indents || !/[.!?:;…]["'”’»)\]]*$/u.test(end);
}
function trJoinParas(Pb, a, b) {
  const head = a.mergedInto || a;
  // (its alignment is the whole paragraph's: a first part of full lines only, read alone, can look centred or
  // ragged; a justified part makes it justified, and the part with a short line tells otherwise)
  const parts = [head.align, b.align];
  if (parts.includes('justify') || (head.align === 'center' && b.align !== 'center')) head.align = parts.includes('justify') ? 'justify' : b.align;
  head.lines = head.lines.concat(b.lines);
  b.merged = true; b.mergedInto = head;
  for (const e of Pb.els || []) if (e.mergedInto === b) e.mergedInto = head;
}
// A column's or page's first running text: past the figures and tables set at its top (floats) and their captions.
function trFirstText(els) {
  for (const e of els) {
    if (e.footnote) continue;
    if (e.type === 'band' || e.caption) continue;
    return e.type === 'para' ? e : null;
  }
  return null;
}
// A page number in roman numerals ("iv", "XII"): its value, or null; and a value written so, in the same case.
function trRoman(t) {
  if (!/^(?=[ivxlcdm]+$|[IVXLCDM]+$)/.test(t) || t.length > 9) return null;
  const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }, s = t.toLowerCase();
  let n = 0; for (let k = 0; k < s.length; k++) n += v[s[k]] < (v[s[k + 1]] || 0) ? -v[s[k]] : v[s[k]];
  return n > 0 && trToRoman(n, 'lower') === s ? n : null;
}
function trToRoman(n, kase) {
  let out = '', x = Math.max(1, Math.min(3999, n | 0));
  for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (x >= v) { out += r; x -= v; }
  return kase === 'upper' ? out.toUpperCase() : out;
}
const TR_REFS = /^(bibliograf(i|ia|ie|ía|y)|references?|referencat|referenzen|références|referencias|riferimenti|literatur(e|a)?|works cited|sources)\s*:?$/i;
// Whether a text is in the language the copy is made in (and not in the document's own): long enough to tell.
function trSameLanguage(job, text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 60 || (t.match(/\p{L}/gu) || []).length < 40) return false;
  const lang = trDetect(t.slice(0, 4000));
  return lang === job.to && lang !== job.from;
}
// The space the document leaves between one kind of element and the next (a body paragraph after another, after a
// heading, after a caption, after a figure, before a heading), from the pages where both are on one page and column:
// the most usual of each, for where the copy brings two together that the original had apart (trTopFor).
function trLearnGaps(job, pages) {
  const kind = e => (e.type === 'band' ? 'b' : e.heading ? 'h' : e.caption ? 'c' : 'p'), seen = new Map();
  for (const P of pages) {
    trPrepFlowPage(job, P);
    const els = P.els.filter(e => !e.footnote && !e.merged);
    els.forEach((e, k) => {
      const n = els[k + 1]; if (!n || n.col !== e.col) return;
      const g = e.srcBottom - n.srcTop; if (!(g >= 0 && g < 6 * job.body)) return;
      const key = kind(e) + kind(n); if (!seen.has(key)) seen.set(key, []); seen.get(key).push(g);
    });
  }
  job.gaps = new Map([...seen].filter(([, v]) => v.length >= 2).map(([k, v]) => [k, trUsual(v)]));
}
// A title as a key: its words, folded, without the section number before them or the dots and page number after.
function trTitleKey(text) {
  return trFold(String(text || '')).replace(/^\s*\d+(?:\.\d+)*\.?\s+/u, '').replace(/[\s.…·]+\d*\s*$/u, '').replace(/\s+/gu, ' ').trim();
}
// Contents entries and the headings they point to, translated once. A word processor makes its table of contents from
// the headings, so an entry says what its heading says; the model, given the two apart (an entry without its number,
// a heading with it), words them differently ("Load Balancement", "Load Balancing"). Each title that is both an entry
// and a heading is translated as the heading (with its number) and alone, and one is kept for both: the one with fewer
// words the model made up (words neither the other titles' translations nor the document itself use), else the one
// with more pairs of words that they use ("Machine Learning", not "Learning Machine"), else the one that drops no word
// of the other ("Energy Efficiency", not "Efficiency"), else the one whose own words the other titles use more, else
// the one the model gave most often, else the heading's. A title whose names (acronyms, the
// document's names) a translation loses is left to the paragraph's own translation.
async function trTitles(job, pages) {
  job.titles = new Map();
  const at = new Map();   // key -> { toc, head, text, num, names }
  const note = (q, kind, text, key = trTitleKey(text)) => {
    if (!key || !/\p{L}{2}/u.test(key) || key.length > 300) return;
    q.titleKey = key;
    const x = at.get(key) || { toc: 0, head: 0, text: text.replace(/^\s*\d+(?:\.\d+)*\.?\s+/u, '').replace(/[\s.…·]+\d*\s*$/u, '').replace(/\s+/gu, ' ').trim(), num: null, names: q.lines[0]?.P?.names };
    x[kind]++;
    if (kind === 'head') x.num ??= /^\s*(\d+(?:\.\d+)*\.?)\s+/u.exec(text)?.[1] || null;
    at.set(key, x);
  };
  const heads = new Map(), tocs = [], numOf = t => /^\s*(\d+(?:\.\d+)*)\.?(?:\s|$)/u.exec(t)?.[1] || null;
  for (const P of pages) for (const e of P.els || []) {
    if (e.type === 'para' && e.heading && !e.footnote) { const text = e.lines.map(l => l.text).join(' '); note(e, 'head', text); if (numOf(text) && e.titleKey) heads.set(numOf(text), e.titleKey); }
    if (e.rows && e.toc) for (const r of e.rows) for (const c of r.cells) if (!c.mergedCell && !c.leader && /\p{L}{2}/u.test(c.lines[0].text)) {
      // (its section number: at its start, or in the cell before it on its row)
      const text = c.lines.map(l => l.text).join(' '), before = r.cells.filter(o => o !== c && o.x0 < c.x0 && /^\s*\d+(?:\.\d+)*\.?\s*$/u.test(o.lines[0].text)).sort((a, b) => b.x0 - a.x0)[0];
      tocs.push({ c, text, num: numOf(text) || (before ? numOf(before.lines[0].text) : null) });
    }
  }
  // An entry is its heading's: the same words; or, where the original's entry and heading differ a little (a word spelt
  // two ways, "Harduerit" and "Hardware-it"), the heading with its number whose words are mostly the entry's
  const stems = t => (t.match(/\p{L}{3,}/gu) || []).filter(w => !TR_FUNCTION_WORDS.has(w)).map(w => w.slice(0, 5));
  for (const { c, text, num } of tocs) {
    let key = trTitleKey(text);
    if (!at.get(key)?.head && num && heads.has(num)) {
      const h = heads.get(num), a = stems(key), b = stems(h), shared = a.filter(w => b.includes(w)).length;
      // (the entry's own words are translated too, a candidate for both: the heading may be the one spelt wrong)
      if (shared >= 0.6 * Math.max(a.length, b.length)) { key = h; (at.get(h).alts ??= new Set()).add(text.replace(/^\s*\d+(?:\.\d+)*\.?\s+/u, '').replace(/[\s.…·]+\d*\s*$/u, '').replace(/\s+/gu, ' ').trim()); }
    }
    note(c, 'toc', text, key);
  }
  const both = [...at].filter(([, x]) => x.toc && x.head).slice(0, 600);
  if (!both.length) return;
  // (a third time as a sentence, with a stop, only to vote on the words: the model words a title a little differently
  // each way, and a word it made up is seldom made up twice; as a sentence it may gain an article, so it is not kept)
  const asked = [...new Set(both.flatMap(([, x]) => [x.text, x.num ? `${x.num} ${x.text}` : null, `${x.text}.`, ...(x.alts || [])]).filter(Boolean))];
  let got;
  try { got = await trTranslate(job.from, job.to, asked); } catch { return; }
  const out = new Map(asked.map((t, k) => [t, trAcronymText(job, trAbbrApply(job, String(got[k] || '').trim()), t)]));
  const plans = both.map(([key, x]) => {
    const alone = out.get(x.text), numbered = x.num ? out.get(`${x.num} ${x.text}`) : null, stopped = out.get(`${x.text}.`)?.replace(/\.$/u, '');
    const strip = t => (t && t.startsWith(x.num) ? t.slice(x.num.length).trim() : null);
    // (the names in the title, which a translation must keep as written)
    const names = x.text.split(/\s+/).map(w => w.replace(/^[(\[“"'‘]+|[)\]”"'’,.;:!?]+$/gu, '')).filter(w => /^\p{Lu}[\p{Lu}\p{N}]+s?$/u.test(w) || x.names?.has(w));
    const keep = t => t && /\p{L}/u.test(t) && names.every(n => trCount(t, trAbbrEntry(job.abbr, n)?.to || n) > 0);
    const all = [strip(numbered), alone, ...[...(x.alts || [])].map(t => out.get(t))].filter(keep), heard = [...all, stopped].filter(keep);
    return { key, cands: [...new Set(all)], heard, votes: t => heard.filter(u => u === t).length };
  });
  // a word (and a pair of words) is one where the document itself uses it (English words in its text, "Load
  // Balancing"), or where another title's translations do (not this title's own: the model may copy a word spelt
  // wrong into each of them, "Softaware")
  const toks = t => trFold(t).match(/\p{L}{2,}/gu) || [], mine = t => [...new Set(toks(t).filter(w => w.length >= 3))];
  const pairs = t => { const w = toks(t); return [...new Set(w.slice(1).map((x, k) => w[k] + ' ' + x))]; };
  const seen = new Map(), docPairs = new Set();
  for (const p of plans) { p.has = new Set(p.heard.flatMap(t => [...mine(t), ...pairs(t)])); for (const w of p.has) seen.set(w, (seen.get(w) || 0) + 1); }
  const elsewhere = (w, p) => (seen.get(w) || 0) - (p.has.has(w) ? 1 : 0) >= 1;
  for (const P of pages) for (const l of P.lines || []) for (const x of pairs(l.text)) docPairs.add(x);
  const docWords = pages[0]?.words || new Set();
  const madeUp = (t, p) => mine(t).filter(w => !elsewhere(w, p) && !docWords.has(w) && !TR_FUNCTION_WORDS.has(w)).length;
  // (how often the other titles use the words one candidate has and the other has not: "scalability" more than
  // "escalability", which the model also makes up elsewhere)
  const commoner = (a, b, p) => mine(a).filter(w => !mine(b).includes(w)).reduce((n, w) => n + (seen.get(w) || 0) - (p.has.has(w) ? 1 : 0), 0);
  const known = (t, p) => pairs(t).filter(x => elsewhere(x, p) || docPairs.has(x)).length;
  for (const p of plans) {
    if (!p.cands.length) continue;
    // (the candidates in order, the heading's first: each better one replaces the one kept so far)
    let pick = p.cands[0];
    for (const b of p.cands.slice(1)) {
      const a = pick, ma = madeUp(a, p), mb = madeUp(b, p), ka = known(a, p), kb = known(b, p), wa = mine(a), wb = mine(b);
      if (ma !== mb) { if (mb < ma) pick = b; }
      else if (ka !== kb) { if (kb > ka) pick = b; }
      else if (wb.length > wa.length && wa.every(w => wb.includes(w))) pick = b;
      else if (commoner(a, b, p) !== commoner(b, a, p)) { if (commoner(b, a, p) > commoner(a, b, p)) pick = b; }
      else if (p.votes(b) > p.votes(a)) pick = b;
    }
    job.titles.set(p.key, pick);
  }
}
// A contents entry or heading whose title has its one translation (trTitles): its words set to it, its section number
// kept before it. Only where its words are of one look, with no formula, citation or link of its own in them.
function trTitleOut(job, q) {
  const t = q.titleKey && job.titles?.get(q.titleKey);
  if (!t || !q.parts?.length || q.parts.some(p => p.ref || (p.k === 'atom' && (!p.atom.soft || p.atom.word?.length !== 1)))) return false;
  const looks = new Set(q.parts.map(p => (p.k === 'atom' ? p.atom.word[0].look : p.look)));
  if (looks.size !== 1) return false;
  const look = [...looks][0], num = /^\s*(\d+(?:\.\d+)*\.?)\s+/u.exec(q.parts.map(p => (p.k === 'atom' ? p.atom.word[0].text : p.text)).join(''))?.[1];
  q.out = [{ look: look === q.look ? null : look, text: (num ? num + ' ' : '') + t }];
  return true;
}
// The last paragraph of one flowing page and the first of the next, joined when one runs on into the other.
function trJoinPages(job, Pa, Pb) {
  const last = Pa.els.filter(e => e.type === 'para' && !e.footnote).at(-1), first = trFirstText(Pb.els);
  const head = last?.mergedInto || last;
  if (head && first && trContinues(job, Pa, head, Pb, first)) trJoinParas(Pb, head, first);
}
// A flowing page's words: its paragraphs, table cells, heads and feet, translated, and their words read for the
// spelling check (trSpellCollect). The copy does this for every page first, so that the check settles its fixes
// against the whole translation (trSpellSettle), then sets and places each page (trFlowPage).
async function trFlowWords(job, P) {
  trPrepFlowPage(job, P);
  const els = P.els.filter(e => !e.merged);
  const paras = els.filter(e => e.type === 'para'), cells = els.filter(e => e.rows).flatMap(b => b.rows.flatMap(r => r.cells)).filter(c => !c.mergedCell);
  const furn = [...(P.heads || []), ...(P.foots || [])].map(l => ({ type: 'para', furniture: true, lines: [l], x0: l.x0, x1: l.x1, size: l.size, pitch: 1.2 * l.size, indent: 0, hang: false, label: null,
    align: Math.abs((l.x0 + l.x1) / 2 - (P.crop.x0 + P.crop.x1) / 2) < 3 ? 'center' : l.x0 > (P.crop.x0 + P.crop.x1) / 2 ? 'right' : 'left', number: l.number, src: l }));
  const all = [...paras, ...cells, ...furn];
  for (const q of all) trParaParts(q);
  for (const q of cells) if (q.algo) await trKeywords(job, q);
  for (const q of paras) for (const a of q.atoms) if (a.authors) await trAuthorsAnd(job, a);
  const same = job.autoFrom && trDetect(paras.map(q => q.text).join('\n')) === job.to;
  if (same) job.notes.same.push(P.i);
  // (a line of a formula whose only letters are names like "min" and "max" is not sent to be translated: the model
  // would move its pieces about)
  const MATH_NAMES = /^(min|max|log|ln|lg|exp|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|lim|sup|inf|arg|argmin|argmax|det|dim|gcd|lcm|mod|deg|ker|hom|Pr|var|cov|tr|diag|sgn|sign)$/i;
  // (nor is a number alone, arabic or roman: a page number "iv" is no word to translate)
  // (a contents entry and its heading take the one translation of their title: trTitles)
  const titled = all.filter(q => trTitleOut(job, q));
  const words = all.filter(q => !q.kept && !titled.includes(q) && !/^[\s(\[]*(\d+|[ivxlcdm]+|[IVXLCDM]+)[.)\]]?\s*$/.test(q.text) && (q.text.match(/\p{L}{2,}/gu) || []).some(w => !MATH_NAMES.test(w)));
  if (job.stop) return;
  await trTranslateFlow(job, words);
  // what is not translated keeps its words, with the spaces its formulas had around them
  for (const q of all) if (!q.out) q.out = trSpaceAtoms(q.parts.map(p => (p.k === 'atom' ? { atom: p.atom } : { look: p.look === q.look ? null : p.look, text: p.text })));
  for (const q of all) trRelink(job, q);
  // the words read against the dictionary (fixed once every page is translated, before any line is set)
  await trSpellCollect(job, [...words, ...titled].filter(q => q.out), P.i + 1);
  P.work = { els, paras, cells, furn, all, words, titled };
}
// A flowing page set and placed: fonts, lines, and each element after the one before (trFlowWords came first).
async function trFlowPage(job, P) {
  const ctx = job.lib.context, { els, paras, cells, furn, all, words, titled } = P.work;
  // in pseudocode, the words after a keyword go on in lower case where the original's did ("si moins de", not "si Moins")
  for (const q of cells) if (q.algo && q.out) q.out.forEach((p, k) => {
    const n = q.out[k + 1], src = p.atom?.word && q.parts[q.parts.findIndex(x => x.atom === p.atom) + 1];
    if (n && !n.atom && src?.k === 'text' && /^\s*\p{Ll}/u.test(src.text) && /^\s*\p{Lu}\p{Ll}/u.test(n.text)) n.text = n.text.replace(/\p{Lu}/u, c => c.toLocaleLowerCase(job.to));
  });
  // fonts, direction, alignment, width, and the lines each paragraph makes
  const rtl = TR_RTL.has(job.to);
  for (const q of all) {
    await trFlowFonts(job, ctx, q);
    if (q.leader) trTocLeader(job, q, els);
    const translated = words.includes(q) || titled.includes(q);
    q.dir = translated ? (rtl ? 'rtl' : 'ltr') : 'ltr';
    const flip = q.dir === 'rtl';
    q.cssAlign = q.align === 'justify' ? 'fill' : q.align === 'left' ? (flip && !q.cell && !q.furniture ? 'right' : 'left') : q.align;
    const col = q.col >= 0 && P.cols[q.col] ? P.cols[q.col] : { x0: P.cols[0].x0, x1: P.cols.at(-1).x1 };
    let W = q.x1 - q.x0;
    if (q.furniture) { W = P.crop.x1 - P.crop.x0 - 2 * Math.max(36, q.x0 - P.crop.x0 < 0 ? 36 : Math.min(q.x0 - P.crop.x0, P.crop.x1 - q.x1)); q.x0 = q.align === 'center' ? (P.crop.x0 + P.crop.x1) / 2 - W / 2 : q.align === 'right' ? q.x1 - W : q.x0; }
    else if (q.cell) W = q.x1 - q.x0;
    else if (q.align === 'center') { const c = (q.lines[0].x0 + q.lines[0].x1) / 2; W = 2 * Math.max(Math.min(c - col.x0, col.x1 - c), (q.x1 - q.x0) / 2); q.x0 = c - W / 2; }
    else if (q.align === 'right') { W = q.x1 - col.x0; q.x0 = col.x0; }
    else if (q.lines.length === 1 || q.align === 'left') W = Math.max(W, col.x1 - q.x0);
    q.width = W;
    q.set = trSetLines(job, q, W);
    for (const line of q.set.lines) if (line.atoms.length || line.links.length) trLineGeometry(job, q, line);
    // (a contents entry that wrapped onto lines of its own grows its row only by the lines it needs beyond those)
    // (and one whose translation takes fewer lines closes up: the rows below move up)
    if (q.cell) { const row = els.flatMap(b => b.rows || []).find(r => r.cells.includes(q)); if (row) row.grow = q.spanRows ? Math.min(row.grow || 0, 0) + (q.set.lines.length - q.spanRows) * q.pitch : Math.max(row.grow, (q.set.lines.length - 1) * q.pitch); }
  }
  for (const b of els.filter(e => e.rows)) b.grow = b.rows.reduce((s, r) => s + r.grow, 0);
  P.furn = furn;
  // place: after what came before, or on a fresh page where the source page starts below a page that ended early
  const fl = job.flow;
  const flowEls = els.filter(e => !e.footnote), notes = paras.filter(q => q.footnote);
  if (!fl.page) { trNewPage(job, P); fl.y = flowEls[0]?.srcTop ?? job.frame.top; fl.fresh = true; trFlushFloats(job); }
  else if (fl.lastP && fl.lastP.endsEarly) { trNewPage(job, P); fl.y = Math.min(job.frame.top, flowEls[0]?.srcTop ?? job.frame.top); fl.fresh = true; trFlushFloats(job); }
  if (notes.length) trPlaceFootnotes(job, P, notes);

  for (let k = 0; k < flowEls.length; k++) {
    const end = trFloatEnd(flowEls, k);
    if (end < 0) {
      // (a heading goes with the figure under it, caption and all: it is not left at a page's foot)
      const ge = flowEls[k].heading && flowEls[k + 1] ? trFloatEnd(flowEls, k + 1) : -1;
      if (ge >= 0) flowEls[k].keepH = trFloatHeight(job, flowEls.slice(k + 1, ge + 1));
      trPlace(job, P, flowEls[k], flowEls[k + 1]); continue;
    }
    // A figure, table or algorithm with its caption that does not fit where it would go waits for the top of the next
    // column or page, and the text after it fills this one, as LaTeX places floats; one waiting keeps the next behind it.
    const group = flowEls.slice(k, end + 1);
    // (a word processor's figure sits in the text: one that does not fit goes to the next page, in its place in the
    // reading order, with the heading above it, and leaves a gap)
    if (!job.latex && job.frame.cols.length === 1) {   // (two columns keep floats as they were: their figures sit at a column's top)
      if (!fl.fresh && trTopFor(job, P, group[0]) - fl.bottom < trFloatHeight(job, group)) trNextRegion(job, P);
      // (the group is known to fit as it was measured: its parts do not ask again, each with a line's spare room)
      group.forEach((e, j) => { e.fitChecked = true; trPlace(job, P, e, group[j + 1] ?? flowEls[end + 1]); });
      k = end; continue;
    }
    if (fl.floats?.length || (!fl.fresh && trTopFor(job, P, group[0]) - fl.bottom < trFloatHeight(job, group))) {
      (fl.floats ??= []).push({ P, els: group }); fl.prev = null;
    } else {
      if (!fl.fresh && fl.prev?.P !== P) { fl.y -= job.pitch; fl.prev = null; }   // set apart from text that came from elsewhere
      group.forEach((e, j) => trPlace(job, P, e, group[j + 1] ?? flowEls[end + 1]));
    }
    k = end;
  }
  const low = Math.min(...flowEls.map(e => e.srcBottom));
  P.endsEarly = flowEls.length > 0 && low - job.frame.bottom > 0.2 * (job.frame.top - job.frame.bottom);
  fl.lastP = P;
}
// Where a line's atoms and links fall once it is printed alone and justified to its width: it is measured that way.
function trLineGeometry(job, q, line) {
  const el = h('div', { class: 'trm-b' }), px = 0.75;
  Object.assign(el.style, { width: line.w + 'pt', fontSize: q.size + 'pt', lineHeight: q.pitch + 'pt', direction: q.dir, whiteSpace: 'nowrap',
    textAlign: line.align === 'fill' ? 'justify' : line.align, textAlignLast: line.align === 'fill' ? 'justify' : 'auto' });
  const main = q.fonts.get(q.look);
  trApplyFont(el, main);
  const marks = [];
  for (const sp of line.spans) {
    const s = h('span', { text: sp.text });
    if (sp.w != null) Object.assign(s.style, { display: 'inline-block', width: sp.w + 'pt', textIndent: '0', textAlign: 'left', textAlignLast: 'auto', whiteSpace: 'nowrap' });
    if (sp.ft && sp.ft !== main) trApplyFont(s, sp.ft);
    el.append(s); marks.push([sp, s]);
  }
  job.host.append(el);
  const left = el.getBoundingClientRect().left, x = s => (s.getBoundingClientRect().left - left) * px, xr = s => (s.getBoundingClientRect().right - left) * px;
  line.atoms = []; line.links = [];
  for (const [sp, s] of marks) {
    if (sp.atom) { line.atoms.push({ atom: sp.atom, x: line.offset + x(s) }); if (sp.atom.link != null) line.links.push({ link: sp.atom.link, x0: line.offset + x(s), x1: line.offset + xr(s) }); }
    else if (sp.link != null) line.links.push({ link: sp.link, x0: line.offset + x(s), x1: line.offset + xr(s) });
  }
  el.remove();
}

// ---- the copy's pages, put together

// A run's glyphs whose middles lie in a box, drawn again as they were: each stretch of neighbouring glyphs as one
// text-showing operation in the run's own font, with its matrix, spacing, kerning and colour. Each kept glyph of the
// original (a formula, code, a figure's labels) is painted once in the copy, so its text is found once when the copy
// is searched or copied. null when the run cannot be drawn this way (it then stays in the page's drawing).
const trEmittable = r => !!(r.font?.ok && r.tm && r.fontRef && r.tfs > 0);
function trEmitRun(run, box, fontName) {
  const f = run.font, [a, b, c, d, e, g] = run.tm, two = f.two, tfs = run.tfs;
  const parts = run.op === 'TJ' ? (Array.isArray(run.args[0]) ? run.args[0] : []) : [run.args.at(-1)];
  const clusters = [], done = (run.emitted ??= new Set());   // a glyph drawn for one piece is not drawn for another
  let x = 0, cur = null, n = -1;   // x: along the run, in its own text space (the type size folded into its matrix)
  for (const part of parts) {
    if (typeof part === 'number') { if (cur) cur.items.push(part); x -= part / 1000; continue; }
    const s = part?.str; if (!s) continue;
    for (let i = 0; i < s.length; i += two ? 2 : 1) {
      const code = two ? (s[i] << 8) | (s[i + 1] ?? 0) : s[i];
      const w = f.width(code) / 1000 + (run.Tc + (!two && code === 32 ? run.Tw : 0)) / tfs, m = x + w / 2;
      const px = a * m + e, py = b * m + g;
      n++;
      if (!done.has(n) && px >= box[0] && px <= box[2] && py >= box[1] - 0.5 * Math.abs(d) && py <= box[3]) {
        done.add(n);
        if (!cur) { cur = { x, items: [] }; clusters.push(cur); }
        const last = cur.items.at(-1);
        if (Array.isArray(last)) last.push(s[i], ...(two ? [s[i + 1] ?? 0] : [])); else cur.items.push([s[i], ...(two ? [s[i + 1] ?? 0] : [])]);
      } else cur = null;
      x += w;
    }
  }
  if (!clusters.length) return '';
  const num = v => +(+v).toFixed(5), hex = arr => '<' + arr.map(v => v.toString(16).padStart(2, '0')).join('') + '>';
  const col = run.fill.map(v => num(clamp(v, 0, 1))).join(' ');
  let out = `q ${col} rg ${col} RG BT /${fontName} 1 Tf ${num(run.Tc / tfs)} Tc ${two ? 0 : num(run.Tw / tfs)} Tw 100 Tz 0 Ts ${run.Tr} Tr\n`;
  for (const cl of clusters) {
    while (typeof cl.items.at(-1) === 'number') cl.items.pop();
    out += `${[a, b, c, d, e + a * cl.x, g + b * cl.x].map(num).join(' ')} Tm [${cl.items.map(it => (typeof it === 'number' ? num(it) : hex(it))).join(' ')}] TJ\n`;
  }
  return out + 'ET Q\n';
}
// Each source page that flowed becomes a drawing with no text at all: the copy's pages draw pieces of it (rules,
// pictures, a fraction's bar), each clipped to its box and moved, and draw the glyphs those pieces held again
// (trEmitRun). Text that cannot be drawn again that way stays in the drawing.
function trCleanFlowPage(job, P) {
  const take = P.runs.filter(trEmittable);
  // the words that were set again go too, however they are drawn
  for (const q of [...P.els.filter(e => e.type === 'para'), ...P.els.filter(e => e.rows).flatMap(b => b.rows.flatMap(r => r.cells)), ...P.furn])
    for (const l of q.lines) for (const it of l.items) if (it.str.trim() && !(q.mergedInto || q).atoms?.some(a => a.items.includes(it))) take.push(...it.runs);
  const own = new Set(P.runs), mine = [...new Set(take)].filter(r => own.has(r));   // (a continued paragraph holds another page's lines)
  if (mine.length) {
    const ctx = job.lib.context;
    rewriteStreams(ctx, P.pg, P.bytes, P.runs, mine);
    let depth = 0; for (const o of parseContent(P.bytes)) { if (o.op === 'q') depth++; else if (o.op === 'Q' && depth) depth--; }
    if (depth) P.pg.node.addContentStream(ctx.register(ctx.flateStream(' Q'.repeat(depth))));
  }
}
// The copy's pages for one stretch of flowing pages: new pages, with the moved pieces drawn and the links set; their
// words are printed later, with every other page's (trSaveCopy's batches).
async function trBuildFlowPages(job, pages) {
  const ctx = job.lib.context, made = [];
  const kept = new Map();   // source page -> its runs that are drawn again, with their extent, for finding them by box
  for (const P of new Set(pages.flatMap(pg => pg.draws.map(d => d.P)))) {
    if (P.src) continue;
    kept.set(P, P.runs.filter(trEmittable).map(r => ({ r, box: [Math.min(r.x0, r.x1) - r.size, Math.min(r.y0, r.y1) - r.size, Math.max(r.x0, r.x1) + r.size, Math.max(r.y0, r.y1) + r.size] })));
    trCleanFlowPage(job, P); P.src = await job.lib.embedPage(P.pg);
  }
  for (const page of pages) {
    const H = page.home, np = job.lib.addPage([H.crop.x1 - H.crop.x0, H.crop.y1 - H.crop.y0]);
    const mb = H.pg.getMediaBox();
    np.setMediaBox(mb.x, mb.y, mb.width, mb.height); np.setCropBox(H.crop.x0, H.crop.y0, H.crop.x1 - H.crop.x0, H.crop.y1 - H.crop.y0);
    if (H.pg.getRotation().angle) np.setRotation(H.pg.getRotation());
    const forms = new Map(), fonts = new Map();
    const fontName = ref => { let n = fonts.get(ref); if (!n) { const r = ref instanceof PDFRef ? ref : ctx.register(ref); fonts.set(ref, n = np.node.newFontDictionary('TrF', r).toString().slice(1)); } return n; };
    let cs = '';
    for (const d of page.draws) {
      let nm = forms.get(d.P); if (!nm) forms.set(d.P, nm = np.node.newXObject('Src', d.P.src.ref).toString().slice(1));
      const [x0, y0, x1, y1] = d.box, num = v => +(+v).toFixed(4);
      cs += `q 1 0 0 1 ${num(d.dx)} ${num(d.dy)} cm q ${num(x0)} ${num(y0)} ${num(x1 - x0)} ${num(y1 - y0)} re W n /${nm} Do Q\n`;
      for (const k of kept.get(d.P) || []) if (k.box[0] < x1 && k.box[2] > x0 && k.box[1] < y1 && k.box[3] > y0) cs += trEmitRun(k.r, d.box, fontName(k.r.fontRef)) || '';
      cs += 'Q\n';
    }
    if (cs) np.node.addContentStream(ctx.register(ctx.flateStream(cs)));
    for (const l of page.links) {
      const src = job.links.get(l.link); if (!src) continue;
      const a = src.dict.clone(ctx);
      a.set(PDFName.of('Rect'), ctx.obj(l.rect.map(v => r2(v))));
      a.set(PDFName.of('P'), np.ref); a.delete(PDFName.of('StructParent'));
      np.node.addAnnot(ctx.register(a));
    }
    page.pg = np;
    made.push(page);
  }
  return made;
}
// The words of a page of the copy, as typeset's request wants them (src/app.js keeps face objects until a batch is sent).
function trPageSpec(page, number) {
  const style = ft => ({ face: ft.face || null, family: ft.family, generic: ft.generic, weight: ft.weight, italic: ft.italic, color: ft.color });
  const blocks = page.blocks.map(b => ({
    x: b.x - page.crop.x0, y: page.crop.y1 - (b.base + b.baseOff), w: Math.max(1, b.w), size: b.size, line: b.line, align: b.align, dir: b.dir, rot: 0, indent: 0, nowrap: true,
    style: style(b.main), spans: b.spans.filter(sp => sp.text || sp.w != null).map(sp => ({ text: sp.text, ...(sp.w != null ? { w: sp.w } : {}), ...(sp.ft && sp.ft !== b.main ? { style: style(sp.ft) } : {}) })),
  })).filter(b => b.spans.length);
  // running heads and footers, the page number counted again
  for (const q of page.home.furn || []) {
    const line = q.set.lines[0]; if (!line) continue;
    const spans = line.spans.map(sp => ({ text: q.number != null && number != null ? (q.src?.roman ? sp.text.replace(/[ivxlcdm]+|[IVXLCDM]+/, trToRoman(number, q.src.roman)) : sp.text.replace(/\d+(?!.*\d)/, String(number))) : sp.text, ...(sp.w != null ? { w: sp.w } : {}), ...(sp.ft && sp.ft !== q.fonts.get(q.look) ? { style: style(sp.ft) } : {}) })).filter(sp => sp.text || sp.w);
    if (spans.length) blocks.push({ x: q.x0 - page.crop.x0, y: page.crop.y1 - (q.lines[0].y + q.set.base), w: Math.max(1, q.width), size: q.size, line: q.pitch, align: line.align, dir: q.dir, rot: 0, indent: 0, nowrap: true, style: style(q.fonts.get(q.look)), spans });
  }
  const faces = new Set(blocks.flatMap(b => [b.style.face, ...b.spans.map(sp => sp.style?.face)]).filter(Boolean));
  const size = { blocks: blocks.length, spans: blocks.reduce((n, b) => n + b.spans.length, 0), chars: blocks.reduce((n, b) => n + b.spans.reduce((m, sp) => m + sp.text.length, 0), 0), faces };
  return { w: page.crop.x1 - page.crop.x0, h: page.crop.y1 - page.crop.y0, blocks, size };
}

// Destinations (bookmarks, links inside the document, named places) that pointed into a page that flowed now point to
// where that place's text went.
function trRemapDests(job) {
  const ctx = job.lib.context, byRef = new Map(job.sources.map(P => [P.pg.ref.toString(), P]));
  const where = (P, y) => {
    const spots = job.map.filter(m => m.P === P);
    if (!spots.length) { const first = job.flowPagesAll?.find(pg => pg.home === P) || job.flowPagesAll?.[0]; return first ? { page: first, y: Math.min(first.crop.y1, y) } : null; }
    let best = spots.find(m => y <= m.srcY + 2 && y >= m.srcY0 - 2) || spots.filter(m => m.srcY <= y + 2).sort((a, b) => b.srcY - a.srcY)[0] || spots[0];
    return { page: best.page, y: Math.min(best.page.crop.y1, best.y + (y - best.srcY)) };
  };
  const fix = arr => {
    if (!(arr instanceof PDFArray) || arr.size() < 2) return;
    const ref = arr.get(0), P = ref instanceof PDFRef ? byRef.get(ref.toString()) : null;
    if (!P) return;
    const kind = arr.get(1)?.toString?.(), num = i => arr.lookup(i)?.asNumber?.();
    const topAt = { '/XYZ': 3, '/FitH': 2, '/FitBH': 2, '/FitR': 5 }[kind];
    const y = topAt ? num(topAt) : null, w = where(P, Number.isFinite(y) ? y : P.crop.y1);
    if (!w?.page.pg) return;
    arr.set(0, w.page.pg.ref);
    if (topAt && Number.isFinite(y)) arr.set(topAt, PDFNumber.of(r2(w.y)));
  };
  const visit = (v, depth = 0) => {
    if (depth > 64) return;
    const o = v instanceof PDFRef ? ctx.lookup(v) : v;
    if (o instanceof PDFArray) { if (o.get(0) instanceof PDFRef && byRef.has(o.get(0).toString())) fix(o); else for (let i = 0; i < o.size(); i++) visit(o.get(i), depth + 1); }
    else if (o instanceof PDFDict) { const d = o.get(PDFName.of('D')); if (d) visit(d, depth + 1); }
  };
  // named destinations (an old dictionary, or a name tree)
  const dests = job.lib.catalog.lookupMaybe(PDFName.of('Dests'), PDFDict);
  if (dests) for (const [, v] of dests.entries()) visit(v);
  const tree = job.lib.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.lookupMaybe(PDFName.of('Dests'), PDFDict);
  const walk = (node, depth = 0) => {
    if (!node || depth > 32) return;
    const names = node.lookupMaybe(PDFName.of('Names'), PDFArray);
    if (names) for (let i = 1; i < names.size(); i += 2) visit(names.get(i));
    const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (kids) for (let i = 0; i < kids.size(); i++) walk(kids.lookupMaybe(i, PDFDict), depth + 1);
  };
  walk(tree);
  // links and bookmarks that hold their destination themselves
  const own = d => { visit(d.get(PDFName.of('Dest'))); const a = d.lookupMaybe(PDFName.of('A'), PDFDict); if (a) visit(a.get(PDFName.of('D'))); };
  for (const pg of job.lib.getPages()) { const an = pg.node.Annots(); if (an) for (let i = 0; i < an.size(); i++) { const d = an.lookupMaybe(i, PDFDict); if (d) own(d); } }
  for (const o of trOutline(job.lib)) own(o.dict);
}
// ---- the progress card

// A progress card: "Page 2 of 9", a bar, and Stop.
function trCopyCard(job) {
  const tid = nid('tc'), title = h('h2', { id: tid, text: `Translating into ${trName(job.to)}` });
  const bar = h('div', { class: 'upd-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-labelledby': tid }, h('div', { class: 'upd-fill' }));
  const what = h('span', { role: 'status', text: 'Starting…' }), pct = h('span', { text: '0%' });
  const stop = h('button', { class: 'btn outline', type: 'button', text: 'Stop' });
  const sheet = h('div', { class: 'sheet small upd tr-copy', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid },
    h('div', { class: 'sheet-head' }, title), h('div', { class: 'upd-body' }, bar, h('div', { class: 'upd-meta' }, what, pct),
      h('p', { class: 'tool-note', text: 'The translated copy is saved as a new file. The open document is not changed.' })),
    h('div', { class: 'sheet-foot' }, h('div', { class: 'spacer' }), stop));
  const m = h('div', { class: 'modal' }, sheet);
  const halt = () => { if (job.stop) return; job.stop = true; what.textContent = 'Stopping…'; stop.disabled = true; };
  stop.addEventListener('click', halt);
  document.body.append(m);
  openModal(m, halt);   // Escape stops too
  return {
    page(i, n, doing) { const p = Math.round(i / n * 100); bar.firstChild.style.width = p + '%'; bar.setAttribute('aria-valuenow', String(p)); pct.textContent = p + '%'; if (!job.stop) what.textContent = doing ? `${doing} page ${i + 1} of ${n}` : `Page ${i + 1} of ${n}`; },
    say(text) { if (!job.stop) what.textContent = text; },
    close() { closeModal(m, true); m.remove(); },
  };
}
const trPageList = list => { const p = [...new Set(list)].sort((a, b) => a - b).map(i => String(i + 1)); return p.length === 1 ? `page ${p[0]}` : `pages ${p.slice(0, -1).join(', ')} and ${p.at(-1)}`; };


// ---- reading the document

// A page of the copy being made, read once: its text pieces (with the runs that draw them), its drawings, its
// annotations, its lines, and what kind of page it is: 'flow' (running text, set again and flowed onto new pages),
// 'fixed' (a form, a slide, a poster: translated where it stands), or kept as it is ('scan', 'empty', 'stuck', 'unread').
async function trAnalyse(job, pdfPage, pg, i) {
  const ctx = job.lib.context, cb = pg.getCropBox();
  const P = { i, pg, cb, crop: { x0: cb.x, y0: cb.y, x1: cb.x + cb.width, y1: cb.y + cb.height }, kind: 'flow', annots: [], decor: [] };
  P.bytes = pageContentBytes(ctx, pg.node);
  if (!P.bytes) { P.kind = 'unread'; return P; }
  P.runs = textRuns(ctx, pg.node, P.bytes, await stdFonts(), { gfx: true });
  P.items = trItems(await pdfPage.getTextContent(), P.runs);
  for (const it of P.items) { it.size = it.main?.size || it.s; it.cls = trClass(it); }
  const letters = it => /\p{L}/u.test(it.str), visible = P.items.filter(it => it.main && it.main.Tr < 3);
  if (!visible.some(letters)) {
    P.kind = P.items.some(it => it.main && (it.main.Tr === 3 || it.main.Tr === 7) && letters(it)) ? 'scan' : P.items.some(letters) ? 'stuck' : 'empty';
    return P;
  }
  P.clips = P.items.some(it => it.main && it.main.Tr >= 4 && it.main.Tr !== 7 && letters(it));
  P.stuck = P.items.some(it => !it.main && letters(it));
  const big = cb.width * cb.height * 0.85;
  P.gfx = (P.runs.gfx || []).filter(g => (g.x1 - g.x0) * (g.y1 - g.y0) < big && g.x1 > P.crop.x0 && g.x0 < P.crop.x1 && g.y1 > P.crop.y0 && g.y0 < P.crop.y1);
  const annots = pg.node.Annots();
  for (let k = 0; annots && k < annots.size(); k++) {
    const d = annots.lookupMaybe(k, PDFDict); if (!d) continue;
    const sub = d.lookup(PDFName.of('Subtype'))?.toString().slice(1), r = d.lookupMaybe(PDFName.of('Rect'), PDFArray)?.asArray().map(x => ctx.lookup(x)?.asNumber?.());
    P.annots.push({ dict: d, sub, rect: r?.length === 4 && r.every(Number.isFinite) ? [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])] : null });
  }
  // running text flows; turned text stays where it is, drawn on the copy's page as it was
  const upright = visible.filter(it => Math.abs(it.uy) < 0.02 && it.ux > 0);
  for (const it of visible) if (!upright.includes(it) && it.str.trim()) { const s = it.size; P.decor.push([Math.min(it.x, it.x - it.uy * s), Math.min(it.y, it.y + it.uy * it.w) - s, Math.max(it.x + it.ux * it.w, it.x) + s, Math.max(it.y, it.y + it.uy * it.w) + s]); }
  P.upright = upright;
  P.gutter = trGutter(upright, P.crop);
  P.lines = trLines(upright, P.gutter);
  const longLines = P.lines.filter(l => l.text.length >= 30).length, upChars = upright.reduce((n, it) => n + it.str.length, 0), allChars = visible.reduce((n, it) => n + it.str.length, 0);
  if (P.annots.some(a => !['Link', 'Popup'].includes(a.sub)) || upChars < 0.9 * allChars || P.lines.length < 8 || longLines < 0.4 * P.lines.length) P.kind = 'fixed';
  if (window.__trDebug) console.warn('TRDBG kind', P.kind, P.lines.length, longLines, upChars, allChars, P.annots.length, JSON.stringify(P.lines.map(l => l.text.slice(0, 30))));
  return P;
}
// The document's shape, from its flowing pages: the body text's size and line pitch, the running heads and footers,
// each page's columns, and the frame the text flows in (the top of the text on a full page, the lowest text, and the
// columns of a typical page).
function trStructure(job, pages) {
  const flow = pages.filter(p => p.kind === 'flow');
  if (!flow.length) return;
  // In a two-column document, a page whose own columns could not be told apart (one column nearly empty, as on a last
  // page) is read with the document's gutter.
  const split = flow.filter(p => p.gutter);
  if (split.length && split.length >= flow.length / 2) {
    const g = split.sort((a, b) => (b.gutter[3] - b.gutter[2]) - (a.gutter[3] - a.gutter[2]))[0].gutter;
    for (const p of flow) if (!p.gutter) { p.gutter = [g[0], g[1], p.crop.y0, p.crop.y1]; p.lines = trLines(p.upright, p.gutter); }
  }
  const n = new Map();
  for (const p of flow) for (const l of p.lines) { const k = Math.round(l.size * 10) / 10; n.set(k, (n.get(k) || 0) + l.text.length); }
  job.body = [...n].sort((a, b) => b[1] - a[1])[0][0];
  const gaps = flow.flatMap(p => p.lines.slice(1).map((l, k) => (Math.abs(l.size - job.body) < 0.3 && Math.abs(p.lines[k].size - job.body) < 0.3 ? p.lines[k].y - l.y : 0))).filter(d => d > 0.9 * job.body && d < 1.6 * job.body);
  job.pitch = gaps.length ? median(gaps) : 1.2 * job.body;
  for (const p of flow) { p.body = job.body; p.pitchFor = s => (Math.abs(s - job.body) < 0.3 ? job.pitch : 1.2 * s); }
  trFurniture(flow);
  for (const p of flow) p.cols = trColumns(p);
  // the document's words, for telling a word broken at a line's end from two joined by a hyphen (trHyphenKept): not a
  // line's first word, nor the last of one that ends in a hyphen, either of which may be half a word
  const words = new Set();
  for (const p of flow) for (const l of p.lines) {
    const toks = [...l.text.matchAll(/\p{L}+(?:-\p{L}+)*/gu)].map(m => m[0].toLowerCase());
    toks.slice(1, /-\s*$/.test(l.text) ? -1 : undefined).forEach(t => { words.add(t); for (const part of t.split('-')) words.add(part); });
  }
  for (const p of flow) p.words = words;
  const names = trDocNames(flow, job.body);
  for (const p of flow) p.names = names;
  const typical = flow.length > 1 ? flow.slice(1) : flow;
  const top = median(typical.map(p => Math.max(...p.lines.map(l => l.y + 0.8 * l.size))));
  let bottom = Math.min(...flow.map(p => Math.min(...p.lines.map(l => l.y - 0.3 * l.size))));
  const crop = typical[0].crop;
  bottom = Math.min(bottom, crop.y0 + (crop.y1 - top));   // no lower than the top margin is high, mirrored
  // (a figure may reach lower than any line of text: the usable foot of a page is its lowest content, above the footer)
  const footTop = p => (p.foots?.length ? Math.max(...p.foots.map(l => l.y + 0.8 * l.size)) : p.crop.y0 + 18);
  for (const p of flow) for (const g of p.gfx || []) if ((g.kind === 'image' || g.kind === 'form') && g.y0 < bottom && g.y0 > footTop(p) + 2 && g.y1 - g.y0 > 20) bottom = g.y0;
  const foots = flow.flatMap(p => p.foots || []);
  // (down to the lowest content the pages have above their footers: a caption may sit just above the page number)
  // (with a little grace below it, as the copy's lines may sit a point or two lower than the original's, never into the
  // footer)
  if (foots.length) bottom = Math.max(bottom, Math.max(...foots.map(l => l.y + 0.8 * l.size)) + 2);
  // the first baseline of body text on a page, the most usual
  const firsts = flow.map(p => p.lines.filter(l => !(p.heads || []).includes(l)).sort((a, b) => b.y - a.y)[0]).filter(l => l && Math.abs(l.size - job.body) < 0.3).map(l => l.y);
  job.firstBase = firsts.length >= 3 ? trUsual(firsts) : null;
  const counts = new Map(); for (const p of flow) counts.set(p.cols.length, (counts.get(p.cols.length) || 0) + 1);
  const ncol = [...counts].sort((a, b) => b[1] - a[1])[0][0], same = flow.filter(p => p.cols.length === ncol);
  // The text block is where most pages have it; a page whose columns come out a little off (a list of references
  // whose labels are set in from the margin), or lie inside the usual ones (a table of contents, all of whose lines
  // are set in), is read with the document's, so its text keeps its place in the copy. (A page whose text block is
  // moved across, as on facing pages, keeps its own.)
  const cols = Array.from({ length: ncol }, (_, c) => ({ x0: trUsual(same.map(p => p.cols[c].x0)), x1: trUsual(same.map(p => p.cols[c].x1)) }));
  for (const p of same) p.cols = p.cols.map((c, k) => (c.x0 > cols[k].x0 - 6 && c.x1 < cols[k].x1 + 12 ? { ...cols[k] } : c));
  job.frame = { top, bottom, cols };
}

// ---- spelling

// A translated copy's words are checked against a Hunspell dictionary of its language (src/spell-worker.js; the
// desktop app downloads it with the language's model, electron/translation.js). A word the dictionary does not know is
// fixed only where the fix is plain (trSpellChoice); otherwise its sentence is translated again, alone or clause by
// clause, and a wording with no unknown word is kept; what stays unknown is listed in the summary ("Words to check"),
// and, if asked, marked in the copy. Never touched: a word the original itself has (English terms and names in an
// Albanian thesis), names and abbreviations, numbers, codes and addresses.
const TR_SPELL = { loadMs: 30000, lookMs: 20000, retries: 40, unknownShare: 0.3 };
// Damerau's distance (a letter changed, added or dropped, or two side by side swapped), for short words.
function trDamerau(a, b) {
  if (Math.abs(a.length - b.length) > 2 || a.length > 40 || b.length > 40) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
// A word in the case of another: "Lattency" -> "Latency", "LATENCY" stays in capitals.
function trCaseLike(w, x) {
  if (w.length > 1 && w === w.toUpperCase()) return x.toUpperCase();
  return /^\p{Lu}/u.test(w) ? x[0].toUpperCase() + x.slice(1) : x;
}
// The one plain fix for a word the dictionary does not know (`info`, from the worker), or null: exactly one word with a
// letter missing or doubled ("lattency" is "latency"), where no other word is one edit away, or where the document
// itself uses that one and none of the others ("tbles" is "tables", not "tales" or "tiles"; "Refrining" is not fixed
// to "Refraining", as "Refining" is one edit away too); else, with none of those, exactly one of the dictionary's
// suggestions one edit away ("Algorithts", "Escalability"); else, with nothing one edit away, exactly one word with two
// letters missing ("hieraries"). The word's case is kept; a suggestion that is a name (capitalised in the dictionary)
// does not replace a word in lower case. `seen(word)`: whether the document (the original, or the translation) uses a
// word; `uses(word)`: how often the translation does (one used three times as often as all the others together is
// the document's word); `beside(word)`: whether the translation has it next to the same word elsewhere ("memory
// alocation" is "memory allocation", which the thesis writes, not "memory location").
function trSpellChoice(info, seen = () => false, uses = () => 0, beside = () => false) {
  const w = info?.w;
  if (!w || info.ok) return null;
  const low = w.toLowerCase(), near = [...new Set([...(info.missing || []), ...(info.doubled || [])])];
  const one = [...new Set((info.sugg || []).filter(s => typeof s === 'string' && !(/^\p{Lu}/u.test(s) && /^\p{Ll}/u.test(w)) && trDamerau(s.toLowerCase(), low) === 1).map(s => s.toLowerCase()))];
  let pick = null;
  if (near.length === 1) {
    const others = one.filter(x => x !== near[0]);
    if (!others.length || (seen(near[0]) && (!others.some(seen) || uses(near[0]) >= 3 * others.reduce((n, x) => n + uses(x), 0) || (beside(near[0]) && !others.some(beside))))) pick = near[0];
  } else if (!near.length) {
    if (one.length === 1) pick = one[0];
    else if (!one.length && info.missing2?.length === 1) pick = info.missing2[0];
  }
  return pick && pick !== low ? trCaseLike(w, pick) : null;
}
// Whether a word is left alone: too short to judge, with a digit or a code's marks, an abbreviation or a word with a
// capital inside (OpenMP), a word the original has anywhere (in any case), or one of the document's names.
function trSpellSkip(w, ctx = {}) {
  if (!w || w.length < 3 || w.length > 40 || /[\d_@#/\\]/.test(w)) return true;
  if (/\p{Lu}.*\p{Lu}/u.test(w) || /\p{Ll}\p{Lu}/u.test(w)) return true;
  const low = w.toLowerCase();
  return !!(ctx.source?.has(low) || ctx.source?.has(trFold(w)) || ctx.names?.has(w));
}
// The words of a text to check, with where they are: none inside an address or a DOI, nor inside a code (a run of
// text with a digit, an underscore, a slash or a dot between letters: "MPI_Init", "x86_64", "index.aff").
function trSpellWords(text, ctx) {
  const skip = [];
  for (const m of text.matchAll(URLISH)) skip.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(/\S+/g)) if (/[\d_@\/\\#]|\p{L}\.\p{L}/u.test(m[0].replace(/^[(\[“"'‘]+|[)\]”"'’,.;:!?]+$/gu, ''))) skip.push([m.index, m.index + m[0].length]);
  const out = [];
  for (const m of text.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu)) {
    const w = m[0].replace(/’/g, "'"), s = m.index, e = s + m[0].length;
    if (skip.some(([a, b]) => s < b && e > a) || trSpellSkip(w, ctx)) continue;
    if (w.length <= 3 && (text[e] === '-' || text[s - 1] === '-')) continue;   // (a piece of a hyphenated word: "pre-", "-ing")
    out.push({ w, s, e });
  }
  return out;
}

// The checker for a copy: its worker loaded with the language's dictionary, or the reason there is none.
async function trSpellStart(job, pages) {
  const sp = { ready: false, why: '', cache: new Map(), fixes: [], flagged: [], retried: 0, checked: 0, unknown: 0, seen: new Set(), uses: new Map(), pairs: new Set(), source: new Set() };
  const entry = [...(tr.list?.values() || [])].find(p => p.to === job.to && p.dict)?.dict;
  if (!entry) { sp.why = `there is no spelling dictionary for ${trName(job.to)}`; return sp; }
  if (!entry.downloaded) { sp.why = `the ${trName(job.to)} spelling dictionary is not on this computer`; return sp; }
  let files;
  try { files = await native.translation.dictionary(job.to); } catch (e) { sp.why = e?.message || 'the dictionary could not be read'; return sp; }
  // (every word of the original, in lower case: what it writes is not to be changed)
  sp.source = new Set();
  for (const P of pages) for (const l of P.lines || []) for (const m of l.text.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu)) { const w = m[0].replace(/’/g, "'").toLowerCase(); sp.source.add(w); sp.source.add(trFold(w)); }
  sp.names = pages.find(P => P.names)?.names || new Set();
  sp.worker = new Worker(new URL('./spell-worker.js', import.meta.url), { name: 'spell' });
  try {
    await trSpellCall(sp, { type: 'load', aff: files.aff, dic: files.dic }, TR_SPELL.loadMs);
    sp.ready = true;
  } catch (e) { sp.why = e?.message || 'the dictionary could not be read'; trSpellStop(sp); }
  return sp;
}
function trSpellStop(sp) { sp?.worker?.terminate(); if (sp) { sp.worker = null; sp.ready = false; } }
// One request to the worker, ended (and the worker with it) if the answer is late.
function trSpellCall(sp, msg, ms) {
  return new Promise((res, rej) => {
    const id = (sp.seq = (sp.seq || 0) + 1), w = sp.worker;
    if (!w) { rej(new Error('the spelling check stopped')); return; }
    const timer = setTimeout(() => { w.removeEventListener('message', on); trSpellStop(sp); rej(new Error('the dictionary took too long to read, so the check stopped')); }, ms);
    const on = ({ data: m }) => { if (m?.id !== id) return; clearTimeout(timer); w.removeEventListener('message', on); if (m.type === 'error') rej(new Error(m.message)); else res(m); };
    w.addEventListener('message', on);
    w.postMessage({ id, ...msg });
  });
}
// The worker's answer for each word, kept for the whole copy.
async function trSpellLook(sp, words) {
  const todo = [...new Set(words)].filter(w => !sp.cache.has(w));
  for (let k = 0; k < todo.length && sp.ready; k += 500) {
    const r = await trSpellCall(sp, { type: 'look', words: todo.slice(k, k + 500) }, TR_SPELL.lookMs);
    for (const x of r.res || []) sp.cache.set(x.w, x);
  }
  return words.map(w => sp.cache.get(w) || { w, ok: true });
}

// A page's translated paragraphs read against the dictionary: the words it knows noted (what the translation uses),
// those it does not kept for trSpellSettle, with where they are. `page`: the page number to name (the original's).
async function trSpellCollect(job, paras, page) {
  const sp = job.spell;
  if (!sp?.ready) return;
  const where = [];
  for (const q of paras) (q.out || []).forEach((p, k) => { if (!p.atom && p.text) for (const t of trSpellWords(p.text, sp)) where.push({ q, k, page, ...t }); });
  if (!where.length) return;
  let info;
  try { info = new Map((await trSpellLook(sp, where.map(x => x.w))).map(x => [x.w, x])); } catch (e) { sp.why = e?.message; trSpellStop(sp); return; }
  const bad = where.filter(x => !info.get(x.w)?.ok);
  sp.checked += where.length; sp.unknown += bad.length;
  // (a dictionary that knows few of the words is not this text's: another script or spelling, so nothing is changed)
  if (where.length >= 40 && bad.length > TR_SPELL.unknownShare * where.length) { sp.why = `the ${trName(job.to)} dictionary does not match the translation's words`; trSpellStop(sp); sp.pending = []; return; }
  for (const x of where) if (info.get(x.w)?.ok) { const w = x.w.toLowerCase(), st = trStem(w); sp.seen.add(w); sp.uses.set(st, (sp.uses.get(st) || 0) + 1); }
  // (and which words it sets side by side)
  for (const q of paras) for (const p of q.out || []) if (!p.atom && p.text) { const t = [...p.text.matchAll(/\p{L}+/gu)]; for (let i = 1; i < t.length; i++) if (/^\s+$/.test(p.text.slice(t[i - 1].index + t[i - 1][0].length, t[i].index))) sp.pairs.add(`${t[i - 1][0]} ${t[i][0]}`.toLowerCase()); }
  (sp.pending ??= []).push(...bad);
}
// A word's stem, for finding the document's own use of a fix in another form: "latencies" and "latency", "allocate"
// and "allocation", "Algorithms" and "algorithm".
function trStem(w) {
  const low = String(w || '').toLowerCase();
  for (const end of ['ations', 'ation', 'ating', 'ated', 'ates', 'ate', 'ments', 'ment', 'ities', 'ity', 'ings', 'ing', 'ions', 'ion', 'ies', 'ied', 'ers', 'er', 'ed', 'es', 'als', 'al', 'ly', 's', 'e', 'y'])
    if (low.endsWith(end) && low.length - end.length >= 4) return low.slice(0, -end.length);
  return low;
}
// The unknown words of the whole translation settled, before any page is set. A word with a plain fix (trSpellChoice)
// is fixed only where the document supports the fix: the word, or another form of it, is one the translation uses
// elsewhere or the original has ("lattency" is "latency", which the thesis uses throughout). A fix it does not support
// would hide the mistake behind a real word ("Decorement" for "decoherence" is no "Decrement"): its sentence is
// translated again instead, and if that does not settle it, the word is listed with the fix as a suggestion. A word
// with no plain fix has its sentence translated again too, else it is listed.
async function trSpellSettle(job) {
  const sp = job.spell, bad = sp?.pending || [];
  if (!sp?.ready || !bad.length) return;
  sp.pending = [];
  const stems = new Set([...sp.seen, ...sp.source].map(trStem));
  const supported = w => sp.seen.has(w) || sp.source.has(w) || stems.has(trStem(w));
  // (a word next to another unknown one, joined by a space or a hyphen, is part of a phrase the dictionary does not
  // know, "avant-garde": not fixed, only listed)
  const next = (a, b) => a.q === b.q && a.k === b.k && /^[\s-]+$/.test(a.q.out[a.k].text.slice(a.e, b.s));
  const inPhrase = x => bad.some(y => y !== x && (next(x, y) || next(y, x)));
  const edits = new Map(), left = [];   // q -> piece -> [{ s, e, to }]
  for (const x of bad) {
    const text = x.q.out[x.k].text, before = /(\p{L}+)\s+$/u.exec(text.slice(0, x.s))?.[1]?.toLowerCase(), after = /^\s+(\p{L}+)/u.exec(text.slice(x.e))?.[1]?.toLowerCase();
    const beside = w => (before && sp.pairs.has(`${before} ${w}`)) || (after && sp.pairs.has(`${w} ${after}`));
    const pick = inPhrase(x) ? null : trSpellChoice(sp.cache.get(x.w), supported, w => sp.uses.get(trStem(w)) || 0, beside);
    if (!pick || !supported(pick.toLowerCase())) { left.push({ ...x, maybe: pick }); continue; }
    const m = edits.get(x.q) || new Map(); edits.set(x.q, m);
    (m.get(x.k) || m.set(x.k, []).get(x.k)).push({ s: x.s, e: x.e, to: pick });
    if (!sp.fixes.some(f => f.page === x.page && f.before === x.w)) sp.fixes.push({ page: x.page, before: x.w, after: pick });
  }
  for (const [q, m] of edits) for (const [k, list] of m) {
    let t = q.out[k].text;
    for (const ed of list.sort((a, b) => b.s - a.s)) t = t.slice(0, ed.s) + ed.to + t.slice(ed.e);
    q.out[k] = { ...q.out[k], text: t };
  }
  // the rest: their sentence again, alone or clause by clause; else listed
  for (const x of left) {
    if (sp.retried < TR_SPELL.retries && sp.ready && await trSpellRetry(job, x.q, x.w, x.page)) continue;
    if (!sp.flagged.some(f => f.page === x.page && f.word === x.w)) sp.flagged.push({ page: x.page, word: x.w, ...(x.maybe ? { maybe: x.maybe } : {}) });
  }
}
// The sentence of a paragraph's translation that holds `w`, translated again from the original's sentence of the same
// place: alone, then clause by clause (split at its commas). A wording kept has no unknown word and every name and
// abbreviation the first one had; it replaces the sentence where the sentence lies in one piece of text.
async function trSpellRetry(job, q, w, page) {
  const sp = job.spell, sentences = t => t.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"“(])/u);
  const outText = q.out.map(p => (p.atom ? ' ' : p.text)).join(''), srcText = q.parts.map(p => (p.k === 'atom' ? (p.atom.word ? p.atom.word.map(x => x.text).join('') : ' ') : p.text)).join('');
  const os = sentences(outText), ss = sentences(srcText);
  const i = os.findIndex(s => new RegExp(`(?<![\\p{L}'’])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}'’])`, 'u').test(s.replace(/’/g, "'")));
  if (i < 0 || os.length !== ss.length) return false;
  const old = os[i], piece = q.out.find(p => !p.atom && p.text.includes(old.trim()));
  if (!piece) return false;
  sp.retried++;
  const src = ss[i].trim(), clauses = src.split(/,\s+/);
  const keep = [...old.matchAll(/(?<=\s)\p{Lu}[\p{L}\p{N}-]*|\b\p{Lu}{2,}\w*/gu)].map(m => m[0]);
  const tries = [src];
  if (clauses.length > 1) tries.push(clauses);
  for (const t of tries) {
    let got;
    try { got = Array.isArray(t) ? (await trTranslate(job.from, job.to, t)).map(s => String(s || '').trim().replace(/[.]$/u, '')).join(', ') : (await trTranslate(job.from, job.to, [t]))[0]; } catch { return false; }
    got = trAcronymText(job, trAbbrApply(job, String(got || '').trim()), src);
    if (!got || keep.some(n => !got.includes(n)) || /[.!?]$/.test(old.trim()) !== /[.!?]$/.test(got)) continue;
    const words = trSpellWords(got, sp);
    let info;
    try { info = await trSpellLook(sp, words.map(x => x.w)); } catch { return false; }
    if (info.some(x => !x.ok)) continue;
    const k = q.out.indexOf(piece);
    q.out[k] = { ...piece, text: piece.text.replace(old.trim(), got) };
    sp.fixes.push({ page, before: w, after: got, sentence: true });
    return true;
  }
  return false;
}
// The words to check, found again in the saved copy: the page each one is on and where (for the marks).
async function trSpellFind(bytes, words) {
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, ...PDFJS_ASSETS }).promise;
  const found = [];
  try {
    const want = new Set(words);
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      for (const it of (await page.getTextContent()).items) {
        if (!it.str || !it.width) continue;
        for (const m of it.str.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu)) {
          const w = m[0].replace(/’/g, "'");
          if (!want.has(w)) continue;
          const [a, b, , d, x, y] = it.transform, size = Math.hypot(a, b) || Math.abs(d) || 10, per = it.width / it.str.length;
          found.push({ page: n, word: w, rect: [x + per * m.index, y - 0.25 * size, x + per * (m.index + m[0].length), y + 0.85 * size] });
        }
      }
    }
  } finally { await doc.destroy(); }
  return found;
}
// A highlight over each word to check, with a note saying why, on the copy's pages.
function trSpellMark(lib, found, maybe = new Map()) {
  const ctx = lib.context, pages = lib.getPages();
  for (const f of found) {
    const pg = pages[f.page - 1]; if (!pg) continue;
    const [x0, y0, x1, y1] = f.rect;
    const annot = ctx.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [x0, y0, x1, y1], QuadPoints: [x0, y1, x1, y1, x0, y0, x1, y0], C: [1, 0.85, 0.2], CA: 0.45, F: 4,
      T: PDFHexString.fromText('Inkwell'), Contents: PDFHexString.fromText(`Check the spelling of "${f.word}": the dictionary does not know it.${maybe.has(f.word) ? ` Maybe: ${maybe.get(f.word)}?` : ''}`) });
    const ref = ctx.register(annot), annots = pg.node.lookup(PDFName.of('Annots'));
    if (annots instanceof PDFArray) annots.push(ref); else pg.node.set(PDFName.of('Annots'), ctx.obj([ref]));
  }
}

// ---- the whole copy

async function trSaveCopy() {
  if (!trCopyOk() || !S.pages.length || tr.copy || tr.all) return;
  endTransientEdits();
  const btn = $('#trCopyPdf');
  tr.copy = true; btn.disabled = true;
  let job = null, card = null, pdf = null;
  try {
    await trLoadList();
    const to = tr.to;
    setBusy(true, 'Reading the document…');
    let bytes;
    try { bytes = await buildPdf({ forLib: true, copy: true }); }
    catch (e) { if (!(e instanceof Declined)) toast(e instanceof UserError ? e.message : `Inkwell could not read this document. ${e?.message || ''}`.trim(), 'error'); return; }
    finally { setBusy(false); }
    pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, ...PDFJS_ASSETS }).promise;
    let from = tr.from;
    if (from === 'auto') {
      let sample = '';
      for (let n = 1; n <= pdf.numPages && sample.length < 6000; n++) sample += (await pageParagraphs(pdf, n)).map(p => p.text).join('\n') + '\n';
      if (!sample.trim()) { toast('This document has no text to translate. If it is scanned, Make searchable can recognise its text first.', 'error'); return; }
      from = trDetect(sample);
      if (from === 'und') { toast('Inkwell could not tell which language this document is in. Choose it under From.', 'error'); return; }
    }
    if (from === to) { toast(`This document is already in ${trName(to)}.`); return; }
    const ready = await trReady(from, to, true, true);
    if (ready !== 'ok') { if (ready === 'unsupported') toast(`Inkwell has no model to translate ${trName(from)} to ${trName(to)}.`, 'error'); return; }
    let lib;
    try { lib = await PDFDocument.load(bytes, { updateMetadata: false }); }
    catch (e) { toast(`Inkwell could not read this document. ${e?.message || ''}`.trim(), 'error'); return; }
    const blank = await trBlankFont();
    document.fonts.add(blank);
    job = { from, to, autoFrom: tr.from === 'auto', lib, stop: false, faces: new Map(), installed: new Map(), loaded: [blank], cover: new Map(), g: null, host: trMeasureHost(to),
      notes: { scans: [], empty: [], same: [], stuck: [], clips: [], unread: [], dense: [], overflow: new Set() }, fonts: { own: 0, exact: 0, 'stand-in': 0, family: 0, generic: 0 }, fontNotes: new Map(), fontWhy: new Map(), fontBest: new Map(),
      flow: { pages: [] }, map: [], sources: [], body: 10, pitch: 12, links: new Map(), paras: { all: 0, indented: 0, justified: 0 } };
    card = trCopyCard(job);
    const pages = lib.getPages(), n = pages.length, P = [];
    for (let i = 0; i < n && !job.stop; i++) { card.page(i, n, 'Reading'); P.push(await trAnalyse(job, await pdf.getPage(i + 1), pages[i], i)); }
    if (job.stop) { toast('Stopped. Nothing was saved.'); return; }
    trStructure(job, P);
    // (figures float as LaTeX places them only in documents TeX made; elsewhere they keep their place in the text)
    job.latex = /tex/i.test(`${job.lib.getProducer() || ''} ${job.lib.getCreator() || ''}`);
    await trAbbreviations(job, P);
    await trLearnLongForms(job, P);
    // pages already in the new language (a bibliography in English inside an Albanian thesis) are kept as they are
    // the space between paragraphs, after headings and after captions, as the document has it (trTopFor)
    trLearnGaps(job, P.filter(p => p.kind === 'flow'));
    // each contents entry worded as its heading (trTitles)
    await trTitles(job, P.filter(p => p.kind === 'flow'));
    // the spelling check's dictionary, where the language has one on this computer
    job.spell = await trSpellStart(job, P);
    // page by page: flowing stretches become new pages; other pages are translated where they stand or kept
    const order = [], fixed = [];
    let run = [];
    const closeRun = async () => {
      // floats still waiting at the end go where there is room, or on a page of their own
      for (let guard = 0; job.flow.floats?.length && guard < 100; guard++) { const n = job.flow.floats.length; trFlushFloats(job); if (job.flow.floats.length === n) trNextRegion(job, job.flow.floats[0].P); }
      if (!job.flow.pages.length) return;
      const made = await trBuildFlowPages(job, job.flow.pages);
      (job.flowPagesAll ??= []).push(...made);
      order.push(...made.map(page => ({ page })));
      job.flow = { pages: [] }; run = [];
    };
    // every flowing page's words first (a paragraph that runs on into the next page joined to it), then the spelling
    // fixes, settled against the whole translation
    for (let i = 0; i < n && !job.stop; i++) {
      const p = P[i];
      if (p.kind !== 'flow') continue;
      trPrepFlowPage(job, p);
      if (p.els?.length && p.els.every(e => e.refEntry || e.footnote)) continue;
      card.page(i, n);
      if (P[i + 1]?.kind === 'flow') { trPrepFlowPage(job, P[i + 1]); trJoinPages(job, p, P[i + 1]); }
      await trFlowWords(job, p);
    }
    if (job.stop) { toast('Stopped. Nothing was saved.'); return; }
    await trSpellSettle(job);
    for (let i = 0; i < n; i++) {
      if (job.stop) break;
      card.page(i, n);
      const p = P[i];
      // (a page that holds nothing but references, kept as drawn, is the original page itself: its entries cannot be
      // pushed onto the next one)
      if (p.kind === 'flow' && p.els?.length && p.els.every(e => e.refEntry || e.footnote)) { await closeRun(); order.push({ pg: p.pg }); continue; }
      if (p.kind === 'flow') {
        job.sources.push(p); run.push(p);
        await trFlowPage(job, p);
        continue;
      }
      await closeRun();
      if (p.kind === 'fixed') { const spec = await trCopyPage(job, p); order.push({ pg: p.pg, spec }); if (spec) fixed.push(p); continue; }
      job.notes[p.kind === 'scan' ? 'scans' : p.kind === 'empty' ? 'empty' : p.kind === 'stuck' ? 'stuck' : 'unread'].push(i);
      order.push({ pg: p.pg });
    }
    if (job.stop) { toast('Stopped. Nothing was saved.'); return; }
    await closeRun();
    for (const p of P) { if (p.kind === 'flow' && p.clips) job.notes.clips.push(p.i); if (p.stuck && p.kind !== 'stuck') job.notes.stuck.push(p.i); }
    // the words of every page, printed in batches within what one request may hold; each batch's fonts go with it
    const numbered = order.map((o, k) => ({ ...o, index: k }));
    let chunk = [], used = { blocks: 0, spans: 0, chars: 0, faces: new Set() };
    const flush = async () => {
      if (!chunk.length) return;
      card.say('Setting the pages…');
      const faces = [...used.faces], index = new Map(faces.map((f, k) => [f, k]));
      const fix = st => ({ ...st, face: st.face ? index.get(st.face) : -1 });
      const out = await native.translation.typeset({ lang: to, fonts: faces.map(f => ({ bytes: f.bytes })),
        pages: chunk.map(({ spec: p }) => ({ w: p.w, h: p.h, blocks: p.blocks.map(b => ({ ...b, style: fix(b.style), spans: b.spans.map(sp => ({ ...sp, ...(sp.style ? { style: fix(sp.style) } : {}) })) })) })) });
      const printed = await lib.embedPdf(out, chunk.map((_, k) => k));
      if (printed.length !== chunk.length) throw new Error('The pages did not come back whole.');
      chunk.forEach(({ pg }, k) => { const cb = pg.getCropBox(); pg.drawPage(printed[k], { x: cb.x, y: cb.y, width: cb.width, height: cb.height }); });
      chunk = []; used = { blocks: 0, spans: 0, chars: 0, faces: new Set() };
    };
    const fits = z => chunk.length < TRC.chunk && used.blocks + z.blocks <= TR_LIMIT.blocks && used.spans + z.spans <= TR_LIMIT.spans
      && used.chars + z.chars <= TR_LIMIT.chars && new Set([...used.faces, ...z.faces]).size <= TR_LIMIT.fonts;
    for (const o of numbered) {
      if (job.stop) break;
      let spec = o.spec, pg = o.pg;
      if (o.page) {
        const q = (o.page.home.furn || []).find(f => f.number != null);
        spec = trPageSpec(o.page, q ? o.index + (q.number - o.page.home.i) : null); pg = o.page.pg;
        if (spec.size.blocks > TR_LIMIT.blocks || spec.size.spans > TR_LIMIT.spans || spec.size.chars > TR_LIMIT.chars || spec.size.faces.size > TR_LIMIT.fonts) { job.notes.dense.push(o.page.home.i); continue; }
      }
      if (!spec?.blocks.length) continue;
      if (!fits(spec.size)) await flush();
      chunk.push({ pg, spec });
      used.blocks += spec.size.blocks; used.spans += spec.size.spans; used.chars += spec.size.chars; for (const f of spec.size.faces) used.faces.add(f);
    }
    if (job.stop) { toast('Stopped. Nothing was saved.'); return; }
    await flush();
    card.say('Writing the PDF…');
    // the copy's pages in order: the new ones where their stretch of flowing pages was; the flowed originals go
    trRemapDests(job);
    for (const p of job.sources) p.pg.node.delete(PDFName.of('Annots'));   // the pages that flowed go, and their links (set again above)
    for (let k = lib.getPageCount() - 1; k >= 0; k--) lib.removePage(k);
    numbered.forEach((o, k) => lib.insertPage(k, o.page ? o.page.pg : o.pg));
    job.pagesOut = numbered.length;
    // the title, the bookmarks and the document's language
    const outline = trOutline(lib), title = lib.getTitle() || '';
    const texts = [title, ...outline.map(o => o.text)];
    if (texts.some(t => /\p{L}/u.test(t))) {
      const got = (await trTranslate(from, to, texts.map(t => (/\p{L}/u.test(t) ? t : '')))).map(t => trAbbrApply(job, t));
      if (title && got[0]) await trSetTitle(lib, got[0]);
      outline.forEach((o, k) => { if (got[k + 1]) o.dict.set(PDFName.of('Title'), PDFHexString.fromText(got[k + 1])); });
    }
    lib.catalog.set(PDFName.of('Lang'), PDFString.of(to));
    // the tags (the structure tree) describe text that is no longer drawn, so they would mislead a screen reader
    lib.catalog.delete(PDFName.of('StructTreeRoot')); lib.catalog.delete(PDFName.of('MarkInfo'));
    // the old content streams and forms leave the file, and their words with them (after flush, which writes the printed
    // pages: until then nothing points at them, and the purge would take them too)
    await lib.flush();
    purgeRemovedPages(lib, []);
    lib.setModificationDate(new Date());
    let out = await lib.save();
    // the words to check, found in the copy (their pages for the summary), and highlighted there if asked
    if (window.__trDebug && job.spell) console.warn('TRDBG spell', JSON.stringify({ fixes: job.spell.fixes, flagged: job.spell.flagged, checked: job.spell.checked, unknown: job.spell.unknown, why: job.spell.why }));
    if (job.spell?.flagged.length) {
      card.say('Finding the words to check…');
      try { job.spell.found = await trSpellFind(out, job.spell.flagged.map(f => f.word)); } catch (e) { console.warn('spelling', e); }
      if (tr.markSpell && job.spell.found?.length) { trSpellMark(lib, job.spell.found, new Map(job.spell.flagged.filter(f => f.maybe).map(f => [f.word, f.maybe]))); out = await lib.save(); job.spell.marked = true; }
    }
    if (job.stop) { toast('Stopped. Nothing was saved.'); return; }
    card.close(); card = null;
    const r = await native.exportFile({ bytes: out, suggestedName: `${baseName()} (${trName(to)}).pdf`, filters: [{ name: 'PDF documents', extensions: ['pdf'] }] });
    if (r?.status === 'error') { toast(`Couldn't save the file. ${r.message || ''}`.trim(), 'error'); return; }
    if (r?.status !== 'saved') { toast('The translated copy was not saved.'); return; }
    await trCopySummary(job, r, n);
  } catch (e) {
    console.error('translated copy', e);
    if (!job?.stop) toast(e instanceof UserError ? e.message : `Couldn't make the translated copy. ${e?.message || ''}`.trim(), 'error');
    else toast('Stopped. Nothing was saved.');
  } finally {
    card?.close();
    if (job) { job.host.remove(); for (const f of job.loaded) document.fonts.delete(f); trSpellStop(job.spell); }
    pdf?.destroy();
    tr.copy = false; btn.disabled = false;
    if (!translateOpen) trIdle();
  }
}
// The bookmarks: [{ dict, text }], each item once, however the tree is linked.
function trOutline(lib) {
  const out = [], seen = new Set(), ctx = lib.context;
  const root = lib.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  const stack = root ? [root.get(PDFName.of('First'))] : [];
  while (stack.length && out.length < 5000) {
    const ref = stack.pop(), d = ref instanceof PDFRef ? ctx.lookup(ref) : ref;
    if (!(d instanceof PDFDict) || seen.has(d)) continue;
    seen.add(d);
    const t = d.lookup(PDFName.of('Title'));
    if (t instanceof PDFString || t instanceof PDFHexString) out.push({ dict: d, text: t.decodeText() });
    stack.push(d.get(PDFName.of('Next')), d.get(PDFName.of('First')));
  }
  return out;
}
// The title, in the document information and in the XMP metadata when it has one.
async function trSetTitle(lib, title) {
  lib.setTitle(title);
  try {
    const ref = lib.catalog.get(PDFName.of('Metadata')), md = ref && lib.context.lookup(ref);
    if (!(md instanceof PDFLib.PDFRawStream)) return;
    const raw = await trStreamBytes(md, 1048576); if (!raw) return;   // a metadata packet is a few kilobytes
    const xml = new TextDecoder().decode(raw), a = xml.indexOf('<dc:title>'), b = a < 0 ? -1 : xml.indexOf('</dc:title>', a);
    if (b < 0) return;
    const x = title.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const inner = xml.slice(a, b).split('</rdf:li>').map(piece => { const k = piece.lastIndexOf('<rdf:li'), e = k < 0 ? -1 : piece.indexOf('>', k); return e < 0 ? piece : piece.slice(0, e + 1) + x; }).join('</rdf:li>');
    const next = xml.slice(0, a) + inner + xml.slice(b);
    if (next === xml) return;
    const s = lib.context.stream(new TextEncoder().encode(next), { Type: 'Metadata', Subtype: 'XML' });
    if (ref instanceof PDFRef) lib.context.assign(ref, s); else lib.catalog.set(PDFName.of('Metadata'), lib.context.register(s));
  } catch (e) { console.warn('metadata title', e); }
}
async function trCopySummary(job, r, n) {
  const N = job.notes, notes = [];
  const od = S.docs[0];
  if (od?.crypt) notes.push(!(od.crypt.P & 8) ? 'The original’s “no changes” mark is not on the copy: it is a new document, not encrypted, so it can be changed.' : 'Unlike the original, the copy is not encrypted.');
  if (job.pagesOut && job.pagesOut !== n) notes.push(`${n} page${n === 1 ? '' : 's'} became ${job.pagesOut}: the translation takes ${job.pagesOut > n ? 'more' : 'less'} room at the same size.`);
  if (N.scans.length) notes.push(`Kept as they were, because their words are part of a picture (a scan): ${trPageList(N.scans)}.`);
  if (N.empty.length) notes.push(`No text to translate on ${trPageList(N.empty)}.`);
  if (N.same.length) notes.push(`Already in ${trName(job.to)}: ${trPageList(N.same)}.`);
  if (N.overflow.size) notes.push(`Some text did not fit its place at full size, so it runs past it: ${trPageList([...N.overflow])}.`);
  if (N.clips.length) notes.push(`Lettering that frames a picture or drawing (a clipping path) stays as it was on ${trPageList(N.clips)}.`);
  if (N.stuck.length) notes.push(`Some text could not be taken out of the page, so it stays in ${trName(job.from)}: ${trPageList(N.stuck)}.`);
  if (N.unread.length) notes.push(`Inkwell could not read the content of ${trPageList(N.unread)}, so it stays as it was.`);
  if (N.unlinked) notes.push(`${N.unlinked === 1 ? 'One citation or reference' : `${N.unlinked} citations or references`} could not be found again in the translation, so ${N.unlinked === 1 ? 'it has' : 'they have'} no link.`);
  if (N.dense.length) notes.push(`${trPageList(N.dense).replace(/^p/, 'P')} ${N.dense.length > 1 ? 'have' : 'has'} too much text to set again in one go, so ${N.dense.length > 1 ? 'they stay' : 'it stays'} as ${N.dense.length > 1 ? 'they were' : 'it was'}.`);
  // every original font, and what its text is drawn in: the PDF's own copy, the same font installed here, or a font
  // that stands in for it, named with how it matches ("BookAntiqua → TeX Gyre Pagella, same design")
  const own = [], here = [], other = [], better = [];
  for (const [orig, got] of job.fontNotes) {
    for (const [name, kind] of got) {
      if (kind === 'own') own.push(orig);
      else if (kind === 'exact') here.push(orig);
      else if (kind === 'stand-in') { const w = job.fontWhy.get(orig); other.push(`${orig} → ${w?.name || name} (${name})${w?.rel ? `, ${w.rel}` : ''}`); }
      else other.push(kind === 'family' ? `${orig} → ${name}, from this computer`
        : kind === 'lacks' ? `${orig}: it has no letters for ${trName(job.to)}, so a ${name} font of the same weight and slant` : `${orig}: not on this computer, so a ${name} font of the same weight and slant`);
    }
    // a better match than the one used, which this computer does not have, and where it comes from
    const best = job.fontBest.get(orig), fam = trFamOf(orig.split(/[-,]/)[0]);
    if (best && [...got.values()].some(k => k !== 'own' && k !== 'exact')) {
      const from = native?.platform === 'linux' ? (best.pkg ? ` (on Linux, the ${best.pkg} package)` : ' (from Google Fonts)') : '';
      const orig2 = fam?.[3] && native?.platform === 'linux' ? `; ${fam[2]} itself comes with ${fam[3]}` : '';
      better.push(`${orig} → ${best.name}, ${best.rel}${from}${orig2}`);
    }
  }
  const uniq = a => [...new Set(a)];
  const abbr = [...(job.abbr || [])].filter(([a, m]) => m.to !== a).map(([a, m]) => `${a} → ${m.to} (${m.long.replace(/^(?:the|an?|la|le|les|el|los|las|il|lo|der|die|das)\s+|^l['’]/iu, '')})`);
  if (abbr.length) notes.push(`Abbreviations: ${abbr.join(', ')}.`);
  // the spelling check: what it fixed, what it translated again, what is left to look at (on the copy's pages)
  const sp = job.spell, some = (list, n = 40) => list.slice(0, n).join(', ') + (list.length > n ? `, and ${list.length - n} more` : '');
  if (sp && !sp.checked && sp.why) notes.push(`Spelling not checked: ${sp.why}.`);
  else if (sp) {
    const fixed = sp.fixes.filter(f => !f.sentence), again = sp.fixes.filter(f => f.sentence);
    if (fixed.length) notes.push(`Spelling fixed: ${some(fixed.map(f => `p${f.page} ${f.before} → ${f.after}`))}.`);
    if (again.length) notes.push(`Translated again for a word the dictionary did not know: ${some(again.map(f => `p${f.page} ${f.before}`))}.`);
    // (with the fix the dictionary would make, where the document does not support it: "Decorement (maybe: Decrement?)")
    const maybe = new Map(sp.flagged.filter(f => f.maybe).map(f => [f.word, f.maybe]));
    const seen = new Set(), left = (sp.found?.length ? sp.found : sp.flagged).map(f => `p${f.page} ${f.word}${maybe.has(f.word) ? ` (maybe: ${maybe.get(f.word)}?)` : ''}`).filter(x => !seen.has(x) && seen.add(x));
    if (left.length) notes.push(`Words to check: ${some(left, 60)}.${sp.marked ? ' They are highlighted in the copy.' : ''}`);
    if (sp.why) notes.push(`The spelling check stopped part way: ${sp.why}.`);
  }
  if (here.length) notes.push(`Fonts as in the original, installed on this computer: ${uniq(here).join(', ')}.`);
  const ownOnly = uniq(own).filter(o => !here.includes(o));   // (one drawn both ways is named once, as installed)
  if (ownOnly.length) notes.push(`Fonts as in the original, from the PDF itself: ${ownOnly.join(', ')}.`);
  if (other.length) notes.push(`Fonts in place of the original's: ${uniq(other).join('; ')}.`);
  if (better.length) notes.push(`Not on this computer, and a closer match: ${uniq(better).join('; ')}.`);
  const v = await dialog({
    title: 'Translated copy saved',
    body: h('div', { class: 'stack tr-summary' }, h('p', { text: `Saved ${r.name}, in ${trName(job.to)}.` }), ...(notes.length ? [h('ul', {}, ...notes.map(t => h('li', { text: t })))] : [])),
    buttons: [...(r.fileId ? [{ label: 'Open the copy', value: 'open' }] : []), { label: 'Done', value: true, primary: true }],
  });
  if (v === 'open' && r.fileId) native.openInNewWindow(r.fileId);
}

/* ---------- All tools: one panel with every tool, grouped ---------- */
const ALL_TOOLS = [
  ['Organise', [['combine', 'Combine files', 'combine'], ['split', 'Split or extract pages', 'split'], ['crop', 'Crop pages', 'crop']]],
  ['Add to pages', [['header-footer', 'Header, footer, page numbers', 'header'], ['bates', 'Bates numbering', 'bates'], ['watermark', 'Watermark', 'watermark'], ['link', 'Add a link', 'link']]],
  ['Protect', [['protect', 'Protect with a password', 'lock'], ['redact', 'Redact', 'redact']]],
  ['Forms', [['prepare-form', 'Prepare a form', 'form'], ['autofill', 'Your details (autofill)', 'autofill']]],
  ['Scan and convert', [['make-searchable', 'Make searchable', 'scan'], ['export-word', 'Export to Word', 'word'], ['compress', 'Reduce file size', 'compress']]],
  ['Review', [['compare', 'Compare files', 'compare'], ['accessibility', 'Accessibility check', 'access'], ['reflow', 'Reflow view', 'reflow'], ['translate', 'Translate', 'translate']]],
  ['Measure and date', [['measure', 'Measure', 'ruler'], ['date', 'Today’s date', 'date']]],
];
const MODE_TOOLS = { crop: 'crop', link: 'link', redact: 'redact', 'prepare-form': 'field', measure: 'measure' };
function toggleTool(t) { setTool(S.tool === t ? 'select' : t); }
const TOOL_COMMANDS = {
  combine: () => combineFiles(), split: () => splitDocument(), crop: () => toggleTool('crop'), 'header-footer': () => addHeaderFooter(), bates: () => addBates(),
  watermark: () => addWatermark(), link: () => toggleTool('link'), protect: () => protectPdf(), redact: () => toggleTool('redact'), 'prepare-form': () => toggleTool('field'),
  autofill: () => editAutofill(), 'make-searchable': () => makeSearchable(), 'export-word': () => exportWord(), compress: () => compressPdf(),
  compare: () => compareFiles(), accessibility: () => accessibilityCheck(), reflow: () => showReflow(), measure: () => toggleTool('measure'), date: () => $('#btnDate').click(),
  translate: () => setTranslateOpen(!translateOpen),
};
const NEEDS_DOC = new Set(Object.keys(TOOL_COMMANDS).filter(k => k !== 'combine' && k !== 'autofill'));
// All tools: a panel docked on the right, as in the big PDF editors. It shares that side with the comments list (one
// at a time), stays open while a tool is in use, and remembers whether it was left open; on a first start it opens by
// itself when the window is wide enough for it.
var toolsOpen = false;   // var: setTool may ask about it before this line has run
function renderToolsPanel() {
  $('#toolsBody').replaceChildren(...ALL_TOOLS.map(([title, list]) => h('section', { class: 'tools-sec' }, h('h3', { text: title }),
    h('div', { class: 'tools-grid' }, ...list.filter(([cmd]) => cmd !== 'translate' || translateOk()).map(([cmd, label, ic]) => h('button', { class: 'tool-tile', type: 'button', 'data-cmd': cmd, onclick: () => TOOL_COMMANDS[cmd]() }, icon(ic), h('span', { text: label })))))));
  syncToolTiles();
}
// which tiles work (most need a document) and which tool is on, without rebuilding them (that would lose focus)
function syncToolTiles() {
  if (!toolsOpen) return;
  for (const b of document.querySelectorAll('#toolsBody .tool-tile')) {
    b.disabled = NEEDS_DOC.has(b.dataset.cmd) && !S.pages.length;
    if (MODE_TOOLS[b.dataset.cmd]) b.setAttribute('aria-pressed', String(S.tool === MODE_TOOLS[b.dataset.cmd]));
  }
}
function setToolsOpen(on, remember = true) {
  toolsOpen = on; $('#toolsPanel').hidden = !on; $('#btnMoreTools').setAttribute('aria-expanded', String(on));
  if (on) { if (commentsOpen) setCommentsOpen(false); if (translateOpen) setTranslateOpen(false); renderToolsPanel(); }
  if (remember) lsSet('inkwell.toolsPanel', on);
}
function openAllTools() { setToolsOpen(!toolsOpen); if (toolsOpen) $('#toolsBody .tool-tile:not(:disabled)')?.focus(); }
$('#toolsClose').addEventListener('click', () => { setToolsOpen(false); $('#btnMoreTools').focus(); });
$('#toolsPanel').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setToolsOpen(false); $('#btnMoreTools').focus(); return; }
  const tiles = [...document.querySelectorAll('#toolsBody .tool-tile:not(:disabled)')], i = tiles.indexOf(document.activeElement);
  if (i >= 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); tiles[(i + (e.key === 'ArrowDown' ? 1 : tiles.length - 1)) % tiles.length].focus(); }
});
{ const saved = lsGet('inkwell.toolsPanel'); if (saved === true || (saved == null && innerWidth >= 1400)) setToolsOpen(true, false); }

/* ================= global events ================= */
viewer.addEventListener('pointerdown', e => {
  if (S.editing && !e.target.closest('.t-annot.editing')) finishEdit(S.editing.el);
  if (S.notePop && !e.target.closest('.popover')) closeNote();
  if (filePop && !e.target.closest('.popover') && !e.target.closest('.note-pin')) closeFilePop();
  const handle = e.target.closest('.sel-handle');   // a selected item's handle works with any tool
  if (handle && S.selected && (e.pointerType !== 'mouse' || e.button === 0)) { e.stopPropagation(); return beginAnnotDrag(e, S.selected.key, S.selected.id, 'resize:' + (handle.dataset.h || 'se')); }
  if (e.target.closest('.sel-bar')) return;
  if (S.tool === 'highlight') {
    const pageEl = e.target.closest('.page');
    if (pageEl && (e.pointerType !== 'mouse' || e.button === 0) && !e.target.closest('.textLayer span, .fw, .lnk, .note-pin, .popover')) {
      const v = views.get(pageEl.dataset.key);   // not on text: an area highlight, drawn on the overlay as before
      if (v) { v.ovl.style.pointerEvents = 'auto'; window.addEventListener('pointerup', () => { v.ovl.style.pointerEvents = ''; }, { once: true }); onOverlayDown(e, pageEl.dataset.key); }
    }
    return;
  }
  if (S.tool !== 'select') return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target.closest('.sel-bar, .popover, .fw, .lnk, .sig-field, .note-pin.from-file')) return;
  const pageEl = e.target.closest('.page');
  if (!pageEl) { deselect(); return; }
  const key = pageEl.dataset.key;
  if (e.target.closest('.sel') && S.selected) return beginAnnotDrag(e, S.selected.key, S.selected.id, 'move');
  const hit = e.target.closest('[data-aid]');
  if (hit && !hit.classList.contains('editing')) { const id = hit.getAttribute('data-aid'); selectAnnot(key, id); return beginAnnotDrag(e, key, id, 'move'); }
  if (!e.target.closest('.t-annot.editing')) deselect();
});
viewer.addEventListener('dblclick', e => {
  if (S.tool !== 'select' || !S.selected) return;
  const a = selAnnot();
  if (a?.type === 'text' && e.target.closest('.sel, .t-annot')) editText(S.selected.key, a.id);
});
document.addEventListener('pointerup', () => setTimeout(checkSelection, 0));
document.addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift') checkSelection(); });
document.addEventListener('selectionchange', () => { if (!selMenu.hidden && getSelection().isCollapsed) hideSelMenu(); });

for (const b of $$('#tools [data-tool]')) b.addEventListener('click', () => setTool(S.tool === b.dataset.tool ? 'select' : b.dataset.tool));   // a second press turns it off
for (const b of $$('#optTextbox [data-tb]')) b.addEventListener('click', () => { S.tbKind = b.dataset.tb; if (S.tool !== 'textbox') setTool('textbox'); else updateOptions(); });
for (const b of $$('#optMeasure [data-measure]')) b.addEventListener('click', () => { if (S.poly) finishPoly(); S.measureKind = b.dataset.measure; if (S.tool !== 'measure') setTool('measure'); else updateOptions(); });
for (const b of $$('#optMark [data-markkind]')) b.addEventListener('click', () => { S.markKind = b.dataset.markkind; if (S.tool !== 'mark') setTool('mark'); else updateOptions(); });
$('#btnStamp').addEventListener('click', () => placing('stamp') ? setTool('select') : openStamps());
$('#btnInitials').addEventListener('click', () => placing('initials') ? setTool('select') : signMenu($('#btnInitials'), 'initials'));
// More tools: Measure and today's date, which few people need every day
$('#btnMoreTools').addEventListener('click', () => openAllTools());
$('#optAutofill').addEventListener('click', e => autofillMenu(e.currentTarget));
$('#optDate').addEventListener('click', () => $('#btnDate').click());
for (const b of $$('#optShape [data-shape]')) b.addEventListener('click', () => { if (S.poly) finishPoly(); S.shape = b.dataset.shape; if (S.tool !== 'shape') setTool('shape'); else updateOptions(); });
$('#btnImage').addEventListener('click', () => { if (placing('image')) setTool('select'); else if (S.pages.length) $('#imageInput').click(); });
$('#btnDate').addEventListener('click', () => placing('date') ? setTool('select') : startDateStamp());
$('#optSize').addEventListener('change', e => applyStyle('size', +e.target.value));
$('#optFont').addEventListener('change', e => applyStyle('font', e.target.value));
$('#btnUndo').addEventListener('click', undo);
$('#btnRedo').addEventListener('click', redo);
$('#btnOpen').addEventListener('click', openPicker);
$('#btnSave').addEventListener('click', () => savePdf());
$('#btnPrint').addEventListener('click', printPdf);
$('#openInput').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await openFileReplace(f); });
$('#appendInput').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await appendFile(f); });
$('#imageInput').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await startImageFromFile(f); });

const dropHint = $('#dropHint');
viewer.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dropHint.hidden = false; } });
viewer.addEventListener('dragleave', e => { if (!viewer.contains(e.relatedTarget)) dropHint.hidden = true; });
viewer.addEventListener('drop', e => {
  e.preventDefault(); dropHint.hidden = true;
  const files = [...(e.dataTransfer?.files || [])];
  const pdf = files.find(isPdfFile), img = files.find(f => f.type.startsWith('image/'));
  if (pdf) openDropped(pdf); else if (img && S.pages.length) startImageFromFile(img);
});
document.addEventListener('paste', e => {
  if (e.target.closest?.('input, textarea, [contenteditable]')) return;
  const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/'));
  if (f && S.pages.length) { e.preventDefault(); startImageFromFile(f); }
});

// capture phase: these shortcuts must work even while typing in a text box, comment or search field
document.addEventListener('keydown', e => {
  if (modalStack.length || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 's') { e.preventDefault(); e.stopPropagation(); savePdf({ saveAs: e.shiftKey }); }
  else if (k === 'o') { e.preventDefault(); e.stopPropagation(); openPicker(); }
  else if (k === 'f') { e.preventDefault(); e.stopPropagation(); openSearch(); }
  else if (k === 'p' && printFn) { e.preventDefault(); e.stopPropagation(); printPdf(); }
  else if (k === 'c' && e.shiftKey && S.pages.length) { e.preventDefault(); e.stopPropagation(); setCommentsOpen(!commentsOpen); }   // without Inkwell's print, the browser's own runs
}, true);
let lastNudge = { id: null, t: 0 };
document.addEventListener('keydown', e => {
  if (modalStack.length) { if (e.key === 'Escape') { e.preventDefault(); closeModal(modalStack[modalStack.length - 1].m); } return; }
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]')) return;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.shiftKey && (e.key === '+' || e.key === '=' || e.key === '_' || e.key === '-')) { e.preventDefault(); rotateView(e.key === '-' || e.key === '_' ? -90 : 90); return; }
  if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomStep(1); return; }
  if (mod && e.key === '-') { e.preventDefault(); zoomStep(-1); return; }
  if (mod && k === 'w' && native) { e.preventDefault(); requestClose(); return; }
  if (mod && e.shiftKey && k === 'n' && S.pages.length) { e.preventDefault(); runCommand('go-to-page'); return; }
  if (e.key === 'F4' && !mod && !e.altKey) { e.preventDefault(); $('#btnSidebar').click(); return; }
  if (mod && e.key === '0') { e.preventDefault(); setScale(fitScale('page'), 'page'); return; }
  if (mod && e.key === '1') { e.preventDefault(); setScale(fitScale('actual'), 'actual'); return; }
  if (mod && e.key === '2') { e.preventDefault(); setScale(fitScale('width'), 'width'); return; }
  if (mod && k === 'l') { e.preventDefault(); S.present ? exitFullScreen() : enterFullScreen(); return; }
  if (mod && k === 'd' && S.pages.length) { e.preventDefault(); showProperties(); return; }
  if (mod && k === 'k') { e.preventDefault(); showPreferences(); return; }
  if (mod && e.shiftKey && (k === 'v' || k === 'b') && S.pages.length) { e.preventDefault(); readAloud(k === 'b'); return; }
  if (mod && e.shiftKey && k === 'e' && speech.on) { e.preventDefault(); stopReading(); return; }
  if (!mod && !e.altKey && e.key === '?') { e.preventDefault(); showShortcuts(); return; }
  if (mod && k === 'h') { e.preventDefault(); toggleReadMode(); return; }
  if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); e.key === 'ArrowLeft' ? prevView() : nextView(); return; }
  if (S.present && !mod) {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); pageStep(1); return; }
    if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); pageStep(-1); return; }
    if (e.key === 'Escape') { e.preventDefault(); exitFullScreen(); return; }
  }
  if (!mod && !e.altKey && !S.selected && (e.key === 'PageDown' || e.key === 'PageUp') && isPaged()) { e.preventDefault(); pageStep(e.key === 'PageDown' ? 1 : -1); return; }
  if (!mod && !e.altKey && !S.selected && (e.key === 'Home' || e.key === 'End') && S.pages.length) { e.preventDefault(); goToPage(e.key === 'Home' ? 0 : S.pages.length - 1); return; }
  if (mod || e.altKey) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.selected) { e.preventDefault(); deleteAnnot(S.selected.key, S.selected.id); return; }
  if (S.poly && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); if (e.key === 'Enter') finishPoly(); else cancelPoly(); return; }
  if (S.poly && e.key === 'Backspace') { e.preventDefault(); S.poly.pts.pop(); if (!S.poly.pts.length) cancelPoly(); else drawPolyPreview(); return; }
  if (e.key === 'Escape' && document.documentElement.classList.contains('reading')) { toggleReadMode(false); return; }
  if (e.key === 'Escape') { setTool('select'); deselect(); hideSelMenu(); closeFilePop(); return; }
  if (S.selected && e.key.startsWith('Arrow')) {
    e.preventDefault(); const st = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
    const a = selAnnot(); const p = pageByKey(S.selected.key); if (!a || !p) return;
    const na = translateAnnot(a, dx, dy, pageVP(p));
    const now = performance.now();
    if (lastNudge.id === a.id && now - lastNudge.t < 800) {   // a run of nudges is one undo step
      p.annots = p.annots.map(x => x.id === a.id ? na : x); markDirty(); renderOverlays(p);
    } else commitAnnots(p.key, pg => { pg.annots = pg.annots.map(x => x.id === a.id ? na : x); });
    lastNudge = { id: a.id, t: now }; return;
  }
  const map = { e: 'edittext', m: 'measure', z: 'marquee', v: 'select', h: 'hand', t: 'text', u: 'highlight', d: 'draw', r: 'shape', x: 'textbox', k: 'mark', w: 'whiteout', n: 'note' };
  if (map[k] && S.pages.length) { setTool(S.tool === map[k] ? 'select' : map[k]); return; }
  if (k === 's' && S.pages.length) openSignature();
  if (k === 'i' && S.pages.length) openSignature(null, 'initials');
});
// In the installed app's own window a blocked unload can silently keep the window from closing, so the guard is browser-only there.
window.addEventListener('beforeunload', e => { if (S.dirty && !S.isSample && !inApp && !native) { e.preventDefault(); e.returnValue = ''; } });   // the desktop app asks through onCloseRequested

/* ================= desktop app ("Install as app" in the Claude desktop app) ================= */
let inApp = false;
function drawAppIcon() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const rr = (x, y, w, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  // ink-blue tile (the platform uses the icon as drawn, so the rounded corners are ours)
  const bg = g.createLinearGradient(0, 0, 256, 256); bg.addColorStop(0, '#3556D6'); bg.addColorStop(1, '#1A318C');
  rr(8, 8, 240, 240, 54); g.fillStyle = bg; g.fill();
  // a sheet of paper with a folded corner
  g.save(); g.shadowColor = 'rgba(6,14,44,.38)'; g.shadowBlur = 16; g.shadowOffsetY = 6;
  g.beginPath(); g.moveTo(64, 42); g.lineTo(162, 42); g.lineTo(194, 74); g.lineTo(194, 214); g.lineTo(64, 214); g.closePath();
  g.fillStyle = '#FFFFFF'; g.fill(); g.restore();
  g.beginPath(); g.moveTo(162, 42); g.lineTo(162, 74); g.lineTo(194, 74); g.closePath(); g.fillStyle = '#D3DAF2'; g.fill();
  // lines of text, then a signature in ink
  g.fillStyle = '#C8CFE2';
  for (const [y, w] of [[90, 100], [110, 100], [130, 70]]) { rr(82, y, w, 9, 4.5); g.fill(); }
  g.strokeStyle = '#2340B0'; g.lineWidth = 7.5; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(82, 184);
  g.bezierCurveTo(96, 148, 108, 150, 110, 172); g.bezierCurveTo(112, 192, 124, 188, 132, 168);
  g.bezierCurveTo(138, 154, 148, 158, 147, 174); g.bezierCurveTo(146, 186, 160, 184, 176, 170);
  g.stroke();
  return c.toDataURL('image/png');
}
async function setupDesktop() {
  if (typeof window.claude?.use !== 'function') return;
  let desktop = null;
  try { desktop = await window.claude.use('desktop'); } catch { return; }
  if (!desktop) return;
  if (desktop.window) {   // only the installed app's own window gets the full namespace
    inApp = true;
    desktop.app?.dock?.setIcon(drawAppIcon()).catch(e => console.warn('app icon', e));
    // the same options on every load: different ones rebuild the window and reload the page
    desktop.window.setOptions({ minWidth: 380, minHeight: 480 }).catch(e => console.warn('window options', e));
    if (typeof desktop.window.print === 'function') { printFn = () => desktop.window.print(); updatePrintBtn(); }
  }
  const inst = desktop.install;
  if (!inst) return;
  const btn = $('#btnApp'), lbl = btn.querySelector('.lbl');
  const show = state => {
    const canOpen = state === 'installed' && !inApp && typeof inst.open === 'function';
    if (state !== 'available' && !canOpen) { btn.hidden = true; return; }
    btn.dataset.mode = canOpen ? 'open' : 'install';
    lbl.textContent = canOpen ? 'Open in app' : 'Install app';
    btn.title = canOpen ? 'Open the Inkwell desktop app' : 'Install Inkwell as a desktop app';
    btn.setAttribute('aria-label', canOpen ? 'Open in the desktop app' : 'Install as app');
    btn.hidden = false;
  };
  btn.addEventListener('click', async () => {   // both calls need this click
    try {
      if (btn.dataset.mode === 'open') {
        const r = await inst.open();
        if (r === 'unavailable' || r === 'failed') toast("Couldn't open the Inkwell app.", 'error');
      } else {
        const r = await inst.request();
        if (r === 'installed') { toast('Inkwell is installed. You can open it from your apps.'); show('installed'); }
        else if (r === 'failed') toast("Couldn't install the app.", 'error');
        else if (r === 'unavailable') show('unavailable');
      }
    } catch (e) { console.error(e); toast("Couldn't reach the Claude desktop app.", 'error'); }
  });
  try { show(await inst.state()); } catch (e) { console.warn('install state', e); }
}

/* ================= desktop app (Electron): files, menu, closing ================= */
// A file opens in this window while it shows no document of its own, otherwise in a new window.
async function openNativeFiles(files) {
  const list = (files || []).filter(f => f && f.bytes);
  if (!list.length) return;
  let rest = list;
  if (!hasRealDoc()) { const [first, ...others] = list; rest = others; await openDocument(first.bytes, first.name, { fileId: first.fileId }); }
  for (const f of rest) native.openInNewWindow(f.fileId);
}
async function openPicker() {
  if (!native) { $('#openInput').click(); return; }
  try { await openNativeFiles(await native.openDialog()); }
  catch (e) { console.error(e); toast(`Couldn't open the file. ${e?.message || ''}`, 'error'); }
}
async function openDropped(file) {
  if (!native) return openFileReplace(file);
  if (!isPdfFile(file)) { toast(`${file.name} is not a PDF.`, 'error'); return; }
  const fileId = native.fileIdForDrop(file);   // null for a file that is not on disk; it can still be saved with Save As
  if (fileId && hasRealDoc()) { native.openInNewWindow(fileId); return; }
  await openFileReplace(file, fileId);
}
async function openRecent(fileId) {
  try { await openNativeFiles([await native.recent.open(fileId)]); }
  catch { toast('That file is no longer where it was.', 'error'); if (!S.pages.length) showHome(); }
}
async function requestClose() {
  if (!S.dirty || S.isSample) { native.close(); return; }
  const v = await dialog({
    title: `Save changes to ${S.fileName}?`, body: 'If you close without saving, your changes are lost.',
    buttons: [{ label: "Don't save", value: 'discard', danger: true }, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', primary: true }],
  });
  if (v === 'discard') native.close();
  else if (v === 'save' && await savePdf()) native.close();
}
// Commands from the native menu (docs/ARCHITECTURE.md). Features register theirs in COMMANDS as they are added.
const COMMANDS = {
  open: openPicker, save: () => savePdf(), 'save-as': () => savePdf({ saveAs: true }), print: () => printPdf(),
  close: () => native ? requestClose() : null, find: () => openSearch(), undo: () => undo(), redo: () => redo(),
  'zoom-in': () => zoomStep(1), 'zoom-out': () => zoomStep(-1), 'actual-size': () => setScale(fitScale('actual'), 'actual'),
  'layout-single': () => setLayout('single'), 'layout-continuous': () => setLayout('continuous'), 'layout-two': () => setLayout('two'), 'layout-two-continuous': () => setLayout('two-continuous'),
  'cover-page': () => setCover(!S.cover), 'rotate-view-cw': () => rotateView(90), 'rotate-view-ccw': () => rotateView(-90),
  'full-screen': () => S.present ? exitFullScreen() : enterFullScreen(), 'read-mode': () => toggleReadMode(), 'prev-view': () => prevView(), 'next-view': () => nextView(),
  'fit-page': () => setScale(fitScale('page'), 'page'), 'fit-width': () => setScale(fitScale('width'), 'width'),
  'toggle-sidebar': () => $('#btnSidebar').click(), 'first-page': () => goToPage(0), 'last-page': () => goToPage(S.pages.length - 1),
  'prev-page': () => pageStep(-1), 'next-page': () => pageStep(1), 'go-to-page': () => { $('#pageNum').focus(); $('#pageNum').select(); },
  'clear-recent': () => native?.recent.clear().then(() => { if (!S.pages.length) showHome(); }),
  'comments-panel': () => setCommentsOpen(!commentsOpen),
  preferences: () => showPreferences(), 'read-aloud': () => speech.on ? stopReading() : readAloud(false),
  properties: () => showProperties(), 'export-text': () => exportText(), 'export-images': () => exportImages(), 'save-flattened': () => saveFlattened(), shortcuts: () => showShortcuts(), about: () => showAbout(),
  'check-updates': () => openUpdates(),
};
Object.assign(COMMANDS, TOOL_COMMANDS);   // the Pro tools, from the Tools menu and the All tools panel
function runCommand(cmd) {
  if (typeof cmd !== 'string' || modalStack.length) return;
  if (cmd.startsWith('recent:')) { if (native) openRecent(cmd.slice(7)); return; }
  const fn = COMMANDS[cmd];
  if (!fn) { console.warn('unknown command', cmd); return; }
  if (!S.pages.length && !['open', 'close', 'clear-recent', 'preferences', 'shortcuts', 'about', 'check-updates'].includes(cmd)) return;
  if (S.present && cmd !== 'full-screen') exitFullScreen();
  try { const r = fn(); if (r?.catch) r.catch(e => console.error(cmd, e)); } catch (e) { console.error(cmd, e); }
}

/* ================= start ================= */
function showEmpty(msg) {
  syncDocChrome();
  pagesEl.replaceChildren(h('div', { class: 'empty', id: 'emptyState' },
    h('h2', { text: 'Open a PDF' }),
    h('p', { text: msg || 'Read it, fill in its forms, mark it up and sign it. Your files stay in your browser.' }),
    h('button', { class: 'btn primary', type: 'button', onclick: openPicker }, icon('open'), 'Choose a PDF')));
}
async function openSample() {
  try { await openDocument(await makeSample(), 'Equipment loan agreement (sample).pdf', { sample: true }); }
  catch (e) { console.error(e); toast('The sample document could not be generated.', 'error'); }
}
// The desktop app's home screen: open a file, reopen a recent one, or try the sample.
async function showHome() {
  syncDocChrome();
  let recent = [];
  try { recent = await native.recent.list(); } catch (e) { console.warn('recent files', e); }
  const list = h('ul', { class: 'recent', 'aria-label': 'Recent files' }, ...recent.map(r => h('li', {},
    h('button', { class: 'recent-item', type: 'button', title: r.folder, onclick: () => openRecent(r.fileId) },
      icon('file'), h('span', { class: 'recent-name', text: r.name }), h('span', { class: 'recent-folder', text: r.folder })))));
  const logo = h('div', { class: 'home-logo', 'aria-hidden': 'true' }); const mark = $('.brand .logo'); if (mark) logo.append(mark.cloneNode(true));
  pagesEl.replaceChildren(h('div', { class: 'empty home', id: 'emptyState' },
    logo,
    h('h2', { text: 'Inkwell PDF' }),
    h('p', { text: 'Read PDFs, fill in forms, comment, mark up and sign. Everything stays on this computer.' }),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: openPicker }, icon('open'), 'Open a PDF'),
      h('button', { class: 'btn outline', type: 'button', onclick: openSample }, 'Try the sample')),
    recent.length ? h('div', { class: 'recent-wrap' },
      h('div', { class: 'row' }, h('span', { class: 'label', text: 'Recent files' }), h('div', { class: 'spacer' }),
        h('button', { class: 'btn sm', type: 'button', text: 'Clear list', onclick: () => runCommand('clear-recent') })),
      list) : null));
  updateTitle();
}
async function init() {
  applyPrefs();
  setTimeout(askNameOnce, 400);   // after the first document or the home screen is up
  const lay = lsGet('inkwell.layout'); if (['single', 'continuous', 'two', 'two-continuous'].includes(lay)) S.layout = lay;
  S.cover = lsGet('inkwell.cover') === true; if (lsGet('inkwell.fieldHighlight') === false) viewer.classList.add('no-field-hl'); pagesEl.dataset.layout = S.layout; pagesEl.classList.toggle('cover', S.cover && isTwo());
  setSidebar(!narrow());
  updateOptions(); updateUndo(); updateNav();
  if (native) {
    $('#btnSave .lbl').textContent = 'Save'; $('#btnSave').title = 'Save (Ctrl+S). Save As: Ctrl+Shift+S';
    printFn = po => native.printTo({ deviceName: po.deviceName, copies: po.copies }).then(r => r?.ok ? true : Promise.reject(Object.assign(new Error(r?.reason || 'The printer did not accept the job.'), { code: 'EPRINT' }))); updatePrintBtn();
    native.onOpenFiles(files => { openNativeFiles(files); });
    native.onMenu(cmd => runCommand(cmd));
    native.onCloseRequested(() => { requestClose(); });
    let files = [];
    try { files = await native.ready(); } catch (e) { console.error(e); }
    if (files.length) await openNativeFiles(files);
    if (!S.pages.length) await showHome();
    return;
  }
  await openSample();
  if (!S.pages.length) showEmpty();
}
init();
setupDesktop();

// For the tests (test/e2e/suites/88-translate-copy.mjs), which import this module again and so reach the copy's
// abbreviation rules, plain text functions, to check them sentence by sentence (the page itself exports nothing).
export { trAcronymText, trLongFormsIn, trTableAbbr, trNoRepeats, trSpellChoice, trSpellSkip, trSpellWords, trSpellStart, trSpellCollect, trSpellSettle, trSpellStop, trSpellCall };
