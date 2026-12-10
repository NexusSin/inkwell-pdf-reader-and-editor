// Editing the document's own text: the old words leave the page content, the new ones are drawn in their place, and
// the text around them does not move. Checked on a pdf-lib file (standard font, no widths) and a Chrome-printed one
// (embedded subset fonts, 2-byte codes, flipped coordinates, several runs on one line).
import { desktopBridge } from '../mocks.mjs';
import { sleep, ROOT } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { writeFileSync } from 'node:fs';
import { PDFDocument, PDFRawStream, PDFName, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { join } from 'node:path';

export const TEXT_OF = `async (bytes) => {
  const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
  const d = await getDocument({ data: bytes.slice() }).promise, out = [];
  for (let n = 1; n <= d.numPages; n++) for (const it of (await (await d.getPage(n)).getTextContent()).items) if (it.str.trim()) out.push({ page: n, str: it.str, x: +it.transform[4].toFixed(1), y: +it.transform[5].toFixed(1) });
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
