// Print: renders the edited document to page images and hands them to the host's print dialog.
import { claudeDesktopApp } from '../mocks.mjs';
import { sleep } from '../harness.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent)`);
  const idle = () => waitFor(`!document.querySelector('#btnPrint').disabled`);

  await open('app/index.html', { before: claudeDesktopApp });
  await waitFor(`document.querySelectorAll('#pages .page').length === 2 && !document.querySelector('#btnPrint').hidden`);
  await waitFor(`!!document.querySelector('.fw[data-field="borrower_name"]')`);
  await ev(`(() => { const i = document.querySelector('.fw[data-field="borrower_name"]'); i.value = 'Ada Lovelace'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await ev(`document.querySelector('#btnPrint').click()`);
  await waitFor(`window.__printReady === true`);
  const imgs = await ev(`[...document.querySelectorAll('#printRoot .print-page img')].map(i => i.naturalWidth + 'x' + i.naturalHeight)`);
  t.ok('print: two page images rendered at 200 DPI', imgs.length === 2 && imgs[0] === '1700x2200', imgs.join(', '));
  t.ok('print: Print and Save disabled while the dialog is open', await ev(`document.querySelector('#btnPrint').disabled && document.querySelector('#btnSave').disabled`));
  await b.printToPdf('print-portrait');
  await ev(`window.__resolvePrint(true)`); await idle();
  t.ok('print: success toast', (await toasts()).includes('Sent 2 pages to the printer.'));
  t.ok('print: pages cleared afterwards', await ev(`document.querySelector('#printRoot').children.length === 0 && !document.documentElement.classList.contains('print-ready')`));

  await ev(`window.__printMode = 'busy'; document.querySelector('#btnPrint').click()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast.error')].some(x => /Click Print again/.test(x.textContent))`); await idle();
  t.ok('print: EBUSY keeps the rendered pages', await ev(`document.querySelector('#printRoot').children.length === 2`));
  await ev(`document.querySelector('#btnPrint').click()`);
  const tRetry = await waitFor(`window.__printReady === true`);
  t.ok('print: retry prints without re-rendering', tRetry < 400, `${tRetry} ms`);
  await ev(`window.__resolvePrint(false)`); await idle();

  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true }))`);
  await waitFor(`window.__printReady === true`);
  t.ok('print: Ctrl+P opens Inkwell print', true);
  await ev(`window.__resolvePrint(false)`); await idle();

  await ev(`(() => { document.querySelector('#btnPrint').click(); const i = document.querySelector('.fw[data-field="borrower_name"]'); i.value = 'Grace Hopper'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast')].some(x => /changed while it was being prepared/.test(x.textContent))`); await idle();
  t.ok('print: an edit during preparation stops the print', await ev(`document.querySelector('#printRoot').children.length === 0`));

  await ev(`document.querySelector('[aria-label="Rotate page 1"]').click()`); await sleep(300);
  await ev(`document.querySelector('#btnPrint').click()`); await waitFor(`window.__printReady === true`);
  const mixed = await ev(`[...document.querySelectorAll('#printRoot img')].map(i => i.naturalHeight > i.naturalWidth)`);
  t.ok('print: mixed orientation prints portrait sheets', mixed.every(Boolean));
  await ev(`window.__resolvePrint(false)`); await idle();
  await ev(`document.querySelector('[aria-label="Rotate page 2"]').click()`); await sleep(300);
  await ev(`document.querySelector('#btnPrint').click()`); await waitFor(`window.__printReady === true`);
  const css = await ev(`document.adoptedStyleSheets.flatMap(s => [...s.cssRules].map(r => r.cssText)).find(x => x.startsWith('@page')) || ''`);
  t.ok('print: all-landscape document uses landscape sheets', css.includes('landscape'), css);
  await ev(`window.__resolvePrint(false)`); await idle();
  t.ok('print: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp');
  t.ok('print: no CSP violations', csp.length === 0, csp.join(' | '));
}
