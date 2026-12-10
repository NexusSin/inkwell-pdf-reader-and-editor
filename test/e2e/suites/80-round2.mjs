// Tools turn off on a second press, the first-run name question, highlighting text by dragging, page images, and
// printing with no printer set up.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const tool = () => ev(`document.querySelector('#viewer').dataset.tool`);
  // first run: no name yet, so the welcome question appears; the answer signs new comments
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS + "\ntry { localStorage.removeItem('inkwell.askedName'); localStorage.removeItem('inkwell.author'); } catch {}" });
  await waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Welcome to Inkwell PDF'`);
  await ev(`(() => { const i = document.querySelector('.modal:not([hidden]) input'); i.value = 'Robin Bauer'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await waitFor(`!document.querySelector('.modal:not([hidden])')`);
  t.ok('round2: the first run asks for a name and keeps it', await ev(`JSON.parse(localStorage.getItem('inkwell.author')) === 'Robin Bauer'`));
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`); await ev(`T.settle(0)`);

  // a second press of a tool button turns it off
  await ev(`document.querySelector('[data-tool="draw"]').click()`);
  t.ok('round2: a tool button turns its tool on', (await tool()) === 'draw');
  await ev(`document.querySelector('[data-tool="draw"]').click()`);
  t.ok('round2: pressing it again goes back to Select', (await tool()) === 'select' && await ev(`document.querySelector('[data-tool="select"]').getAttribute('aria-pressed') === 'true'`));
  await ev(`document.querySelector('#btnDate').click()`); await sleep(50);
  t.ok('round2: Date waits to be placed', (await tool()) === 'place');
  await ev(`document.querySelector('#btnDate').click()`); await sleep(50);
  t.ok('round2: pressing Date again cancels it', (await tool()) === 'select');

  // the Highlight tool highlights the words dragged across, at once, with no menu
  await ev(`T.tool('highlight')`);
  await ev(`T.selectText(0, 2)`); await sleep(200);
  const hl = await ev(`[...T.page(0).querySelectorAll('.lay-hl polygon')].length`);
  t.ok('round2: dragging across text highlights that text', hl >= 2 && await ev(`document.querySelector('#selMenu').hidden && getSelection().isCollapsed`), String(hl));
  // on blank paper it draws an area highlight instead
  const before = hl;
  await ev(`(() => { const a = T.pt(0, 0.2, 0.8), z = T.pt(0, 0.5, 0.86); const tl = T.page(0).querySelector('.textLayer'); const o = (type, [x, y]) => new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true }); tl.dispatchEvent(o('pointerdown', a)); T.page(0).querySelector('.ovl').dispatchEvent(o('pointermove', z)); T.page(0).querySelector('.ovl').dispatchEvent(o('pointerup', z)); window.dispatchEvent(o('pointerup', z)); })()`);
  await sleep(200);
  t.ok('round2: dragging on blank paper makes an area highlight', (await ev(`[...T.page(0).querySelectorAll('.lay-hl polygon')].length`)) === before + 1);
  await ev(`T.tool('select')`);

  // pages as images: one page as a PNG, several as a ZIP
  const exportDlg = async setup => {
    await ev(`(() => { document.querySelector('#btnMore').click(); [...document.querySelectorAll('.menu .menu-item')].find(x => x.querySelector('.ml').textContent.startsWith('Export pages as images')).click(); })()`);
    await waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Export pages as images'`);
    await ev(`(() => { ${setup}; [...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Export').click(); })()`);
  };
  await exportDlg(`document.querySelector('.modal:not([hidden]) input[value="current"]').click()`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'exportFile')`, 30000);
  let ex = (await ev(`window.__native.calls.filter(c => c[0] === 'exportFile')`)).pop()[1];
  const png = await ev(`[...window.__native.exported.slice(0, 8)]`);
  t.ok('round2: one page exports as a PNG image', /-page-001\.png$/.test(ex.suggestedName) && png.join() === '137,80,78,71,13,10,26,10', ex.suggestedName);
  await exportDlg(`document.querySelector('.modal:not([hidden]) select[aria-label="Format"]').value = 'jpeg'`);
  await waitFor(`window.__native.calls.filter(c => c[0] === 'exportFile').length === 2`, 60000);
  ex = (await ev(`window.__native.calls.filter(c => c[0] === 'exportFile')`)).pop()[1];
  const zip = await ev(`(() => { const u = window.__native.exported, d = new DataView(u.buffer, u.byteOffset, u.byteLength); const e = u.length - 22; return { sig: d.getUint32(0, true), entries: d.getUint16(e + 10, true), firstName: new TextDecoder().decode(u.subarray(30, 30 + d.getUint16(26, true))), jpeg: u[30 + d.getUint16(26, true)] === 0xFF && u[31 + d.getUint16(26, true)] === 0xD8 }; })()`);
  t.ok('round2: several pages export as a ZIP of JPEG images', /-pages\.zip$/.test(ex.suggestedName) && zip.sig === 0x04034b50 && zip.entries === 3 && zip.firstName === 'basic-page-001.jpg' && zip.jpeg, JSON.stringify(zip));

  // printing with no printer set up says so instead of doing nothing
  await ev(`window.inkwellNative.__noPrinters = true`);
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS + "\nconst __p = window.inkwellNative; window.inkwellNative = Object.freeze({ ...__p, printers: async () => [] });" });
  await waitFor(`document.querySelectorAll('#pages .page').length === 3`);
  await ev(`document.querySelector('#btnPrint').click()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast.error')].some(x => /No printers are set up/.test(x.textContent))`);
  t.ok('round2: with no printer set up, Print explains what to do', true);
  t.ok('round2: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('round2: no CSP violations', csp.length === 0, csp.join(' | '));
}
