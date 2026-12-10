// Makes the README pictures (docs/images/overview.png, docs/images/edit-text.png) by driving the app in headless
// Chrome: the built-in sample agreement filled in, commented and signed; and Edit text changing an invoice total.
//   node test/e2e/screenshots.mjs
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep, ROOT, OUT } from './harness.mjs';
import { buildFixtures } from './fixtures.mjs';
import { desktopBridge } from './mocks.mjs';
import { PAGE_HELPERS } from './suites/30-comments.mjs';

await buildFixtures();
const b = await launch({ port: 8773, cdpPort: 9343 });
const { ev, waitFor, send } = b;
const W = 1600, H = 1000;   // wide enough for the toolbar to show its labels
const as = name => ev(`localStorage.setItem('inkwell.author', ${JSON.stringify(JSON.stringify(name))})`);
const settleToasts = () => waitFor(`!document.querySelector('#toasts .toast')`, 15000).catch(() => {});
try {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  // ---- 1. the overview: a filled-in, commented, signed agreement
  await b.open('app/index.html', { before: desktopBridge({ ready: [], recent: [] }) + PAGE_HELPERS });
  await waitFor(`!!document.querySelector('.empty.home')`);
  await ev(`[...document.querySelectorAll('.empty.home .btn')].find(x => x.textContent === 'Try the sample').click()`);
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 10`);
  await ev(`T.settle(0)`);
  const fill = (field, value) => ev(`(() => { const i = document.querySelector('.fw[data-field="${field}"]'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await fill('borrower_name', 'Robin Bauer');
  await fill('email', 'robin.bauer@example.org');
  await fill('phone', '+44 20 7946 0958');
  await fill('loan_start', '12 Dec 2026');
  await fill('return_by', '26 Dec 2026');
  await ev(`document.querySelector('.fw-check')?.click()`);
  // a highlighted sentence with a comment and a reply
  await as('Alex Reviewer');
  await ev(`(() => { const spans = [...T.page(0).querySelectorAll('.textLayer span')].filter(s => /Loans run for up to 14 days/.test(s.textContent) || /This agreement covers/.test(s.textContent)); const s = spans.find(x => /Loans run/.test(x.textContent)) || spans[0]; const r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); })()`);
  await waitFor(`!document.querySelector('#selMenu').hidden`);
  await ev(`document.querySelector('#selMenu [data-mark="comment"]').click()`);
  await waitFor(`!!document.querySelector('#noteText')`);
  await ev(`document.querySelector('#noteText').value = 'Can we extend this to 21 days for the oscilloscope?'; [...document.querySelectorAll('.popover .btn')].find(x => x.textContent === 'Done').click()`);
  await as('Robin Bauer');
  await ev(`document.querySelector('#btnComments').click()`);
  await waitFor(`document.querySelectorAll('#commentList .cp-item').length === 1`);
  await ev(`[...document.querySelectorAll('#commentList .cp-item .cp-actions .btn')].find(x => x.textContent === 'Reply').click()`);
  await ev(`(() => { const it = document.querySelector('#commentList .cp-item'); it.querySelector('.cp-edit textarea').value = 'Yes, as long as it is back by the 2nd of January.'; [...it.querySelectorAll('.cp-edit .btn')].find(x => x.textContent === 'Reply').click(); })()`);
  // a typed signature on the borrower line and an APPROVED stamp
  await ev(`document.querySelector('#btnSign').click()`);
  await waitFor(`!document.querySelector('#sigModal').hidden`);
  await ev(`document.querySelector('#tab-type').click()`);
  await ev(`(() => { const i = document.querySelector('#sigName'); i.value = 'Robin Bauer'; i.dispatchEvent(new Event('input')); document.querySelector('#sigRemember').checked = false; })()`);
  await sleep(300);
  await ev(`document.querySelector('#sigUse').click()`);
  await waitFor(`document.querySelector('#sigModal').hidden`);
  const sigLine = await ev(`(() => { const s = [...T.page(0).querySelectorAll('.textLayer span')].find(x => x.textContent.trim() === 'Borrower signature'); const p = T.page(0).getBoundingClientRect(), r = s.getBoundingClientRect(); return [(r.left - p.left + 110) / p.width, (r.top - p.top - 22) / p.height]; })()`);
  await ev(`T.click(0, ${JSON.stringify(sigLine)})`);
  await ev(`document.querySelector('#btnStamp').click()`);
  await waitFor(`document.querySelectorAll('.stamp-grid button').length > 0`);
  await ev(`document.querySelector('.stamp-grid button').click()`);
  await sleep(150);
  await ev(`T.click(0, [0.8, 0.1])`);
  await ev(`T.tool('select'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); getSelection().removeAllRanges()`);
  await ev(`document.querySelector('#viewer').scrollTop = 0`);
  await settleToasts(); await sleep(1200);
  await b.screenshot('overview', { x: 0, y: 0, width: W, height: H });

  // ---- 2. Edit text: an invoice total being changed in place
  await send('Page.navigate', { url: 'about:blank' }); await sleep(300);
  await ev(`document.write(\`<html><body style="font-family:Arial,sans-serif;font-size:13px;color:#1b1f2a;margin:56px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start"><div><div style="font-size:26px;font-weight:700">Invoice 2026-118</div><div style="color:#596173;margin-top:4px">Issued 10 December 2026</div></div>
    <div style="text-align:right"><b>Northwind Studio</b><br>12 Harbour Street<br>Bristol BS1 4QA</div></div>
    <div style="margin-top:34px"><b>Bill to</b><br>Riverside Makerspace<br>4 Mill Lane, Leeds LS2 7EX</div>
    <table style="width:100%;border-collapse:collapse;margin-top:28px"><tr style="text-align:left;border-bottom:1.5px solid #1b1f2a"><th style="padding:8px 0">Description</th><th style="text-align:right">Qty</th><th style="text-align:right">Amount</th></tr>
    <tr style="border-bottom:1px solid #d2d7e1"><td style="padding:8px 0">Workshop safety signage, set of 12</td><td style="text-align:right">1</td><td style="text-align:right">480.00 EUR</td></tr>
    <tr style="border-bottom:1px solid #d2d7e1"><td style="padding:8px 0">Laser cutter maintenance visit</td><td style="text-align:right">2</td><td style="text-align:right">520.00 EUR</td></tr>
    <tr style="border-bottom:1px solid #d2d7e1"><td style="padding:8px 0">Replacement extraction filters</td><td style="text-align:right">4</td><td style="text-align:right">240.00 EUR</td></tr></table>
    <p style="text-align:right;font-size:16px;margin-top:22px">Total due: <b>1,240.00 EUR</b></p>
    <p style="color:#596173">Payment within 30 days. Thank you for your business.</p></body></html>\`); document.close(); true`);
  await sleep(500);
  const pdf = await send('Page.printToPDF', { printBackground: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
  writeFileSync(join(ROOT, 'test/e2e/fixtures/invoice.pdf'), Buffer.from(pdf.data, 'base64'));
  await b.open('app/index.html', { before: desktopBridge({ ready: ['invoice'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 10`);
  await ev(`T.settle(0)`);
  await ev(`T.tool('edittext')`);
  const total = await ev(`(() => { const s = [...T.page(0).querySelectorAll('.textLayer span')].find(x => x.textContent.includes('1,240.00')); const p = T.page(0).getBoundingClientRect(), r = s.getBoundingClientRect(); return [(r.left - p.left + 8) / p.width, (r.top - p.top + r.height / 2) / p.height]; })()`);
  await ev(`T.click(0, ${JSON.stringify(total)})`);
  await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`);
  await ev(`(() => { const el = document.querySelector('.t-annot.editing'); el.textContent = '1,420.00 EUR'; const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
  await settleToasts(); await sleep(900);
  await b.screenshot('edit-text', { x: 0, y: 0, width: W, height: Math.round(H * 0.72) });
} finally { b.close(); }
for (const n of ['overview', 'edit-text']) copyFileSync(join(OUT, n + '.png'), join(ROOT, 'docs/images', n + '.png'));
console.log('screenshots: docs/images/overview.png, docs/images/edit-text.png');
