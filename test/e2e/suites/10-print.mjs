// Print: Inkwell's options dialog, then the edited document rendered to page images for the host's print dialog.
import { claudeDesktopApp } from '../mocks.mjs';
import { sleep } from '../harness.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent)`);
  const idle = () => waitFor(`!document.querySelector('#btnPrint').disabled`);
  const dialogUp = () => waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Print'`);
  // opens the options dialog, sets it up with `setup` (code run in the page), and presses Print
  const print = async (setup = '') => { await ev(`document.querySelector('#btnPrint').click()`); await dialogUp(); await ev(`(() => { ${setup}; [...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Print').click(); })()`); };
  const images = () => ev(`[...document.querySelectorAll('#printRoot .print-page img')].map(i => i.naturalWidth + 'x' + i.naturalHeight)`);

  await open('app/index.html', { before: claudeDesktopApp });
  await waitFor(`document.querySelectorAll('#pages .page').length === 2 && !document.querySelector('#btnPrint').hidden`);
  await waitFor(`!!document.querySelector('.fw[data-field="borrower_name"]')`);
  await ev(`(() => { const i = document.querySelector('.fw[data-field="borrower_name"]'); i.value = 'Ada Lovelace'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await print();
  await waitFor(`window.__printReady === true`);
  const imgs = await images();
  t.ok('print: two page images rendered at 200 DPI', imgs.length === 2 && imgs[0] === '1700x2200', imgs.join(', '));
  t.ok('print: Print and Save disabled while the dialog is open', await ev(`document.querySelector('#btnPrint').disabled && document.querySelector('#btnSave').disabled`));
  await b.printToPdf('print-portrait');
  await ev(`window.__resolvePrint(true)`); await idle();
  t.ok('print: success toast', (await toasts()).includes('Sent 2 pages to the printer.'));
  t.ok('print: pages cleared afterwards', await ev(`document.querySelector('#printRoot').children.length === 0 && !document.documentElement.classList.contains('print-ready')`));

  // the options: this page only, a range, actual size
  await print(`document.querySelector('.modal:not([hidden]) input[value="current"]').click()`);
  await waitFor(`window.__printReady === true`);
  t.ok('print: "This page" prints one page', (await images()).length === 1);
  await ev(`window.__resolvePrint(false)`); await idle();
  await print(`document.querySelector('.modal:not([hidden]) input[value="range"]').click(); document.querySelector('.modal:not([hidden]) .choice input[type="text"]').value = '2-'; document.querySelector('.modal:not([hidden]) input[value="actual"]').click()`);
  await waitFor(`window.__printReady === true`);
  t.ok('print: a page range and actual size', (await images()).length === 1 && await ev(`document.querySelector('#printRoot img').classList.contains('actual') && document.querySelector('#printRoot img').style.width === '8.5in'`), await ev(`document.querySelector('#printRoot img')?.style.width`));
  await ev(`window.__resolvePrint(false)`); await idle();
  await print(`document.querySelector('.modal:not([hidden]) input[value="all"]').click(); document.querySelector('.modal:not([hidden]) input[value="fit"]').click()`);
  await waitFor(`window.__printReady === true`); await ev(`window.__resolvePrint(false)`); await idle();
  await ev(`document.querySelector('#btnPrint').click()`); await dialogUp();
  await ev(`document.querySelector('.modal:not([hidden]) input[value="range"]').click(); document.querySelector('.modal:not([hidden]) .choice input[type="text"]').value = '7'; [...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Print').click()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast.error')].some(x => /not a page range/.test(x.textContent))`);
  t.ok('print: a range outside the document is refused', await ev(`!window.__printReady`));

  // a refused print keeps the pages; the next print with the same options starts at once
  await ev(`window.__printMode = 'busy'`); await print();
  await waitFor(`[...document.querySelectorAll('#toasts .toast.error')].some(x => /Click Print again/.test(x.textContent))`); await idle();
  t.ok('print: EBUSY keeps the rendered pages', await ev(`document.querySelector('#printRoot').children.length === 2`));
  await ev(`document.querySelector('#btnPrint').click()`); await dialogUp();
  const t0 = Date.now();
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Print').click()`);
  await waitFor(`window.__printReady === true`);
  t.ok('print: retry prints without re-rendering', Date.now() - t0 < 500, `${Date.now() - t0} ms`);
  await ev(`window.__resolvePrint(false)`); await idle();

  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true }))`);
  await dialogUp();
  t.ok('print: Ctrl+P opens the print options', true);
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Cancel').click()`);

  // an edit while the pages are being prepared stops the print
  await ev(`document.querySelector('#btnPrint').click()`); await dialogUp();
  await ev(`(() => { [...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Print').click(); setTimeout(() => { const i = document.querySelector('.fw[data-field="borrower_name"]'); i.value = 'Grace Hopper'; i.dispatchEvent(new Event('input', { bubbles: true })); }, 30); })()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast')].some(x => /changed while it was being prepared/.test(x.textContent))`); await idle();
  t.ok('print: an edit during preparation stops the print', await ev(`document.querySelector('#printRoot').children.length === 0`));

  await ev(`document.querySelector('[aria-label="Rotate page 1"]').click()`); await sleep(300);
  await print(); await waitFor(`window.__printReady === true`);
  t.ok('print: mixed orientation prints portrait sheets', (await ev(`[...document.querySelectorAll('#printRoot img')].map(i => i.naturalHeight > i.naturalWidth)`)).every(Boolean));
  await ev(`window.__resolvePrint(false)`); await idle();
  await ev(`document.querySelector('[aria-label="Rotate page 2"]').click()`); await sleep(300);
  await print(); await waitFor(`window.__printReady === true`);
  const css = await ev(`document.adoptedStyleSheets.flatMap(s => [...s.cssRules].map(r => r.cssText)).find(x => x.startsWith('@page')) || ''`);
  t.ok('print: all-landscape document uses landscape sheets', css.includes('landscape'), css);
  await ev(`window.__resolvePrint(false)`); await idle();
  t.ok('print: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp');
  t.ok('print: no CSP violations', csp.length === 0, csp.join(' | '));
}
