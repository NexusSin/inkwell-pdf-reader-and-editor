// The look-and-tools round: the desktop app's own title bar and its menus, tool options on their own row, handles on
// an item a tool just placed, the colour panel, stamps you make, the larger choice of signature styles, and saved
// signatures offered straight from the Sign button.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  // with no document open there are no tools to show; they come with the document
  await open('app/index.html', { before: desktopBridge({ ready: [], recent: [] }) + PAGE_HELPERS });
  await waitFor(`!!document.querySelector('.empty.home')`);
  t.ok('round3: the home screen shows no tools, options or tools panel', await ev(`['.toolbar', '#opts', '#toolsPanel', '#btnSave', '#btnUndo', '#btnSearch', '#btnComments'].every(q => getComputedStyle(document.querySelector(q)).display === 'none')`));
  await ev(`[...document.querySelectorAll('.empty.home .btn')].find(x => x.textContent === 'Try the sample').click()`);
  await waitFor(`document.querySelectorAll('#pages .page').length > 0`);
  t.ok('round3: they appear when a document opens', await ev(`getComputedStyle(document.querySelector('.toolbar')).display !== 'none'`));
  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  // earlier suites share this browser profile: start with no saved signatures, initials or stamps
  await ev(`['inkwell.signatures', 'inkwell.initials', 'inkwell.stamps'].forEach(k => localStorage.removeItem(k))`);

  // ---- the title bar
  await waitFor(`document.querySelectorAll('#menubar button').length === 6`);
  t.ok('round3: the desktop app draws its own title bar, with the menus in it', await ev(`document.documentElement.classList.contains('native-chrome') && [...document.querySelectorAll('#menubar button')].map(x => x.textContent).join('|') === 'File|Edit|View|Document|Window|Help'`));
  t.ok('round3: the title bar sends its colours for the window buttons', await ev(`window.__native.calls.some(c => c[0] === 'titleBar' && /^#[0-9A-F]{6}$/i.test(c[1].color) && /^#[0-9A-F]{6}$/i.test(c[1].symbolColor))`));
  t.ok('round3: Save sits by the file name; Open and Print are in the File menu', await ev(`!!document.querySelector('.topbar .file #btnSave') && getComputedStyle(document.querySelector('#btnOpen')).display === 'none' && getComputedStyle(document.querySelector('#btnPrint')).display === 'none'`));
  await ev(`document.querySelector('#menubar button').click()`);
  await waitFor(`!!document.querySelector('.menu.menubar-menu')`);
  const fileMenu = await ev(`[...document.querySelectorAll('.menu.menubar-menu .menu-item .ml, .menu.menubar-menu .menu-head')].map(x => x.textContent)`);
  t.ok('round3: the File menu shows the native items, a submenu as a heading', JSON.stringify(fileMenu) === JSON.stringify(['Open…', 'Open Recent', 'basic.pdf', 'Print…']), JSON.stringify(fileMenu));
  await ev(`[...document.querySelectorAll('.menu.menubar-menu .menu-item')].find(x => x.textContent.includes('Print…')).click()`);
  await sleep(100);
  t.ok('round3: picking a menu item runs it through the native menu', await ev(`window.__native.calls.some(c => c[0] === 'menuPick' && c[1] === '0.4') && !document.querySelector('.menu')`));

  // ---- tools: options on their own row; Measure and the date under More tools
  t.ok('round3: tool options are a row of their own, not part of the tools', await ev(`!document.querySelector('.toolbar #opts') && document.querySelector('#opts').previousElementSibling.classList.contains('toolbar')`));
  await ev(`T.tool('shape')`);
  t.ok('round3: with Shapes on, the tools row does not scroll sideways', await ev(`(() => { const tb = document.querySelector('.toolbar'); return tb.scrollWidth <= tb.clientWidth + 1 && !document.querySelector('#opts').hidden && document.querySelector('#optTitle').textContent === 'Shape'; })()`));
  await ev(`document.querySelector('#toolsPanel').hidden && document.querySelector('#btnMoreTools').click()`);   // it remembers being open
  await waitFor(`!document.querySelector('#toolsPanel').hidden`);
  t.ok("round3: All tools offers Measure and today's date among the tools", await ev(`(() => { const l = [...document.querySelectorAll('.tools-panel .tool-tile span')].map(x => x.textContent); return l.includes('Measure') && l.includes('Today’s date') && l.length >= 19; })()`));
  await ev(`document.querySelector('.tools-panel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  t.ok('round3: Escape in the panel closes it and leaves the tool on', await ev(`document.querySelector('#toolsPanel').hidden && document.querySelector('#viewer').dataset.tool === 'shape'`));
  await ev(`document.querySelector('#btnMoreTools').click()`); await waitFor(`!document.querySelector('#toolsPanel').hidden`);
  await ev(`document.querySelector('#btnMoreTools').click()`);
  t.ok('round3: pressing the button again closes the panel', await ev(`document.querySelector('#toolsPanel').hidden && document.querySelector('#btnMoreTools').getAttribute('aria-expanded') === 'false'`));
  await ev(`document.querySelector('#btnMoreTools').click()`); await waitFor(`!document.querySelector('#toolsPanel').hidden`);
  t.ok('round3: All tools is docked on the right of the pages', await ev(`(() => { const el = document.querySelector('#toolsPanel'), p = el.getBoundingClientRect(), v = document.querySelector('#viewer').getBoundingClientRect(); return getComputedStyle(el).position === 'static' && p.left >= v.right - 1 && p.right <= innerWidth + 1 && el.querySelectorAll('.tool-tile').length === 19; })()`));
  await ev(`document.querySelector('#btnComments').click()`);
  t.ok('round3: the comments list takes its place on the right', await ev(`document.querySelector('#toolsPanel').hidden && !document.querySelector('#commentsPanel').hidden`));
  await ev(`document.querySelector('#btnComments').click()`);

  // ---- a shape just drawn is selected, with eight handles, while the tool stays on; its handles size it
  await ev(`T.drag(0, [0.2, 0.55], [0.4, 0.65])`);
  await waitFor(`T.page(0).querySelectorAll('.sel-handle').length === 8`, 4000).catch(() => {});
  t.ok('round3: a shape just drawn shows its eight handles, with the Shapes tool still on', await ev(`T.page(0).querySelectorAll('.sel-handle').length === 8 && document.querySelector('#viewer').dataset.tool === 'shape'`), JSON.stringify(await ev(`({ handles: document.querySelectorAll('.sel-handle').length, sel: document.querySelectorAll('.sel').length, bar: document.querySelectorAll('.sel-bar').length, tool: document.querySelector('#viewer').dataset.tool, shapes: T.page(0).querySelectorAll('.sh rect, .sh ellipse, svg rect').length })`)));
  const drag = (sel, dx, dy) => ev(`(() => {
    const hd = T.page(0).querySelector(${JSON.stringify(sel)}), r = hd.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const o = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 };
    hd.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: x, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x + ${dx / 2}, clientY: y + ${dy / 2} }));
    window.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x + ${dx}, clientY: y + ${dy} }));
    window.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0, clientX: x + ${dx}, clientY: y + ${dy} }));
    return true;
  })()`);
  const frame = () => ev(`(() => { const s = T.page(0).querySelector('.sel'); return s ? [s.offsetLeft, s.offsetTop, s.offsetWidth, s.offsetHeight] : null; })()`);
  const f0 = await frame();
  await drag('.sel-handle[data-h="se"]', 40, 30);
  const f1 = await frame();
  await drag('.sel-handle[data-h="nw"]', -20, -10);
  const f2 = await frame();
  t.ok('round3: the corner handle makes the shape larger', f0 && f1 && Math.abs(f1[2] - f0[2] - 40) < 3 && Math.abs(f1[3] - f0[3] - 30) < 3, JSON.stringify([f0, f1]));
  t.ok('round3: the opposite corner grows it up and to the left', f2 && Math.abs(f2[0] - f1[0] + 20) < 3 && Math.abs(f2[1] - f1[1] + 10) < 3 && Math.abs(f2[2] - f1[2] - 20) < 3, JSON.stringify([f1, f2]));

  // ---- the colour panel: sixty shades, and the colour picked shows in the row and on the shape
  await ev(`document.querySelector('#swMore').click()`);
  await waitFor(`!!document.querySelector('.cpick')`);
  t.ok('round3: More colors shows ten hues in six shades', await ev(`document.querySelectorAll('.cpick-grid .sw').length`) === 60);
  const picked = await ev(`(() => { const s = document.querySelectorAll('.cpick-grid .sw')[34]; const c = getComputedStyle(s).backgroundColor.match(/\\d+/g).map(Number); s.click(); return '#' + c.map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase(); })()`);
  await sleep(100);
  t.ok("round3: the picked colour becomes the shape's and is ticked in the row", await ev(`(() => { const c = document.querySelector('#swatches .sw-custom'); return !!c && c.getAttribute('aria-checked') === 'true' && c.dataset.hex.toUpperCase() === ${JSON.stringify(picked)} && [...T.page(0).querySelectorAll('[stroke]')].some(e => e.getAttribute('stroke').toUpperCase() === ${JSON.stringify(picked)}); })()`), picked);
  t.ok('round3: the colour is kept as a recent one', await ev(`JSON.parse(localStorage.getItem('inkwell.recentColors') || '[]')[0]`) === picked);

  // ---- form marks: a star, its size from the row and from its handles
  await ev(`T.tool('mark'); document.querySelector('#optMark [data-markkind="star"]').click()`);
  await ev(`T.click(0, [0.7, 0.6])`);
  await waitFor(`T.page(0).querySelectorAll('.sel-handle').length === 4`, 4000).catch(() => {});
  t.ok('round3: a mark just placed has four corner handles', await ev(`T.page(0).querySelectorAll('.sel-handle').length`) === 4);
  const m0 = await frame();
  await ev(`(() => { const s = document.querySelector('#optSize'); s.value = '28'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(100);
  const m1 = await frame();
  t.ok('round3: the Size choice makes the mark just placed twice as large', m0 && m1 && Math.abs((m1[3] - 8) / (m0[3] - 8) - 2) < 0.15, JSON.stringify([m0, m1]));

  // ---- stamps you make
  await ev(`T.tool('select'); document.querySelector('#btnStamp').click()`);
  await waitFor(`document.querySelectorAll('.stamp-grid button').length === 12`);
  await ev(`(() => { const i = document.querySelector('[aria-label="Stamp text"]'); i.value = 'paid in full'; i.dispatchEvent(new Event('input')); [...document.querySelectorAll('.stamp-maker [data-style]')].find(x => x.dataset.style === 'solid').click(); [...document.querySelectorAll('.stamp-maker .btn')].find(x => x.textContent === 'Save to your stamps').click(); })()`);
  await waitFor(`document.querySelectorAll('.mystamp').length === 1`);
  t.ok('round3: a stamp you make is kept, in capitals, with its colour and style', await ev(`(() => { const s = JSON.parse(localStorage.getItem('inkwell.stamps'))[0]; return s.text === 'PAID IN FULL' && s.style === 'solid' && /^#[0-9A-F]{6}$/i.test(s.color); })()`));
  t.ok('round3: the standard stamps are still all there', await ev(`document.querySelectorAll('.stamp-grid button').length`) === 12);
  await ev(`document.querySelector('.mystamp .use').click()`);
  await sleep(150);
  t.ok('round3: your stamp is placed like the others', await ev(`document.querySelector('#viewer').dataset.tool === 'place'`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  // ---- signatures: thirteen typed styles; a saved one is offered straight from Sign
  await ev(`T.tool('select'); document.querySelector('#btnSign').click()`);
  await waitFor(`!document.querySelector('#sigModal').hidden`);
  await ev(`document.querySelector('#tab-type').click(); const n = document.querySelector('#sigName'); n.value = 'Robin Bauer'; n.dispatchEvent(new Event('input'))`);
  t.ok('round3: typed signatures come in thirteen styles', await ev(`document.querySelectorAll('#fontPick button').length`) === 13);
  t.ok('round3: a new signature is kept for next time unless you say not to', await ev(`document.querySelector('#sigRemember').checked`) === true);
  await ev(`[...document.querySelectorAll('#fontPick button')][4].click(); document.querySelector('#sigUse').click()`);
  await waitFor(`document.querySelector('#sigModal').hidden`);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); T.tool('select')`);
  await ev(`document.querySelector('#btnSign').click()`);
  await waitFor(`!!document.querySelector('.menu.sig-menu')`, 3000).catch(() => {});
  t.ok('round3: Sign offers the saved signature as a picture, and a new one', await ev(`!!document.querySelector('.menu.sig-menu .mi-img') && [...document.querySelectorAll('.menu.sig-menu .menu-item .ml')].some(x => x.textContent === 'New signature…')`));
  await ev(`document.querySelector('.menu.sig-menu .menu-item').click()`);
  await sleep(100);
  t.ok('round3: a click on it places it', await ev(`document.querySelector('#viewer').dataset.tool === 'place'`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  t.ok('round3: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('round3: no CSP violations', csp.length === 0, csp.join(' | '));
  await b.send('Emulation.clearDeviceMetricsOverride');
}
