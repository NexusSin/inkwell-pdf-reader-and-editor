// Page layouts, rotate view, actual size, marquee zoom, previous/next view, full screen and read mode.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const menuPick = label => ev(`(() => { document.querySelector('#btnMore').click(); const it = [...document.querySelectorAll('.menu .menu-item')].find(x => x.querySelector('.ml').textContent === ${JSON.stringify(label)}); it.click(); })()`);
  const tops = () => ev(`[...document.querySelectorAll('#pages .page')].map(p => p.hidden ? null : p.offsetTop)`);
  const key = (k, o = {}) => ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(o)} }))`);
  await open('app/index.html', { before: desktopBridge({ ready: ['rich'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 4`);
  await ev(`T.settle(0)`);

  await menuPick('Two pages, scrolling'); await sleep(300);
  let tp = await tops();
  t.ok('view: two pages side by side', tp[0] === tp[1] && tp[2] === tp[3] && tp[2] > tp[0], JSON.stringify(tp));
  await menuPick('Show the cover page alone'); await sleep(300);
  tp = await tops();
  t.ok('view: the cover page stands alone', tp[0] < tp[1] && tp[1] === tp[2], JSON.stringify(tp));
  await menuPick('Show the cover page alone'); await sleep(200);

  await menuPick('Single page'); await sleep(300);
  t.ok('view: single page shows one page', JSON.stringify((await tops()).map(x => x !== null)) === '[true,false,false,false]');
  await ev(`document.querySelector('#btnNext').click()`); await sleep(200);
  t.ok('view: next shows page 2 alone', JSON.stringify((await tops()).map(x => x !== null)) === '[false,true,false,false]');
  await menuPick('Two pages'); await sleep(300);
  await ev(`document.querySelector('#btnNext').click()`); await sleep(200);
  t.ok('view: two pages turns by spread', JSON.stringify((await tops()).map(x => x !== null)) === '[false,false,true,true]', JSON.stringify(await tops()));
  await menuPick('Single page, scrolling'); await sleep(300);

  // rotate view: on screen only
  const dims0 = await ev(`(() => { const p = T.page(0); return [p.offsetWidth, p.offsetHeight]; })()`);
  await menuPick('Rotate view clockwise'); await sleep(300);
  const dims1 = await ev(`(() => { const p = T.page(0); return [p.offsetWidth, p.offsetHeight]; })()`);
  t.ok('view: rotate view turns the pages on screen', dims1[0] > dims1[1] && dims0[1] > dims0[0], JSON.stringify([dims0, dims1]));
  t.ok('view: rotate view leaves the document unchanged', await ev(`window.__native.dirty !== true`));
  await menuPick('Rotate view counterclockwise'); await sleep(300);

  // actual size and marquee zoom
  await ev(`(() => { const s = document.querySelector('#zoomSel'); s.value = 'actual'; s.dispatchEvent(new Event('change')); })()`); await sleep(200);
  const w1 = await ev(`T.page(0).offsetWidth`);
  t.ok('view: actual size is 96 dpi (612 pt = 816 px)', Math.abs(w1 - 816) <= 2, String(w1));
  await ev(`document.querySelector('#btnMarquee').click()`);
  await ev(`T.drag(0, [0.1, 0.1], [0.3, 0.2])`); await sleep(300);
  const w2 = await ev(`T.page(0).offsetWidth`);
  t.ok('view: marquee zoom enlarges the area', w2 > w1 * 2, `${w1} -> ${w2}`);
  await key('Escape'); await ev(`T.tool('select')`);
  await ev(`(() => { const s = document.querySelector('#zoomSel'); s.value = 'width'; s.dispatchEvent(new Event('change')); })()`); await sleep(200);

  // previous/next view after a jump
  await key('End'); await sleep(200);
  t.ok('view: End goes to the last page', await ev(`document.querySelector('#pageNum').value === '4'`));
  await key('ArrowLeft', { altKey: true }); await sleep(250);
  t.ok('view: Previous view returns from the jump', await ev(`document.querySelector('#pageNum').value === '1'`), await ev(`document.querySelector('#pageNum').value`));
  await key('ArrowRight', { altKey: true }); await sleep(250);
  t.ok('view: Next view goes forward again', await ev(`document.querySelector('#pageNum').value === '4'`));
  await key('Home'); await sleep(150);

  // full screen and read mode
  await key('l', { ctrlKey: true }); await sleep(300);
  t.ok('view: Ctrl+L presents the document', await ev(`document.documentElement.classList.contains('presenting') && getComputedStyle(document.querySelector('.toolbar')).display === 'none'`));
  await key('ArrowRight'); await sleep(150);
  t.ok('view: arrow keys turn pages when presenting', await ev(`document.querySelector('#pageNum').value === '2'`));
  await key('Escape'); await sleep(300);
  t.ok('view: Esc leaves full screen and restores the layout', await ev(`!document.documentElement.classList.contains('presenting') && document.querySelector('#pages').dataset.layout === 'continuous'`));
  await key('h', { ctrlKey: true }); await sleep(200);
  t.ok('view: Ctrl+H read mode hides the tools', await ev(`document.documentElement.classList.contains('reading') && getComputedStyle(document.querySelector('.toolbar')).display === 'none' && !document.querySelector('#btnExitRead').hidden`));
  await key('Escape'); await sleep(150);
  t.ok('view: Esc leaves read mode', await ev(`!document.documentElement.classList.contains('reading')`));
  t.ok('view: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('view: no CSP violations', csp.length === 0, csp.join(' | '));
}
