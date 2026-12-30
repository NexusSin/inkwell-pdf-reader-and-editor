'use strict';
// Typesetting for translated copies (docs/ARCHITECTURE.md, "Translated copies"). The page works out where each
// translated block of text goes on its page (its box, size, line spacing, alignment, colour, font and turn) and sends
// that here as plain data. This file writes it as HTML, every block placed absolutely, in points, on a page of the
// original's size, and prints it to PDF in a hidden window. Chromium does the shaping, right-to-left lines, line
// breaking in every script and the fallback to a font that has a script's letters, and the PDF it prints has real,
// selectable text with its fonts embedded. The page then draws each printed page over the original one, whose own
// text it has taken out.
//
// Everything in a request comes from a PDF or from the translation engine, so none of it is trusted: numbers are
// checked against ranges, choices against lists and font names against a narrow pattern, and text is escaped, never
// treated as markup. The window has no preload, no JavaScript and no permissions. Its session is its own, in memory:
// it answers one address with the HTML and refuses every other request, and the HTML's CSP allows only its own inline
// styles and fonts from data: URLs.
const { BrowserWindow, session } = require('electron');
const crypto = require('node:crypto');
const { toTrueType } = require('./cff2ttf');

const LANG = /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 ]{0,62}$/;   // a font family the page found installed: letters, digits, spaces
const GENERIC = ['serif', 'sans-serif', 'monospace'];
const ALIGN = ['left', 'right', 'center', 'justify', 'fill'];   // fill: one line, justified to both edges
// A request's limits: per block (spans, text) and per request (the rest). src/app.js keeps its requests within them.
const LIMIT = { pages: 25, blocks: 4000, spans: 400, allSpans: 20000, text: 20000, chars: 2000000, fonts: 64, fontBytes: 16 * 1048576, allFontBytes: 96 * 1048576 };
const QUEUE = 4;   // jobs waiting or running, from all windows; one at a time from each
const ORIGIN = 'app://typeset';
const TIMEOUT = 120000;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'none'";

const bad = () => new Error('Bad typeset request.');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array);
const only = (o, keys) => { if (!isObj(o) || Object.keys(o).some(k => !keys.includes(k))) throw bad(); return o; };
const num = (v, lo, hi) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw bad(); return v; };
const int = (v, lo, hi) => { num(v, lo, hi); if (!Number.isInteger(v)) throw bad(); return v; };
const pick = (v, list) => { if (!list.includes(v)) throw bad(); return v; };

// A font for a block or a run of its words: one of the request's fonts (`face`, the PDF's own font, which is already
// the bold or italic face it needs), else an installed family, then a generic one.
function checkStyle(s, faces) {
  only(s, ['face', 'family', 'generic', 'weight', 'italic', 'color']);
  if (typeof s.family !== 'string' || (s.family && !FAMILY.test(s.family)) || typeof s.italic !== 'boolean' || typeof s.color !== 'string' || !HEX.test(s.color)) throw bad();
  return { face: int(s.face, -1, faces - 1), family: s.family, generic: pick(s.generic, GENERIC), weight: int(s.weight, 100, 900), italic: s.italic, color: s.color.toLowerCase() };
}

// The request as plain, checked data: { lang, pages: [{ w, h, blocks }], fonts: [Uint8Array] }. Throws otherwise.
function check(req) {
  only(req, ['lang', 'pages', 'fonts']);
  if (typeof req.lang !== 'string' || !LANG.test(req.lang)) throw bad();
  if (!Array.isArray(req.fonts) || req.fonts.length > LIMIT.fonts) throw bad();
  let fontBytes = 0;
  const fonts = Array.from(req.fonts, f => {
    only(f, ['bytes']);
    if (!(f.bytes instanceof Uint8Array) || f.bytes.length < 12 || f.bytes.length > LIMIT.fontBytes) throw bad();
    fontBytes += f.bytes.length;
    return f.bytes;
  });
  if (fontBytes > LIMIT.allFontBytes) throw bad();
  if (!Array.isArray(req.pages) || req.pages.length < 1 || req.pages.length > LIMIT.pages) throw bad();
  let blocks = 0, chars = 0, spanCount = 0;
  const pages = Array.from(req.pages, p => {
    only(p, ['w', 'h', 'blocks']);
    if (!Array.isArray(p.blocks) || (blocks += p.blocks.length) > LIMIT.blocks) throw bad();
    const w = num(p.w, 1, 14400), h = num(p.h, 1, 14400);
    return {
      w, h, blocks: Array.from(p.blocks, b => {
        only(b, ['x', 'y', 'w', 'size', 'line', 'align', 'dir', 'rot', 'indent', 'style', 'spans', 'nowrap']);
        if (b.nowrap !== undefined && typeof b.nowrap !== 'boolean') throw bad();
        if (!Array.isArray(b.spans) || !b.spans.length || b.spans.length > LIMIT.spans || (spanCount += b.spans.length) > LIMIT.allSpans) throw bad();
        const style = checkStyle(b.style, fonts.length);
        let text = 0;
        // a span is words, or a box of a set width (w): a label's column, or the room an original formula is drawn in
        const spans = Array.from(b.spans, s => {
          only(s, ['text', 'style', 'w']);
          if (typeof s.text !== 'string' || (!s.text && s.w === undefined) || (text += s.text.length) > LIMIT.text) throw bad();
          return { text: s.text, style: s.style === undefined ? null : checkStyle(s.style, fonts.length), w: s.w === undefined ? null : num(s.w, 0, 3000) };
        });
        if ((chars += text) > LIMIT.chars) throw bad();
        const bw = num(b.w, 0.1, 28800);
        return {
          x: num(b.x, -28800, 28800), y: num(b.y, -28800, 28800), w: bw, size: num(b.size, 0.5, 1600), line: num(b.line, 0.5, 3200),
          align: pick(b.align, ALIGN), dir: pick(b.dir, ['ltr', 'rtl']), rot: num(b.rot, -360, 360), indent: num(b.indent, -bw, bw), style, spans, nowrap: b.nowrap === true,
        };
      }),
    };
  });
  return { lang: req.lang, pages, fonts };
}

