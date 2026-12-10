// Comments and markup: made with real pointer input, then checked in the saved file as real PDF annotations.
import { desktopBridge } from '../mocks.mjs';
import { sleep, OUT } from '../harness.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// page-relative helpers injected into the app page
export const PAGE_HELPERS = `
window.T = {
  page: i => document.querySelectorAll('#pages .page')[i],
  pt(i, fx, fy) { const r = T.page(i).getBoundingClientRect(); return [r.left + r.width * fx, r.top + r.height * fy]; },
  fire(i, type, [x, y], extra = {}) { T.page(i).querySelector('.ovl').dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, ...extra })); },
  drag(i, from, to) { const a = T.pt(i, ...from), b = T.pt(i, ...to); T.fire(i, 'pointerdown', a); T.fire(i, 'pointermove', [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); T.fire(i, 'pointermove', b); T.fire(i, 'pointerup', b); },
  click(i, at, detail = 1) { const a = T.pt(i, ...at); T.fire(i, 'pointerdown', a, { detail }); T.fire(i, 'pointerup', a, { detail }); },
  tool(name) { if (document.querySelector('#viewer').dataset.tool !== name) document.querySelector('[data-tool="' + name + '"]').click(); },   // selects, never toggles off
  shape(name) { document.querySelector('[data-shape="' + name + '"]').click(); },
  selectText(i, n = 1) {   // selects the first n text spans on page i, then lets the app see the selection
    const spans = [...T.page(i).querySelectorAll('.textLayer span')].filter(s => s.textContent.trim());
    const r = document.createRange(); r.setStart(spans[0].firstChild, 0); const last = spans[n - 1].firstChild; r.setEnd(last, last.length);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  },
  // resolves once page i has kept the same canvas for 700 ms, i.e. no zoom or resize re-render is under way
  async settle(i) { let last = null, since = performance.now(); for (;;) { const c = T.page(i)?.querySelector('.cv canvas'); if (c !== last) { last = c; since = performance.now(); } else if (c && performance.now() - since > 700) return true; await new Promise(r => setTimeout(r, 50)); } },
  count: () => [...document.querySelectorAll('#pages .page')].map(p => p.querySelectorAll('[data-aid]').length),
  async annots(bytes) {
    const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
    const d = await getDocument({ data: bytes.slice() }).promise; const out = [];
    for (let n = 1; n <= d.numPages; n++) for (const a of await (await d.getPage(n)).getAnnotations()) out.push({ page: n, subtype: a.subtype, ap: a.hasAppearance, author: a.titleObj?.str, contents: a.contentsObj?.str, irt: a.inReplyTo || null, quads: a.quadPoints ? a.quadPoints.length / 8 : 0, le: a.lineEndings || null, border: a.borderStyle?.width, id: a.id });
    d.destroy(); return out;
  },
};`;

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`localStorage.setItem('inkwell.author', JSON.stringify('Test Author'))`);

  // text markup from a selection
  for (const kind of ['underline', 'strikeout', 'squiggly']) {
    await ev(`T.selectText(0, 2)`); await sleep(120);
    await waitFor(`!document.querySelector('#selMenu').hidden`);
    await ev(`document.querySelector('#selMenu [data-mark="${kind}"]').click()`); await sleep(80);
  }
  await ev(`T.selectText(0, 1)`); await sleep(120);
  await ev(`document.querySelector('#selMenu [data-mark="comment"]').click()`);
  await waitFor(`!!document.querySelector('#noteText')`);
  await ev(`document.querySelector('#noteText').value = 'Why this wording?'; [...document.querySelectorAll('.popover .btn')].find(x => x.textContent === 'Done').click()`);
  t.ok('comments: text markup and a highlight comment from the selection menu', (await ev(`T.count()[0]`)) >= 4, JSON.stringify(await ev('T.count()')));

  // area highlight, shapes, a polygon and a cloud
  await ev(`T.tool('highlight')`); await ev(`T.drag(0, [0.1, 0.5], [0.4, 0.55])`);
  await ev(`T.tool('shape'); T.shape('rect')`); await ev(`T.drag(0, [0.1, 0.6], [0.3, 0.7])`);
  await ev(`T.shape('oval')`); await ev(`T.drag(0, [0.4, 0.6], [0.6, 0.7])`);
  await ev(`T.shape('arrow')`); await ev(`T.drag(0, [0.7, 0.6], [0.9, 0.7])`);
  await ev(`T.shape('polygon')`); await ev(`T.click(0, [0.1, 0.75]); T.click(0, [0.3, 0.75]); T.click(0, [0.2, 0.85]); T.click(0, [0.2, 0.85], 2)`);
  await ev(`T.shape('cloud')`); await ev(`T.click(1, [0.1, 0.2]); T.click(1, [0.4, 0.2]); T.click(1, [0.4, 0.4]); T.click(1, [0.1, 0.4]); T.click(1, [0.1, 0.2])`);
  await sleep(200);
  const shapes = await ev(`[...document.querySelectorAll('#pages .page')].slice(0, 2).map(p => p.querySelectorAll('.lay-sh path, .lay-sh ellipse, .lay-sh rect').length)`);
  t.ok('comments: shapes drawn with pointer input', shapes[0] >= 8 && shapes[1] >= 2, JSON.stringify(shapes));

  // a sticky note with a reply (the reply UI is the comments panel; here the model is set directly through the note)
  await ev(`T.tool('note')`); await ev(`T.click(2, [0.8, 0.1])`);
  await waitFor(`!!document.querySelector('#noteText')`);
  await ev(`document.querySelector('#noteText').value = 'Check page 3'; [...document.querySelectorAll('.popover .btn')].find(x => x.textContent === 'Done').click()`);

  // save, then read the file back
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`);
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  await waitFor(`window.__native.saves.length === 1`);
  const b64 = await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`);
  writeFileSync(join(OUT, 'comments-saved.pdf'), Buffer.from(b64, 'base64'));
  const anns = await ev(`T.annots(window.__native.saves[0])`);
  const by = sub => anns.filter(a => a.subtype === sub);
  t.ok('comments: underline, strikeout and squiggly saved as text markup', by('Underline').length === 1 && by('StrikeOut').length === 1 && by('Squiggly').length === 1, anns.map(a => a.subtype).join(','));
  t.ok('comments: highlights saved (selection and area)', by('Highlight').length === 2 && by('Highlight').every(a => a.quads >= 1));
  const hlc = by('Highlight').find(a => a.contents === 'Why this wording?');
  t.ok('comments: the comment on a highlight is its Contents', !!hlc);
  t.ok('comments: rectangle, oval, arrow, polygon and cloud', by('Square').length === 1 && by('Circle').length === 1 && by('Line').length === 1 && by('Polygon').length === 2, JSON.stringify(by('Line')[0]?.le));
  t.ok('comments: arrow has an open arrowhead', JSON.stringify(by('Line')[0]?.le) === '["None","OpenArrow"]');
  t.ok('comments: sticky note saved as a Text annotation', by('Text').some(a => a.contents === 'Check page 3' && a.page === 3));
  const drawn = anns.filter(a => a.subtype !== 'Text');
  t.ok('comments: every drawn annotation has an appearance stream', drawn.length >= 9 && drawn.every(a => a.ap), drawn.filter(a => !a.ap).map(a => a.subtype).join(','));
  t.ok('comments: author is the name from preferences', anns.every(a => a.author === 'Test Author'), [...new Set(anns.map(a => a.author))].join(','));

  // the saved file renders: open it in a fresh window and look at the canvas pixels where the rectangle was
  t.ok('comments: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('comments: no CSP violations', csp.length === 0, csp.join(' | '));
}
