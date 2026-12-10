// Read aloud (with a stand-in speech engine), measuring, and preferences (theme, page colours, units).
// The stand-in plays a build without the natural voice's model files (like the web edition), so reading goes to the
// system voices; 75-voice tests the natural voice.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

export const FAKE_SPEECH = `
window.__spoken = [];
Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
  getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test-voice', default: true, localService: true }],
  speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); },
  cancel() {}, pause() { window.__paused = true; }, resume() { window.__paused = false; }, addEventListener() {},
} });
window.SpeechSynthesisUtterance = function (text) { this.text = text; };
const fetch0 = window.fetch.bind(window);
window.fetch = (u, o) => String(u).includes('vendor/models.json') ? Promise.resolve(new Response('', { status: 404 })) : fetch0(u, o);`;

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const menuPick = label => ev(`(() => { document.querySelector('#btnMore').click(); [...document.querySelectorAll('.menu .menu-item')].find(x => x.querySelector('.ml').textContent === ${JSON.stringify(label)}).click(); })()`);
  await open('app/index.html', { before: FAKE_SPEECH + desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 3`);
  await ev(`localStorage.removeItem('inkwell.prefs')`);
  await ev(`T.settle(0)`);

  // read aloud
  await menuPick('Read this page');
  await waitFor(`window.__spoken.length > 0 && document.querySelector('#readBar').hidden`);
  const spoken = await ev(`window.__spoken.join(' ')`);
  t.ok('tools: read this page speaks its text', /Basic document, page 1/.test(spoken) && /quick brown fox/.test(spoken) && !/page 2/.test(spoken), spoken.slice(0, 120));
  await ev(`window.__spoken = []`);
  await menuPick('Read to the end');
  await waitFor(`/page 3/.test(window.__spoken.join(' ')) && document.querySelector('#readBar').hidden`);
  t.ok('tools: read to the end goes through every page', /page 1[\s\S]*page 2[\s\S]*page 3/.test(await ev(`window.__spoken.join(' ')`)));
  await ev(`document.querySelector('#btnPrev').click(); document.querySelector('#btnPrev').click()`); await ev(`T.settle(0)`);

  // measuring: a distance across half the page width (306 pt = 10.8 cm) and a 4.32 x 2.79 cm area
  await ev(`T.tool('measure')`);
  await ev(`T.drag(0, [0.1, 0.5], [0.6, 0.5])`); await sleep(150);
  const dist = await ev(`[...T.page(0).querySelectorAll('.m-label')].map(x => x.textContent)`);
  t.ok('tools: distance is measured in cm', dist[0] === '10.8 cm', JSON.stringify(dist));
  await ev(`document.querySelector('[data-measure="area"]').click()`);
  await ev(`T.click(0, [0.1, 0.6]); T.click(0, [0.3, 0.6]); T.click(0, [0.3, 0.7]); T.click(0, [0.1, 0.7]); T.click(0, [0.1, 0.7], 2)`); await sleep(150);
  const labels = await ev(`[...T.page(0).querySelectorAll('.m-label')].map(x => x.textContent)`);
  t.ok('tools: area is measured in square cm', labels.includes('12.1 cm²'), JSON.stringify(labels));
  await ev(`T.tool('select')`);

  // preferences: inches, dark theme, high-contrast pages
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))`);
  await waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Preferences'`);
  await ev(`(() => { const m = document.querySelector('.modal:not([hidden])'); const set = (label, v) => { const s = m.querySelector('[aria-label="' + label + '"]'); s.value = v; }; set('Theme', 'dark'); set('Page colours', 'contrast'); set('Units', 'in'); [...m.querySelectorAll('.sheet-foot .btn')].find(x => x.textContent === 'Save').click(); })()`);
  await waitFor(`document.documentElement.dataset.theme === 'dark'`);
  await ev(`T.settle(0)`);
  const px = await ev(`(() => { const c = T.page(0).querySelector('.cv canvas'); const d = c.getContext('2d').getImageData(5, 5, 1, 1).data; return [d[0], d[1], d[2]]; })()`);
  t.ok('tools: high-contrast page colours draw the page on black', px[0] < 30 && px[1] < 30 && px[2] < 30, JSON.stringify(px));
  t.ok('tools: existing measurements keep their units', (await ev(`[...T.page(0).querySelectorAll('.m-label')].map(x => x.textContent)`)).includes('10.8 cm'));
  await ev(`T.tool('measure'); document.querySelector('[data-measure="distance"]').click()`);
  await ev(`T.drag(0, [0.1, 0.8], [0.6, 0.8])`); await sleep(150);
  t.ok('tools: new measurements use the new units', (await ev(`[...T.page(0).querySelectorAll('.m-label')].map(x => x.textContent)`)).includes('4.25 in'));
  await ev(`T.tool('select')`);

  // saved as measurement annotations whose text is the value
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`);
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  await waitFor(`window.__native.saves.length === 1`);
  const anns = await ev(`T.annots(window.__native.saves[0])`);
  t.ok('tools: measurements saved with their values', anns.some(a => a.subtype === 'Line' && a.contents === '10.8 cm') && anns.some(a => a.subtype === 'Polygon' && a.contents === '12.1 cm²') && anns.some(a => a.contents === '4.25 in'), JSON.stringify(anns.map(a => a.subtype + ':' + a.contents)));
  await ev(`localStorage.removeItem('inkwell.prefs')`);
  t.ok('tools: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('tools: no CSP violations', csp.length === 0, csp.join(' | '));
}