// ---------- the HTML ----------

const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// Text as HTML text: control characters out, the five special characters escaped. Nothing else can become markup.
const esc = s => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/[\n\t]/g, ' ').replace(/[&<>"']/g, c => ENT[c]);
const pt = v => `${+v.toFixed(3)}pt`;
// A style attribute's value. Every part of it is a checked number, a word from a list, a colour or a family name of
// letters, digits and spaces, so this changes nothing; it is there so that nothing could ever close the attribute.
const attr = s => s.replace(/[&<>"]/g, c => ENT[c]);

// CJK lines break by the stricter rules (no small kana or closing marks at a line's start); Korean keeps its words whole.
const lineBreak = lang => (/^(ja|zh)/.test(lang) ? 'strict' : 'auto');
const wordBreak = lang => (lang === 'ko' ? 'keep-all' : 'normal');

// The same declarations the page measures with (src/app.js, "translated copy": trFontCss), so the lines break the same.
function fontCss(st) {
  if (st.face >= 0) return `font-family:inkwell-f${st.face},${st.generic};font-weight:400;font-style:normal;font-synthesis:none;color:${st.color}`;
  return `font-family:${st.family ? `'${st.family}',` : ''}${st.generic};font-weight:${st.weight};font-style:${st.italic ? 'italic' : 'normal'};font-synthesis:weight style;color:${st.color}`;
}

function blockHtml(b) {
  // Chromium sets a line's baseline on a whole CSS pixel (0.75 pt), so a block placed at a fraction of one would print up
  // to that much off. The block goes to the whole pixel and a translation carries the rest, which is not rounded.
  const at = v => { const px = v / 0.75, whole = Math.floor(px); return [whole, +(px - whole).toFixed(4)]; };
  const [x, fx] = at(b.x), [y, fy] = at(b.y);
  const css = [`left:${x}px`, `top:${y}px`, `width:${pt(b.w)}`, `font-size:${pt(b.size)}`, `line-height:${pt(b.line)}`,
    b.align === 'fill' ? 'text-align:justify;text-align-last:justify' : `text-align:${b.align}`, `direction:${b.dir}`, `text-indent:${pt(b.indent)}`, fontCss(b.style),
    `transform:translate(${fx}px,${fy}px)${b.rot ? ` rotate(${+b.rot.toFixed(4)}deg)` : ''}`];
  if (b.nowrap) css.push('white-space:nowrap');
  const spans = b.spans.map(s => {
    const box = s.w === null ? [] : ['display:inline-block', `width:${pt(s.w)}`, 'text-indent:0', 'text-align:left', 'text-align-last:auto', 'white-space:nowrap'];
    const style = [...box, ...(s.style ? [fontCss(s.style)] : [])];
    return style.length ? `<span style="${attr(style.join(';'))}">${esc(s.text)}</span>` : esc(s.text);
  }).join('');
  return `<div class="b" style="${attr(css.join(';'))}">${spans}</div>`;
}

function html(spec) {
  const sizes = new Map();   // one named @page rule per page size
  const named = p => { const k = `${pt(p.w)} ${pt(p.h)}`; if (!sizes.has(k)) sizes.set(k, `p${sizes.size}`); return sizes.get(k); };
  const body = spec.pages.map(p => `<section class="pg" style="page:${named(p)};width:${pt(p.w)};height:${pt(p.h)}">${p.blocks.map(blockHtml).join('')}</section>`).join('');
  const faces = spec.fonts.map((f, i) => `@font-face{font-family:inkwell-f${i};src:url(data:font/ttf;base64,${Buffer.from(f).toString('base64')});font-display:block}`).join('');
  const pages = [...sizes].map(([size, name]) => `@page ${name}{size:${size};margin:0}`).join('');
  return `<!DOCTYPE html><html lang="${spec.lang}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + `<style>${faces}${pages}html,body{margin:0;padding:0;background:transparent}`
    + '.pg{position:relative;overflow:hidden;margin:0;break-after:page}.pg:last-child{break-after:auto}'
    + '.b{position:absolute;margin:0;padding:0;white-space:normal;overflow-wrap:break-word;hyphens:manual;text-rendering:geometricPrecision;'
    + 'font-kerning:normal;letter-spacing:0;word-spacing:0;text-transform:none;transform-origin:0 0;print-color-adjust:exact;'
    + `line-break:${lineBreak(spec.lang)};word-break:${wordBreak(spec.lang)}}`
    + `</style></head><body>${body}</body></html>`;
}

// ---------- the hidden window ----------

const jobs = new Map();   // address -> HTML, for the one load each job makes
let ses = null;
function typesetSession() {
  if (ses) return ses;
  ses = session.fromPartition('inkwell-typeset', { cache: false });   // in memory, and shared with nothing
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  // the job's own page, and the fonts inside it; nothing else, whatever the HTML asks for
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !(jobs.has(details.url) || /^data:/.test(details.url)) }));
  ses.protocol.handle('app', request => {
    const body = request.method === 'GET' ? jobs.get(request.url) : undefined;
    if (body === undefined) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Content-Security-Policy': CSP } });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  });
  return ses;
}

const owners = new Map();   // the window that asked -> its job: { win (the hidden window, once it runs), stopped }
let queue = Promise.resolve();

function withTimeout(p, ms, what) {
  let t;
  return Promise.race([p, new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`${what} took too long.`)), ms); })]).finally(() => clearTimeout(t));
}

// Prints a checked request (check()) to PDF: one page for each of its pages, at their sizes. Jobs run one after
// another; a window has one at a time, and only a few wait, so no page can pile work up for the others.
// The fonts of one request with TrueType outlines where they had CFF ones. Each font is converted once (they come back
// batch after batch), and a request gets eight seconds of it in all: past that, fonts go as they came.
const converted = new Map();   // SHA-256 of the font -> the converted font, or null
function trueTypeFonts(fonts) {
  const until = Date.now() + 8000;
  return fonts.map(f => {
    const key = crypto.createHash('sha256').update(f).digest('hex');
    if (!converted.has(key)) {
      if (Date.now() > until) return f;
      converted.set(key, toTrueType(f));
      if (converted.size > 64) converted.delete(converted.keys().next().value);
    }
    return converted.get(key) || f;
  });
}

function render(spec, owner) {
  if (owners.has(owner)) return Promise.reject(new Error('Pages are already being set for this window.'));
  if (owners.size >= QUEUE) return Promise.reject(new Error('Other windows are setting translated pages. Try again in a moment.'));
  const me = { win: null, stopped: false };
  owners.set(owner, me);
  const run = async () => {
    if (me.stopped) throw new Error('Stopped.');   // its window closed while it waited
    const url = `${ORIGIN}/${crypto.randomUUID()}`;
    // fonts with CFF outlines go in with TrueType outlines, so the PDF embeds them as fonts, not as drawings (cff2ttf.js)
    jobs.set(url, html({ ...spec, fonts: trueTypeFonts(spec.fonts) }));
    const win = new BrowserWindow({
      show: false, width: 800, height: 600, paintWhenInitiallyHidden: true,
      webPreferences: {
        session: typesetSession(), javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false, webSecurity: true, allowRunningInsecureContent: false, images: false, webgl: false, plugins: false,
        webviewTag: false, spellcheck: false, navigateOnDragDrop: false, disableDialogs: true, devTools: false, backgroundThrottling: false,
      },
    });
    me.win = win;
    try {
      win.webContents.on('will-navigate', e => e.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await withTimeout(win.loadURL(url), TIMEOUT, 'Laying out the pages');
      jobs.delete(url);
      const pdf = await withTimeout(win.webContents.printToPDF({ printBackground: false, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 },
        displayHeaderFooter: false, generateTaggedPDF: false, generateDocumentOutline: false }), TIMEOUT, 'Printing the pages');
      return new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.byteLength);
    } catch (err) {
      if (win.isDestroyed()) throw new Error('Stopped.');
      throw err;
    } finally {
      jobs.delete(url);
      if (!win.isDestroyed()) win.destroy();
    }
  };
  const job = queue.then(run, run).finally(() => { if (owners.get(owner) === me) owners.delete(owner); });
  queue = job.catch(() => {});
  return job;
}

// Stops the job a window asked for, running or waiting (main.js calls this when that window closes).
function cancel(owner) {
  const me = owners.get(owner);
  if (!me) return;
  me.stopped = true;
  if (me.win && !me.win.isDestroyed()) me.win.destroy();
}

module.exports = { check, html, render, cancel, esc, LIMIT, CSP };
