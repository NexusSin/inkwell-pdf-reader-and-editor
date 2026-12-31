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
  const clickText = (i, needle, dy = 3) => ev(`(async () => {
    const it = (await (${TEXT_OF})(window.__orig)).find(x => x.page === ${i + 1} && x.str.includes(${JSON.stringify(needle)}));
    const pg = T.page(${i}), r = pg.getBoundingClientRect(), W = +pg.dataset.w, H = +pg.dataset.h;
    const fx = (it.x + 6) / W, fy = 1 - (it.y + ${dy}) / H;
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

  // --- longer text wraps at its own size, within the margin (here 72 pt to the mirrored margin at 540 pt), from its
  // baseline down at its line pitch, as a word processor does; text that then runs over what is below it asks whether
  // to shrink it, and is made smaller only when asked (Shrink to fit)
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`(async () => { window.__orig = new Uint8Array(await (await fetch('/fixtures/basic.pdf')).arrayBuffer()); T.page(0).dataset.w = 612; T.page(0).dataset.h = 792; return true; })()`);
  const LONG = 'How vexingly quick daft zebras jump over the sleeping lions, while seven wise owls watch them from the old oak tree and count every leap twice before nightfall.';
  const MID = 'Pack my box with five dozen liquor jugs, then carry the heavy box all the way back home again, slowly.';
  // types into the open paragraph as a person would (an input event per change), and reports the editor's size, lines and extent
  const typeLive = text => ev(`(() => { const el = document.querySelector('.t-annot.editing'), pg = T.page(0).getBoundingClientRect(); el.innerText = ${JSON.stringify(text)}; el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const r = el.getBoundingClientRect(), k = pg.width / 612;
    return { size: parseFloat(el.style.fontSize) / k, lines: Math.round(r.height / (parseFloat(el.style.fontSize) * 1.2)), right: (r.right - pg.left) / k, align: el.dataset.align, over: el.classList.contains('te-over') }; })()`);
  const edit = async (needle, text, answer = null, dy = 3) => {
    await ev(`T.tool('edittext')`); await clickText(0, needle, dy);
    await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
    const live = await typeLive(text);
    // the paragraph is finished as when focus leaves it (headless Chrome's page has no focus to lose, so blur() fires nothing)
    await ev(`document.querySelectorAll('#toasts .toast').forEach(x => x.remove()); document.querySelector('.t-annot.editing').dispatchEvent(new FocusEvent('blur')); true`); await sleep(600);
    const dialog = await ev(`document.querySelector('.modal:not([hidden]) [role=dialog]')?.innerText || ''`);
    if (dialog && answer) { await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === ${JSON.stringify(answer)}).click()`); await sleep(300); }
    return { ...live, dialog, toast: await ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' ')`) };
  };
  const short = await edit('quick brown fox', 'Short.');
  t.ok('edit text (fit): short text keeps its size while typing, and asks nothing', Math.abs(short.size - 13) < 0.05 && short.lines === 1 && !short.dialog && short.align === 'left', JSON.stringify(short));
  const mid = await edit('Pack my box', MID, 'Keep its size');
  t.ok('edit text (fit): a little too long wraps at its own size within the margin, and shows that it runs over', Math.abs(mid.size - 13) < 0.05 && mid.lines === 2 && mid.right <= 541 && mid.over, JSON.stringify(mid));
  t.ok('edit text (fit): ...and asks before making it smaller: Shrink to fit, or keep its size', /runs over/.test(mid.dialog) && /Shrink to fit/.test(mid.dialog) && /Keep its size/.test(mid.dialog), mid.dialog);
  // (clicked low on its line: the paragraph above now runs over the top of it)
  const long = await edit('How vexingly', LONG, 'Keep its size', -2);
  t.ok('edit text (fit): far too long wraps at its own size within the margin', Math.abs(long.size - 13) < 0.05 && long.lines >= 2 && long.right <= 541, JSON.stringify(long));
  // letters the standard fonts lack: set in an installed font that has them (Liberation Sans for Helvetica); the
  // 22 pt title runs over the lines below it, and Shrink to fit makes it smaller
  const CYR = 'Съешь же ещё этих мягких французских булок, да выпей же чаю. Широкая электрификация южных губерний даст мощный толчок подъёму сельского хозяйства.';
  const cyr = await edit('Basic document', CYR, 'Shrink to fit');
  t.ok('edit text (fit): text running over what is below asks, and Shrink to fit makes it smaller', /runs over/.test(cyr.dialog) && /set at \d+% of its size/.test(cyr.toast), JSON.stringify(cyr));
  const shown = await ev(`[...T.page(0).querySelectorAll('.te-svg')].map(x => x.querySelectorAll('text').length)`);
  t.ok('edit text (fit): once typed, the page shows each paragraph\'s lines', shown.length === 4 && shown.includes(1) && shown.includes(mid.lines) && shown.includes(long.lines), JSON.stringify({ shown, mid: mid.lines, long: long.lines }));
  await saveOnce(1);
  const fitB64 = await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`);
  writeFileSync(join(ROOT, 'test/e2e/out/edittext-fit.pdf'), Buffer.from(fitB64, 'base64'));
  const fit = (await ev(`(${TEXT_OF})(window.__native.saves[0])`)).filter(x => x.page === 1);
  t.ok('edit text (fit): every line of the saved page stays inside the margin', fit.every(x => x.x + x.w <= 540.5), JSON.stringify(fit.map(x => [x.str.slice(0, 12), x.x, x.w])));
  const sh = fit.find(x => x.str === 'Short.');
  t.ok('edit text (fit): short text is saved at its own size, in its place', sh && sh.size === 13 && Math.abs(sh.x - 72) < 0.6 && Math.abs(sh.y - 642) < 0.6, JSON.stringify(sh));
  const md = fit.filter(x => x.y <= 620.5 && x.y > 600).sort((a, c) => c.y - a.y);
  t.ok('edit text (fit): a little too long is saved at its own size on two lines, the first on its own baseline, the next one pitch below', md.length === 2 && md.every(x => x.size === 13) && Math.abs(md[0].y - 620) < 0.6 && Math.abs(md[1].y - (620 - 15.6)) < 0.6 && md.map(x => x.str).join(' ') === MID, JSON.stringify(md));
  const lg = fit.filter(x => x.y <= 598.5 && x.y > 450).sort((a, c) => c.y - a.y);
  t.ok('edit text (fit): far too long is saved wrapped at its own size, every word kept, from the old baseline down', lg.length === long.lines && lg.map(x => x.str).join(' ') === LONG && Math.abs(lg[0].y - 598) < 0.6 && lg.every(x => Math.abs(x.x - 72) < 0.6 && x.size === 13), JSON.stringify(lg));
  t.ok('edit text (fit): the wrapped lines are evenly spaced at the paragraph\'s pitch', lg.slice(1).every((x, i) => Math.abs(lg[i].y - x.y - 15.6) < 0.3), JSON.stringify(lg.map(x => x.y)));
  const cy = fit.filter(x => /[а-я]/i.test(x.str));
  t.ok('edit text (fit): the shrunk title is saved smaller, every word kept, above the next line', cy.length >= 2 && cy.every(x => x.size < 22 && x.y > 652) && cy.map(x => x.str).join(' ') === CYR, JSON.stringify(cy));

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
  const opened = await ev(`(() => { const el = document.querySelector('.t-annot.editing'), bold = [...el.querySelectorAll('span')].find(x => x.textContent.includes('120')); return { text: el.innerText, weight: bold && getComputedStyle(bold).fontWeight, family: bold && getComputedStyle(bold).fontFamily }; })()`);
  t.ok('edit text: the line opens whole, its bold amount in bold', opened.text === 'Invoice total: 120 EUR due by 15 January.' && (+opened.weight >= 600 || /inkwell/.test(opened.family)), JSON.stringify(opened));
  // the amount changed where it is, as a person types over it: the other words keep their looks
  await ev(`(() => { const el = document.querySelector('.t-annot.editing'), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (n.data.includes('120')) n.data = n.data.replace('120', '150'); el.dispatchEvent(new InputEvent('input', { bubbles: true })); el.dispatchEvent(new FocusEvent('blur')); return true; })()`);
  await sleep(600);
  await saveOnce(1);
  const cAfter = await ev(`(${TEXT_OF})(window.__native.saves[0])`);
  const b64 = await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`);
  writeFileSync(join(ROOT, 'test/e2e/out/edittext-chrome.pdf'), Buffer.from(b64, 'base64'));
  const line = cAfter.filter(x => x.page === 1).map(x => x.str).join(' ');
  t.ok('edit text: the amount changed in a Chrome-printed PDF', /150 EUR/.test(line) && !/120 EUR/.test(line), line);
  t.ok('edit text: the rest of that line is still there', /Invoice total:/.test(line) && /due by 15 January\./.test(line) && /Thank you for your business\./.test(line), line);
  const fonts = await ev(`(async () => { const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs'); const d = await getDocument({ data: window.__native.saves[0].slice() }).promise, pg = await d.getPage(1); await pg.getOperatorList();
    const out = (await pg.getTextContent()).items.filter(it => it.str.trim()).map(it => [it.str, pg.commonObjs.get(it.fontName)?.name || '']); d.destroy(); return out; })()`);
  const amount = fonts.find(([s]) => /150/.test(s)), total = fonts.find(([s]) => /Invoice total/.test(s));
  t.ok('edit text: the bold amount is drawn in the bold font of the line, the rest in its regular font', amount && /Bold/i.test(amount[1]) && total && !/Bold/i.test(total[1]), JSON.stringify(fonts));
  const due0 = cBefore.find(x => /due by/.test(x.str)), due1 = cAfter.find(x => /due by/.test(x.str));
  t.ok('edit text: the words after the change did not move', due0 && due1 && Math.abs(due0.x - due1.x) < 0.3 && Math.abs(due0.y - due1.y) < 0.3, JSON.stringify([due0, due1]));
  // --- a page a word processor set (LibreOffice, test/e2e/word/cover-en.fodt): each line keeps how it sits in its row,
  // its font and its size, as in a word processor; and Undo puts the page back as it was
  await open('app/index.html', { before: desktopBridge({ ready: ['cover-en'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`(async () => { window.__orig = new Uint8Array(await (await fetch('/fixtures/cover-en.pdf')).arrayBuffer()); T.page(0).dataset.w = 595.304; T.page(0).dataset.h = 841.89; return true; })()`);
  const fontsOf = bytes => ev(`(async () => { const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs'); const d = await getDocument({ data: ${bytes}.slice() }).promise, pg = await d.getPage(1); await pg.getOperatorList();
    const out = (await pg.getTextContent()).items.filter(it => it.str.trim()).map(it => ({ s: it.str, x: +it.transform[4].toFixed(2), y: +it.transform[5].toFixed(2), w: +it.width.toFixed(2), z: +Math.hypot(it.transform[2], it.transform[3]).toFixed(2), f: (pg.commonObjs.get(it.fontName)?.name || '').replace(/^[A-Z]{6}\\+/, '') })); d.destroy(); return out; })()`);
  const W0 = await fontsOf('window.__orig');
  const edit2 = async (needle, change) => {
    await ev(`T.tool('edittext')`);
    await ev(`(async () => { const it = (await (${TEXT_OF})(window.__orig)).find(x => x.page === 1 && x.str.includes(${JSON.stringify(needle)})); T.click(0, [(it.x + 6) / 595.304, 1 - (it.y + 3) / 841.89]); return true; })()`);
    await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
    const info = await ev(`({ align: document.querySelector('.t-annot.editing').dataset.align, badge: document.querySelector('.te-align')?.textContent || '' })`);
    await ev(`(() => { const el = document.querySelector('.t-annot.editing'), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) n.data = n.data.replace(${JSON.stringify(change[0])}, ${JSON.stringify(change[1])}); el.dispatchEvent(new InputEvent('input', { bubbles: true })); el.dispatchEvent(new FocusEvent('blur')); return true; })()`);
    await sleep(700);
    if (await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`)) await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Keep its size').click()`);
    return info;
  };
  const title = await edit2('Theme of the Diploma', ['Theme of the Diploma', 'Thesis']);
  t.ok('edit text (word processor): a centred title opens centred, and says so', title.align === 'center' && /Centred/.test(title.badge), JSON.stringify(title));
  const right = await edit2('Academic year', ['2023 – 2024', '2024 – 2025']);
  t.ok('edit text (word processor): a line set to the right opens set to the right', right.align === 'right', JSON.stringify(right));
  const just = await edit2('This report describes', ['simple rule', 'simple and cheap rule']);
  t.ok('edit text (word processor): a justified paragraph opens justified', just.align === 'justify', JSON.stringify(just));
  const ind = await edit2('A paragraph with a first-line indent', ['several lines', 'a few lines']);
  await ev(`T.tool('select')`);
  await saveOnce(1);
  const W1 = await fontsOf('window.__native.saves[0]');
  const o = W0.find(x => x.s.includes('Theme of the Diploma')), n = W1.find(x => x.s === 'Thesis');
  t.ok('edit text (word processor): the new title is centred on the same axis, in the same font and size', o && n && Math.abs((o.x + o.w / 2) - (n.x + n.w / 2)) < 0.5 && n.f === o.f && n.z === o.z && Math.abs(n.y - o.y) < 0.1, JSON.stringify({ o, n }));
  const ro = W0.find(x => x.s.includes('Academic year')), rn = W1.find(x => x.s.includes('2024 – 2025'));
  t.ok('edit text (word processor): the line set to the right keeps its right edge', ro && rn && Math.abs((ro.x + ro.w) - (rn.x + rn.w)) < 0.5 && rn.f === ro.f, JSON.stringify({ ro, rn }));
  // the justified paragraph: every line but the last ends at the same right edge, and starts at the same left edge
  const lines = (list, from, to) => [...list.filter(x => x.y <= from + 0.1 && x.y > to).reduce((m, x) => m.set(x.y, [...(m.get(x.y) || []), x]), new Map()).values()].map(ws => ({ x0: Math.min(...ws.map(w => w.x)), x1: Math.max(...ws.map(w => w.x + w.w)), y: ws[0].y })).sort((a, c) => c.y - a.y);
  const jo = W0.find(x => x.s.includes('This report describes')), io = W0.find(x => x.s.includes('A paragraph with a first-line'));
  const jl = lines(W1, jo.y, io.y + 5), right0 = Math.max(...lines(W0, jo.y, io.y + 5).map(l => l.x1));
  t.ok('edit text (word processor): the justified paragraph is justified again: its lines end at the margin, but the last', jl.length >= 2 && jl.slice(0, -1).every(l => Math.abs(l.x1 - right0) < 0.6 && Math.abs(l.x0 - jl[0].x0) < 0.6) && jl.at(-1).x1 < right0 - 5, JSON.stringify({ jl, right0 }));
  const il0 = lines(W0, io.y, io.y - 200), il1 = lines(W1, io.y, io.y - 200);
  t.ok('edit text (word processor): the indented paragraph keeps its first-line indent and its left edge', ind.align === 'justify' && il1.length >= 2 && Math.abs(il1[0].x0 - il0[0].x0) < 0.6 && Math.abs(il1[1].x0 - il0[1].x0) < 0.6, JSON.stringify({ il0, il1 }));
  t.ok('edit text (word processor): the edited words keep the original fonts', W1.filter(x => /Thesis|2024|cheap|a few/.test(x.s)).every(x => !/Helvetica|Times-Roman|Times-Bold/.test(x.f)), JSON.stringify(W1.map(x => x.f)));
  // Undo takes the last change back, exactly
  const svgs = await ev(`T.page(0).querySelectorAll('.te-svg').length`);
  await ev(`document.querySelector('#btnUndo').click()`); await sleep(300);
  t.ok('edit text (word processor): Undo takes the last change back', (await ev(`T.page(0).querySelectorAll('.te-svg').length`)) === svgs - 1, String(svgs));

  t.ok('edit text: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('edit text: no CSP violations', csp.length === 0, csp.join(' | '));
}
