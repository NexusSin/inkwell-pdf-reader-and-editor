// Edit text on text drawn by form XObjects: a cover page that is one form (LaTeX's \includepdf), a header form drawn
// twice on one page and again on another, and a form inside a form. Only the clicked line changes, the lines around
// it stay put, and the old words leave the file when nothing else draws them.
import { desktopBridge } from '../mocks.mjs';
import { sleep, ROOT } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { TEXT_OF } from './70-edittext.mjs';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const hex = s => Buffer.from(s, 'latin1').toString('hex');

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await open('app/index.html', { before: desktopBridge({ ready: ['forms'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 5`);
  await ev(`T.settle(0)`);
  await ev(`(async () => { window.__orig = new Uint8Array(await (await fetch('/fixtures/forms.pdf')).arrayBuffer()); return true; })()`);
  const before = await ev(`(${TEXT_OF})(window.__orig)`);
  const on = (list, page, needle) => list.filter(x => x.page === page && x.str.includes(needle)).sort((a, c) => c.y - a.y);
  const near = (a, c) => !!a && !!c && Math.abs(a.x - c.x) < 0.6 && Math.abs(a.y - c.y) < 0.6;

  // opens the line holding `needle` on page i (the nth from the top) and types `text` into it
  const change = async (i, needle, text, nth = 0) => {
    const it = on(before, i + 1, needle)[nth];
    await ev(`T.page(${i}).scrollIntoView(); true`); await ev(`T.settle(${i})`);
    await ev(`T.tool('edittext')`);
    await ev(`T.click(${i}, [${(it.x + 6) / 612}, ${1 - (it.y + 3) / 792}])`);
    await waitFor(`!!document.querySelector('.t-annot.te-annot.editing') || !!document.querySelector('#toasts .toast.error')`);
    const err = await ev(`document.querySelector('#toasts .toast.error')?.textContent || ''`);
    if (err) { await ev(`document.querySelectorAll('#toasts .toast').forEach(x => x.remove())`); return { err }; }
    const opened = await ev(`document.querySelector('.t-annot.editing').textContent`);
    await ev(`(() => { const el = document.querySelector('.t-annot.editing'); el.innerText = ${JSON.stringify(text)}; el.blur(); })()`);
    await sleep(150);
    return { opened };
  };

  await ev(`T.tool('edittext')`);
  await waitFor(`T.page(0).querySelectorAll('.te-lines .te-line').length >= 3`, 8000).catch(() => {});
  const outlined = await ev(`[...T.page(0).querySelectorAll('.te-lines .te-line')].map(x => x.style.left + ' ' + x.style.top + ' ' + x.style.width)`);
  t.ok('edit text (forms): the lines of a cover page drawn as one form are outlined as editable', outlined.length === 3, JSON.stringify(outlined));

  const cover = await change(0, 'Ada Lovelace', 'Supervisor: Dr Grace Hopper');
  t.ok('edit text (forms): a line inside a form opens for editing with its text', cover.opened === 'Supervisor: Dr Ada Lovelace', JSON.stringify(cover));
  const header = await change(1, 'Running header', 'Running header in an edited form', 0);
  t.ok('edit text (forms): a line of a form drawn twice opens', header.opened === 'Running header in a shared form', JSON.stringify(header));
  const nested = await change(3, 'Nested form text', 'Nested form text was changed');
  t.ok('edit text (forms): a line of a form inside a form opens', nested.opened === 'Nested form text to change', JSON.stringify(nested));
  const inherited = await change(4, 'Inherited inner text', 'Inherited inner text, changed', 0);
  t.ok('edit text (forms): a form that a resource-less form also draws opens', inherited.opened === 'Inherited inner text', JSON.stringify(inherited));

  await ev(`T.tool('select'); document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') || window.__native.saves.length === 1`);
  if (await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`)) await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  await waitFor(`window.__native.saves.length === 1 || !!document.querySelector('#toasts .toast.error')`);
  const saveErr = await ev(`document.querySelector('#toasts .toast.error')?.textContent || ''`);
  t.ok('edit text (forms): the document saves', !saveErr, saveErr);
  if (saveErr) return;
  const after = await ev(`(${TEXT_OF})(window.__native.saves[0])`);

  const p1 = after.filter(x => x.page === 1).map(x => x.str).join(' | ');
  t.ok('edit text (forms): the cover line changed', /Supervisor: Dr Grace Hopper/.test(p1) && !/Lovelace/.test(p1), p1);
  t.ok('edit text (forms): the new cover line starts where the old one did', near(on(before, 1, 'Ada Lovelace')[0], on(after, 1, 'Grace Hopper')[0]), JSON.stringify([on(before, 1, 'Ada Lovelace')[0], on(after, 1, 'Grace Hopper')[0]]));
  t.ok('edit text (forms): the other name on the same line stays where it was', near(on(before, 1, 'Alan Turing')[0], on(after, 1, 'Alan Turing')[0]), p1);
  t.ok('edit text (forms): the rest of the cover stays where it was', near(on(before, 1, 'Doctoral thesis cover')[0], on(after, 1, 'Doctoral thesis cover')[0]), p1);

  const h2 = on(after, 2, 'Running header'), h0 = on(before, 2, 'Running header');
  t.ok('edit text (forms): only the clicked copy of a shared form changed', h2.length === 2 && /edited form/.test(h2[0].str) && /shared form/.test(h2[1].str) && near(h2[1], h0[1]), JSON.stringify(h2));
  t.ok('edit text (forms): the same form on another page is untouched', on(after, 3, 'Running header').map(x => x.str).join('|') === 'Running header in a shared form', JSON.stringify(on(after, 3, 'Running header')));

  const n4 = after.filter(x => x.page === 4).map(x => x.str).join(' | ');
  t.ok('edit text (forms): the line inside the nested form changed', /Nested form text was changed/.test(n4) && !/to change/.test(n4), n4);
  t.ok('edit text (forms): the nested line keeps its place and scale', near(on(before, 4, 'Nested form')[0], on(after, 4, 'Nested form')[0]), JSON.stringify([on(before, 4, 'Nested form')[0], on(after, 4, 'Nested form')[0]]));

  const i5 = on(after, 5, 'Inherited inner text'), i0 = on(before, 5, 'Inherited inner text');
  t.ok('edit text (forms): the copy drawn by the page changed, and the one a resource-less form draws is still there', i5.length === 2 && i5[0].str === 'Inherited inner text, changed' && near(i5[0], i0[0]) && i5[1].str === 'Inherited inner text' && near(i5[1], i0[1]), JSON.stringify([i0, i5]));

  // the old words must be gone from the file itself; the shared header is still drawn unchanged elsewhere, so it stays
  const raw = Buffer.from(await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`), 'base64');
  writeFileSync(join(ROOT, 'test/e2e/out/edittext-forms.pdf'), raw);
  const streams = (await PDFDocument.load(raw)).context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream)
    .map(([ref, o]) => { try { return [ref.toString(), Buffer.from(decodePDFRawStream(o).decode()).toString('latin1').toLowerCase()]; } catch { return [ref.toString(), '']; } });
  const holding = words => streams.filter(([, s]) => s.includes(words.toLowerCase()) || s.includes(hex(words))).map(([r]) => r);
  t.ok('edit text (forms): no stream in the saved file still holds the old cover words', holding('Lovelace').length === 0, holding('Lovelace').join(', '));
  t.ok('edit text (forms): no stream in the saved file still holds the old nested words', holding('text to change').length === 0, holding('text to change').join(', '));
  t.ok('edit text (forms): the unchanged copies of the shared header are still in the file', holding('in a shared form').length >= 1);
  t.ok('edit text (forms): no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('edit text (forms): no CSP violations', csp.length === 0, csp.join(' | '));
}
