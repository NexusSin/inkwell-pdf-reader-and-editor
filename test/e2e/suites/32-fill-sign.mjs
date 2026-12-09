// Text boxes and callouts (FreeText), stamps, form marks, initials and the hand tool.
import { desktopBridge } from '../mocks.mjs';
import { sleep, OUT } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const typeInto = text => ev(`(() => { const el = document.querySelector('.t-annot.editing'); el.innerText = ${JSON.stringify(text)}; el.blur(); })()`);
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);

  // a text box, dragged to size, then typed into
  await ev(`T.tool('textbox')`); await ev(`T.drag(0, [0.1, 0.4], [0.45, 0.48])`);
  await waitFor(`!!document.querySelector('.t-annot.tb-annot.editing')`);
  await typeInto('A text box comment that is long enough to wrap onto a second line inside its box.');
  await sleep(150);
  t.ok('fill-sign: text box made and typed into', await ev(`[...document.querySelectorAll('.tb-annot')].some(x => /second line/.test(x.textContent))`));

  // a callout: press at the point, drag to where the box goes
  await ev(`document.querySelector('[data-tb="callout"]').click()`);
  await ev(`T.drag(0, [0.15, 0.2], [0.55, 0.3])`);
  await waitFor(`!!document.querySelector('.t-annot.tb-annot.editing')`);
  await typeInto('Look here');
  await sleep(150);
  t.ok('fill-sign: callout has a leader line', await ev(`[...T.page(0).querySelectorAll('.lay-sh path')].length >= 1 && [...document.querySelectorAll('.tb-annot')].some(x => x.textContent === 'Look here')`));

  // a stamp from the picker, placed with a click
  await ev(`document.querySelector('#btnStamp').click()`);
  await waitFor(`document.querySelectorAll('.stamp-grid button').length === 12`);
  await ev(`document.querySelector('.stamp-grid button').click()`);
  await sleep(100);
  await ev(`T.click(0, [0.7, 0.85])`);
  await sleep(100);
  t.ok('fill-sign: stamp placed', await ev(`[...T.page(0).querySelectorAll('img.i-annot')].length === 1`));

  // form marks: a check and a cross
  await ev(`T.tool('mark')`);
  await ev(`T.click(1, [0.1, 0.5])`);
  await ev(`document.querySelector('[data-markkind="cross"]').click()`);
  await ev(`T.click(1, [0.2, 0.5])`);
  await sleep(100);
  t.ok('fill-sign: check and cross marks placed', await ev(`T.page(1).querySelectorAll('.lay-sh path').length === 2`));

  // initials: the signature dialog in initials mode
  await ev(`document.querySelector('#btnInitials').click()`);
  await waitFor(`!document.querySelector('#sigModal').hidden && document.querySelector('#sigTitle').textContent === 'Add your initials'`);
  await ev(`document.querySelector('#tab-type').click()`);
  await ev(`(() => { const i = document.querySelector('#sigName'); i.value = 'RB'; i.dispatchEvent(new Event('input')); })()`);
  await ev(`document.querySelector('#sigRemember').checked = false; document.querySelector('#sigUse').click()`);
  await waitFor(`document.querySelector('#sigModal').hidden`);
  await ev(`T.click(1, [0.6, 0.6])`); await sleep(150);
  t.ok('fill-sign: initials placed', await ev(`T.page(1).querySelectorAll('img.i-annot').length === 1`));

  // the hand tool scrolls the document
  await ev(`T.tool('hand')`);
  const top0 = await ev(`document.querySelector('#viewer').scrollTop`);
  await ev(`T.drag(1, [0.5, 0.8], [0.5, 0.3])`);
  const top1 = await ev(`document.querySelector('#viewer').scrollTop`);
  t.ok('fill-sign: hand tool drags the view', top1 > top0 + 50, `${top0} -> ${top1}`);
  await ev(`T.tool('select')`);

  // save and read back
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`);
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  await waitFor(`window.__native.saves.length === 1 || !!document.querySelector('#toasts .toast.error')`);
  const err = await ev(`document.querySelector('#toasts .toast.error')?.textContent || ''`);
  if (err) throw new Error('save failed: ' + err + ' | ' + b.errors.join(' | '));
  const b64 = await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`);
  writeFileSync(join(OUT, 'fill-sign-saved.pdf'), Buffer.from(b64, 'base64'));
  const anns = await ev(`T.annots(window.__native.saves[0])`);
  const ft = anns.filter(a => a.subtype === 'FreeText');
  t.ok('fill-sign: text box and callout saved as FreeText with appearances', ft.length === 2 && ft.every(a => a.ap), JSON.stringify(ft.map(a => a.contents)));
  t.ok('fill-sign: FreeText keeps its text as Contents', ft.some(a => a.contents === 'Look here') && ft.some(a => /second line/.test(a.contents)), JSON.stringify(ft.map(a => a.contents)));
  const st = anns.filter(a => a.subtype === 'Stamp');
  t.ok('fill-sign: stamp saved as a Stamp annotation with an appearance', st.length === 1 && st[0].ap);
  t.ok('fill-sign: marks and initials are part of the page, not annotations', anns.filter(a => a.page === 2).length === 0, JSON.stringify(anns.filter(a => a.page === 2)));
  t.ok('fill-sign: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('fill-sign: no CSP violations', csp.length === 0, csp.join(' | '));
}
