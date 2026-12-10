// Edit text on a scanned page: the page is an image of printed text (fixtures.mjs, SCAN). Recognising it makes each
// line an outlined, editable line; the edit is saved as new text over a patch of the paper's colour. Also: the outlines
// that show which lines can be edited on a page with text of its own.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { SCAN } from '../fixtures.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const rgbOf = s => (String(s).match(/\d+/g) || []).slice(0, 3).map(Number);

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  // where SCAN's line i is, as fractions of the page: [left, right, baseline, top]
  const frac = i => { const [text, y, size = SCAN.px] = SCAN.lines[i]; return { x0: SCAN.left / SCAN.width, y: y / SCAN.height, top: (y - size * 0.75) / SCAN.height, text }; };

  // outlines on a page with text of its own: one per line
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`T.tool('edittext')`);
  await waitFor(`T.page(0).querySelectorAll('.te-lines .te-line').length > 0`);
  t.ok('ocr: Edit text outlines every line of a page\'s own text', await ev(`T.page(0).querySelectorAll('.te-lines .te-line').length`) === 4, String(await ev(`T.page(0).querySelectorAll('.te-line').length`)));
  await ev(`T.tool('select')`); await sleep(250);
  t.ok('ocr: the outlines go when the tool does', await ev(`document.querySelectorAll('.te-lines').length`) === 0);

  // a title page with a few words of real text and no picture: clicking beside them is not taken for a scan
  await open('app/index.html', { before: desktopBridge({ ready: ['sparse'] }) + PAGE_HELPERS });
  await waitFor(`!!T.page(0)?.querySelector('.cv canvas')`);
  await ev(`T.settle(0)`); await ev(`T.tool('edittext')`);
  await ev(`T.click(0, [0.2, 0.8])`); await sleep(800);
  t.ok('ocr: a page with little text and no picture is not offered recognition', !(await ev(`!!document.querySelector('#cfModal:not([hidden])')`))
    && /Click on a line/.test(await ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' ')`)));

  // a scanned page
  await open('app/index.html', { before: desktopBridge({ ready: ['scan'] }) + PAGE_HELPERS });
  await waitFor(`!!T.page(0)?.querySelector('.cv canvas')`);
  await ev(`localStorage.removeItem('inkwell.ocrLangs')`);
  await ev(`T.settle(0)`);
  await ev(`T.tool('edittext')`);
  const L = frac(2);
  await ev(`T.click(0, [${L.x0 + 0.03}, ${(L.y + L.top) / 2}])`);
  await waitFor(`document.querySelector('#cfModal:not([hidden]) #cfTitle')?.textContent === 'Recognise the text on this page?'`);
  t.ok('ocr: clicking a scanned page offers to recognise its text', true);
  await ev(`document.querySelector('#cfOk').click()`);
  await waitFor(`/Recognising the text/.test(document.querySelector('#status').textContent)`, 10000).then(() => t.ok('ocr: progress shows in the status bar', true), () => t.ok('ocr: progress shows in the status bar', false));
  await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`, 90000);
  const opened = await ev(`(() => { const el = document.querySelector('.t-annot.te-annot.editing'), pg = T.page(0), mask = pg.querySelector('.te-mask');
    return { text: el.textContent, font: parseFloat(el.style.fontSize), color: getComputedStyle(el).color, bg: mask && getComputedStyle(mask).backgroundColor, pageW: pg.getBoundingClientRect().width, outlines: pg.querySelectorAll('.te-lines .te-line').length }; })()`);
  t.ok('ocr: the clicked line opens with its recognised text', opened.text === L.text, JSON.stringify(opened.text));
  t.ok('ocr: every recognised line is outlined', opened.outlines === SCAN.lines.length, String(opened.outlines));
  const pt = opened.font / (opened.pageW / (SCAN.width / SCAN.dpi * 72)), truePt = SCAN.px / SCAN.dpi * 72;
  t.ok('ocr: the size comes from the letters\' height', Math.abs(pt - truePt) / truePt < 0.12, `${pt.toFixed(2)} pt, printed at ${truePt.toFixed(2)} pt`);
  t.ok('ocr: the colour comes from the ink', near(rgbOf(opened.color), SCAN.ink, 40), opened.color);
  t.ok('ocr: the background comes from the paper', near(rgbOf(opened.bg), SCAN.paper, 6), opened.bg);

  // change it to something short, so the end of the old line must be painted over
  await ev(`(() => { const el = document.querySelector('.t-annot.editing'); el.innerText = 'Paid.'; el.blur(); })()`);
  await sleep(150);
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') || window.__native.saves.length === 1`);
  if (await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`)) await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  await waitFor(`window.__native.saves.length === 1`);
  const saved = await ev(`(async () => {
    const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
    const scan = new Uint8Array(await (await fetch('/fixtures/scan.pdf')).arrayBuffer());
    const look = async bytes => {
      const d = await getDocument({ data: bytes.slice() }).promise, pg = await d.getPage(1), vp = pg.getViewport({ scale: ${SCAN.dpi / 72} });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const g = c.getContext('2d'); await pg.render({ canvasContext: g, viewport: vp }).promise;
      const text = (await pg.getTextContent()).items.map(i => i.str).join(' ');
      // the old line's tail, from "within" to its end, and the start of the line, where the new word goes
      const y0 = ${Math.round(L.top * SCAN.height)}, y1 = ${Math.round(L.y * SCAN.height) + 10};
      const box = (x0, x1) => { const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data; let dark = 0, n = 0, off = 0;
        for (let i = 0; i < d.length; i += 4) { n++; const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; if (l < 120) dark++; off = Math.max(off, Math.abs(d[i] - ${SCAN.paper[0]}), Math.abs(d[i + 1] - ${SCAN.paper[1]}), Math.abs(d[i + 2] - ${SCAN.paper[2]})); }
        return { dark: dark / n, off }; };
      const out = { text, tail: box(${SCAN.left + 300}, ${SCAN.left + 650}), head: box(${SCAN.left}, ${SCAN.left + 120}) };
      d.destroy(); return out;
    };
    return { before: await look(scan), after: await look(window.__native.saves[0]) };
  })()`);
  t.ok('ocr: the saved page has the new words as text', /Paid\./.test(saved.after.text) && !/thirty/.test(saved.after.text), saved.after.text);
  t.ok('ocr: the old line\'s pixels are painted over in the paper colour', saved.before.tail.dark > 0.05 && saved.after.tail.dark === 0 && saved.after.tail.off <= 6, JSON.stringify([saved.before.tail, saved.after.tail]));
  t.ok('ocr: the new words are drawn where the line began', saved.after.head.dark > 0.03, JSON.stringify(saved.after.head));

  // undo takes the change back; the recognised lines stay
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`); await sleep(200);
  t.ok('ocr: undo takes the change back', await ev(`T.page(0).querySelectorAll('.te-annot').length`) === 0);
  const L2 = frac(4);
  await ev(`T.click(0, [${L2.x0 + 0.05}, ${(L2.y + L2.top) / 2}])`);
  await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`, 10000);
  t.ok('ocr: another line opens at once, without recognising the page again', await ev(`document.querySelector('.t-annot.editing').textContent`) === L2.text && !(await ev(`!!document.querySelector('#cfModal:not([hidden])')`)));
  await ev(`document.querySelector('.t-annot.editing').blur()`);
  t.ok('ocr: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('ocr: no CSP violations', csp.length === 0, csp.join(' | '));
}
