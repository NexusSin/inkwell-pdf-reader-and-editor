// Editing the document's own text: the old words leave the page content, the new ones are drawn in their place, and
// the text around them does not move. Checked on a pdf-lib file (standard font, no widths) and a Chrome-printed one
// (embedded subset fonts, 2-byte codes, flipped coordinates, several runs on one line). Longer text keeps to the room
// its line had, made smaller or wrapped, the same on screen and in the saved file.
import { desktopBridge } from '../mocks.mjs';
import { sleep, ROOT } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { writeFileSync } from 'node:fs';
import { PDFDocument, PDFRawStream, PDFName, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { join } from 'node:path';

export const TEXT_OF = `async (bytes) => {
  const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
  const d = await getDocument({ data: bytes.slice() }).promise, out = [];
  for (let n = 1; n <= d.numPages; n++) for (const it of (await (await d.getPage(n)).getTextContent()).items) if (it.str.trim()) out.push({ page: n, str: it.str, x: +it.transform[4].toFixed(1), y: +it.transform[5].toFixed(1), w: +it.width.toFixed(1), size: +Math.hypot(it.transform[2], it.transform[3]).toFixed(2) });
  d.destroy(); return out;
}`;

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const saveOnce = async n => {
    await ev(`document.querySelector('#btnSave').click()`);
    await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') || window.__native.saves.length === ${n}`);
    if (await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`)) await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
    await waitFor(`window.__native.saves.length === ${n} || !!document.querySelector('#toasts .toast.error')`);
    const err = await ev(`document.querySelector('#toasts .toast.error')?.textContent || ''`); if (err) throw new Error(err);
  };
  const typeAndFinish = text => ev(`(() => { const el = document.querySelector('.t-annot.editing'); el.innerText = ${JSON.stringify(text)}; el.blur(); })()`);
  // clicks the line holding `needle` on page i, found through pdf.js in the page
  const clickText = (i, needle) => ev(`(async () => {
    const it = (await (${TEXT_OF})(window.__orig)).find(x => x.page === ${i + 1} && x.str.includes(${JSON.stringify(needle)}));
    const pg = T.page(${i}), r = pg.getBoundingClientRect(), W = +pg.dataset.w, H = +pg.dataset.h;
    const fx = (it.x + 6) / W, fy = 1 - (it.y + 3) / H;
    T.click(${i}, [fx, fy]); return true;
  })()`);

  // --- a pdf-lib document
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`(async () => { window.__orig = new Uint8Array(await (await fetch('/fixtures/basic.pdf')).arrayBuffer()); T.page(0).dataset.w = 612; T.page(0).dataset.h = 792; return true; })()`);
  const before = await ev(`(${TEXT_OF})(window.__orig)`);
  await ev(`T.tool('edittext')`);
  await clickText(0, 'quick brown fox');
  await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
  t.ok('edit text: clicking a line opens it for editing with its text', await ev(`document.querySelector('.t-annot.editing').textContent`) === 'The quick brown fox jumps over the lazy dog.');
  await typeAndFinish('The quick green fox jumps over the lazy dog!');
  await sleep(150);
  await saveOnce(1);
  let after = await ev(`(${TEXT_OF})(window.__native.saves[0])`);
  // the old words must be gone from the file itself, not just from the page: no stream may still hold them
  const raw = Buffer.from(await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`), 'base64');
  const lib = await PDFDocument.load(raw);
  // pages 2 and 3 of this fixture carry the same sentence, so their own content streams are expected to keep it
  const others = new Set();
  for (const pg of lib.getPages().slice(1)) { const c = pg.node.get(PDFName.of('Contents')); for (const r of c instanceof PDFArray ? c.asArray() : [c]) others.add(String(r)); }
  const leftovers = lib.context.enumerateIndirectObjects().filter(([ref, o]) => o instanceof PDFRawStream && !others.has(ref.toString())).map(([ref, o]) => { try { return [ref.toString(), Buffer.from(decodePDFRawStream(o).decode()).toString('latin1').toLowerCase()]; } catch { return [ref.toString(), '']; } }).filter(([, txt]) => txt.includes('62726f776e') || txt.includes('brown'));
  t.ok('edit text: no stream in the saved file still holds the old words', leftovers.length === 0, leftovers.map(([r]) => r).join(', '));
  const p1 = after.filter(x => x.page === 1).map(x => x.str).join(' | ');
  t.ok('edit text: the old words are gone from the saved file', !/brown/.test(p1), p1);
  t.ok('edit text: the new words are in the saved file', /The quick green fox jumps over the lazy dog!/.test(p1), p1);
  const pack0 = before.find(x => x.str.startsWith('Pack my box')), pack1 = after.find(x => x.str.startsWith('Pack my box'));
  const green = after.find(x => x.str.includes('green fox')), brown0 = before.find(x => x.str.includes('brown fox'));
  t.ok('edit text: the next line did not move', pack1 && pack1.x === pack0.x && pack1.y === pack0.y, JSON.stringify([pack0, pack1]));
  t.ok('edit text: the new line starts where the old one did', green && Math.abs(green.x - brown0.x) < 0.6 && Math.abs(green.y - brown0.y) < 0.6, JSON.stringify([brown0, green]));
  t.ok('edit text: other pages are untouched', after.filter(x => x.page === 2).map(x => x.str).join('|') === before.filter(x => x.page === 2).map(x => x.str).join('|'));

  // emptying a line removes it
  await ev(`T.tool('edittext')`);
  await clickText(0, 'Pack my box');
  await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
  await typeAndFinish(''); await sleep(150);
  await saveOnce(2);
  after = await ev(`(${TEXT_OF})(window.__native.saves[1])`);
  t.ok('edit text: an emptied line is removed', !after.some(x => x.page === 1 && /Pack my box/.test(x.str)) && after.some(x => /How vexingly/.test(x.str)));

  // --- longer text keeps to the room its line had (here 72 pt to the mirrored margin at 540 pt, on a 612 pt page):
  // a little too long is made smaller, far too long is also wrapped onto lines below, and short text keeps its size
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`(async () => { window.__orig = new Uint8Array(await (await fetch('/fixtures/basic.pdf')).arrayBuffer()); T.page(0).dataset.w = 612; T.page(0).dataset.h = 792; return true; })()`);
  const LONG = 'How vexingly quick daft zebras jump over the sleeping lions, while seven wise owls watch them from the old oak tree and count every leap twice before nightfall.';
  const MID = 'Pack my box with five dozen liquor jugs, then carry the heavy box all the way back home again.';
  // types into the open line as a person would (an input event per change), and reports the editor's size and extent
  const typeLive = text => ev(`(() => { const el = document.querySelector('.t-annot.editing'), pg = T.page(0).getBoundingClientRect(); el.innerText = ${JSON.stringify(text)}; el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const r = el.getBoundingClientRect(), k = pg.width / 612;
    return { size: parseFloat(el.style.fontSize) / k, lines: Math.round(r.height / (parseFloat(el.style.fontSize) * 1.2)), right: (r.right - pg.left) / k }; })()`);
  const edit = async (needle, text) => {
    await ev(`T.tool('edittext')`); await clickText(0, needle);
    await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
    const live = await typeLive(text);
    // the line is finished as when focus leaves it (headless Chrome's page has no focus to lose, so blur() fires nothing)
    await ev(`document.querySelectorAll('#toasts .toast').forEach(x => x.remove()); document.querySelector('.t-annot.editing').dispatchEvent(new FocusEvent('blur')); true`); await sleep(150);
    return { ...live, toast: await ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' ')`) };
  };
  const short = await edit('quick brown fox', 'Short.');
  t.ok('edit text (fit): short text keeps its size while typing', Math.abs(short.size - 13) < 0.05 && short.lines === 1, JSON.stringify(short));
  const mid = await edit('Pack my box', MID);
  t.ok('edit text (fit): a little too long is made smaller while typing, on one line within the margin', mid.size < 12.9 && mid.size > 9.1 && mid.lines === 1 && mid.right <= 541, JSON.stringify(mid));
  t.ok('edit text (fit): made smaller, not wrapped, so no wrap warning', !/wraps/.test(mid.toast), mid.toast);
  const long = await edit('How vexingly', LONG);
  t.ok('edit text (fit): far too long is wrapped at 70% of its size while typing, within the margin', Math.abs(long.size - 9.1) < 0.05 && long.lines >= 2 && long.right <= 541, JSON.stringify(long));
  t.ok('edit text (fit): a toast says the text wrapped and may cover what follows', /wraps onto the lines below/.test(long.toast) && /Shorten it/.test(long.toast), long.toast);
  // letters the standard fonts lack: the line becomes a picture, laid out the same way (the 22 pt title, wrapped at 15.4 pt)
  const CYR = 'Съешь же ещё этих мягких французских булок, да выпей же чаю. Широкая электрификация южных губерний даст мощный толчок подъёму сельского хозяйства.';
  const cyr = await edit('Basic document', CYR);
  t.ok('edit text (fit): text the standard fonts cannot draw is fitted the same way while typing', Math.abs(cyr.size - 15.4) < 0.05 && cyr.lines >= 2 && cyr.right <= 541, JSON.stringify(cyr));
  const shown = await ev(`[...T.page(0).querySelectorAll('.te-annot')].map(x => x.textContent.split('\\n').length)`);
  t.ok('edit text (fit): once typed, the page shows the same line breaks', JSON.stringify(shown.sort((x, y) => x - y)) === JSON.stringify([1, 1, long.lines, cyr.lines].sort((x, y) => x - y)), JSON.stringify(shown));
  await saveOnce(1);
  const fitB64 = await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`);
  writeFileSync(join(ROOT, 'test/e2e/out/edittext-fit.pdf'), Buffer.from(fitB64, 'base64'));
  const fit = (await ev(`(${TEXT_OF})(window.__native.saves[0])`)).filter(x => x.page === 1);
  t.ok('edit text (fit): every line of the saved page stays inside the page width', fit.every(x => x.x + x.w <= 612), JSON.stringify(fit.map(x => [x.str.slice(0, 12), x.x, x.w])));
  const sh = fit.find(x => x.str === 'Short.');
  t.ok('edit text (fit): short text is saved at its own size, in its place', sh && sh.size === 13 && Math.abs(sh.x - 72) < 0.6 && Math.abs(sh.y - 642) < 0.6, JSON.stringify(sh));
  const md = fit.filter(x => x.str.startsWith('Pack my box'));
  t.ok('edit text (fit): a little too long is saved smaller, on one line on its own baseline, within the margin', md.length === 1 && md[0].str === MID && md[0].size < 12.9 && md[0].size > 9.1 && Math.abs(md[0].y - 620) < 0.6 && md[0].x + md[0].w <= 540.5, JSON.stringify(md));
  const lg = fit.filter(x => x.y < 598.6 && x.y > 400).sort((a, c) => c.y - a.y);
  t.ok('edit text (fit): far too long is saved wrapped, every word kept, from the old baseline down', lg.length === long.lines && lg.map(x => x.str).join(' ') === LONG && Math.abs(lg[0].y - 598) < 0.6 && lg.every(x => Math.abs(x.x - 72) < 0.6 && x.size === 9.1), JSON.stringify(lg));
  t.ok('edit text (fit): the wrapped lines stay within the margin', lg.every(x => x.x + x.w <= 540.5), JSON.stringify(lg.map(x => x.x + x.w)));
  t.ok('edit text (fit): the wrapped lines are evenly spaced at 1.2 times their size', lg.slice(1).every((x, i) => Math.abs(lg[i].y - x.y - 9.1 * 1.2) < 0.3), JSON.stringify(lg.map(x => x.y)));
  // the picture of the title: on the saved page nothing is drawn past the margin, and its second line is under the first
  const ink = await ev(`(async () => {
    const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
    const d = await getDocument({ data: window.__native.saves[0].slice() }).promise, pg = await d.getPage(1), k = 2, vp = pg.getViewport({ scale: k });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d'); await pg.render({ canvasContext: g, viewport: vp }).promise;
    const dark = (x0, y0, x1, y1) => { const px = g.getImageData(x0 * k, (792 - y1) * k, (x1 - x0) * k, (y1 - y0) * k).data; let n = 0;
      for (let i = 0; i < px.length; i += 4) if (0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2] < 120) n++; return n; };
    const out = { margin: dark(541, 0, 612, 792), second: dark(72, 672, 400, 683) }; d.destroy(); return out;
  })()`);
  t.ok('edit text (fit): a line drawn as a picture keeps within the margin and wraps below', ink.margin === 0 && ink.second > 50, JSON.stringify(ink));

  // --- a Chrome-printed document: change the bold amount in the middle of a line
  await b.send('Page.navigate', { url: 'about:blank' }); await sleep(300);
  await ev(`document.write('<html><body style="font-family:Arial,sans-serif;font-size:14px;margin:40px"><h1>Invoice 2026-118</h1><p>Invoice total: <b>120 EUR</b> due by 15 January.</p><p style="font-family:Times New Roman,serif">Thank you for your business.</p></body></html>'); document.close(); true`); await sleep(400);
  const pdf = await b.send('Page.printToPDF', { printBackground: true, paperWidth: 8.5, paperHeight: 11 });
  writeFileSync(join(ROOT, 'test/e2e/fixtures/chrome.pdf'), Buffer.from(pdf.data, 'base64'));
  await open('app/index.html', { before: desktopBridge({ ready: ['chrome'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`(async () => { window.__orig = new Uint8Array(await (await fetch('/fixtures/chrome.pdf')).arrayBuffer()); T.page(0).dataset.w = 612; T.page(0).dataset.h = 792; return true; })()`);
  const cBefore = await ev(`(${TEXT_OF})(window.__orig)`);
  await ev(`T.tool('edittext')`);
  await clickText(0, '120 EUR');
  await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
  const opened = await ev(`(() => { const el = document.querySelector('.t-annot.editing'); return { text: el.textContent, weight: getComputedStyle(el).fontWeight }; })()`);
  t.ok('edit text: a bold run opens on its own, in bold', opened.text === '120 EUR' && +opened.weight >= 600, JSON.stringify(opened));
  await typeAndFinish('150 EUR'); await sleep(150);
  await saveOnce(1);
  const cAfter = await ev(`(${TEXT_OF})(window.__native.saves[0])`);
  const b64 = await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`);
  writeFileSync(join(ROOT, 'test/e2e/out/edittext-chrome.pdf'), Buffer.from(b64, 'base64'));
  const line = cAfter.filter(x => x.page === 1).map(x => x.str).join(' ');
  t.ok('edit text: the amount changed in a Chrome-printed PDF', /150 EUR/.test(line) && !/120 EUR/.test(line), line);
  t.ok('edit text: the rest of that line is still there', /Invoice total:/.test(line) && /due by 15 January\./.test(line) && /Thank you for your business\./.test(line), line);
  const due0 = cBefore.find(x => /due by/.test(x.str)), due1 = cAfter.find(x => /due by/.test(x.str));
  t.ok('edit text: the words after the change did not move', due0 && due1 && Math.abs(due0.x - due1.x) < 0.3 && Math.abs(due0.y - due1.y) < 0.3, JSON.stringify([due0, due1]));
  t.ok('edit text: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('edit text: no CSP violations', csp.length === 0, csp.join(' | '));
}
