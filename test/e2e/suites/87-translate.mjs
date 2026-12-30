// Translate: the panel on the right and its entry points (the All tools tile, the Tools menu command, the selection
// pop-up), the download question with its progress bar and Cancel, the remembered language, Copy and Save as text,
// a page with no text, following the page being read, Translate all pages with Stop, and Remove in Preferences. The
// bridge is the mock in mocks.mjs; the model it hands over is the real French-to-English one, from the model cache
// (fetched once, like the voice model), so the translations here come from the real engine (src/translate-worker.js).
// electron/smoke.js tests the main process's side: the downloads, their checks and the cache.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { fetchModelPair } from '../../../scripts/translation.mjs';

const q = s => JSON.stringify(s);
const CARD = '.modal:not([hidden]) .tr-dl';
// Copy goes to a stand-in clipboard, which the test can read.
const CLIPBOARD = `window.__copied = null; if (navigator.clipboard) navigator.clipboard.writeText = async t => { window.__copied = t; };\n`;
const RESET = `localStorage.removeItem('inkwell.translateTo'); localStorage.setItem('inkwell.toolsPanel', 'false');\n`;

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await fetchModelPair({ from: 'fr', to: 'en' });   // the real model, into the model cache (once)
  const calls = name => ev(`window.__native.calls.filter(c => c[0] === ${q(name)})`);
  const panelOpen = () => ev(`!document.querySelector('#translatePanel').hidden`);
  const body = () => ev(`document.querySelector('#trBody').innerText`);
  const press = label => ev(`[...document.querySelectorAll(${q(CARD + ' .sheet-foot .btn')})].find(x => x.textContent === ${q(label)}).click()`);
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' | ')`);
  const pick = (id, value) => ev(`(() => { const s = document.querySelector(${q(id)}); s.value = ${q(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const clean = async label => {
    t.ok(`translate: ${label}: no console errors`, b.errors.length === 0, b.errors.join(' | '));
    const csp = await ev('window.__csp'); t.ok(`translate: ${label}: no CSP violations`, csp.length === 0, csp.join(' | '));
  };
  const desktop = (ready, models = []) => open('app/index.html', { before: RESET + CLIPBOARD + desktopBridge({ ready, models }) + PAGE_HELPERS });

  // ---- the All tools tile opens the panel, which takes the right side from the other panels
  await desktop(['french']);
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 0`);
  await ev(`document.querySelector('#btnMoreTools').click()`);
  await waitFor(`!!document.querySelector('.tool-tile[data-cmd="translate"]')`);
  t.ok('translate: All tools has a Translate tile, under Review', await ev(`(() => { const tile = document.querySelector('.tool-tile[data-cmd="translate"]'); return tile.textContent === 'Translate' && tile.closest('.tools-sec').querySelector('h3').textContent === 'Review'; })()`));
  await ev(`document.querySelector('.tool-tile[data-cmd="translate"]').click()`);
  await waitFor(`!!document.querySelector(${q(CARD)})`, 10000);
  t.ok('translate: the tile opens the panel and closes All tools', await panelOpen() && await ev(`document.querySelector('#toolsPanel').hidden`));

  // ---- the first time French is needed: the question, in Inkwell's own dialog
  const ask = await ev(`(() => { const c = document.querySelector(${q(CARD)}); return { title: c.querySelector('h2').textContent, text: c.querySelector('.upd-body').innerText,
    buttons: [...c.querySelectorAll('.sheet-foot .btn')].map(x => x.textContent), dialog: c.getAttribute('role') === 'dialog' && c.getAttribute('aria-modal') === 'true' }; })()`);
  t.ok('translate: French asks before its one-time download, with its size', ask.title === 'Download French?' && /^French translation needs a one-time download of about 24 MB\. Download\?/.test(ask.text)
    && ask.text.includes('stays on this computer') && ask.buttons.join() === 'Cancel,Download' && ask.dialog, JSON.stringify(ask));
  t.ok('translate: the panel already shows the detected language', await ev(`document.querySelector('#trFrom').selectedOptions[0].textContent`) === 'Detected: French');
  await b.screenshot('translate-ask');
  await press('Cancel');
  await waitFor(`!document.querySelector(${q(CARD)}) && /one-time download/.test(document.querySelector('#trBody').innerText)`);
  t.ok('translate: Cancel downloads nothing; the panel says what is missing, with a Download button', !(await calls('translation.download')).length
    && /French translation needs a one-time download of about 24 MB\./.test(await body()) && await ev(`!!document.querySelector('#trBody .btn.primary')`), await body());
  await sleep(500);
  t.ok('translate: ...and does not ask again on its own', !(await ev(`!!document.querySelector(${q(CARD)})`)));

  // ---- Download, with a progress bar; Cancel stops it
  await ev(`document.querySelector('#trBody .btn.primary').click()`);
  await waitFor(`!!document.querySelector(${q(CARD)})`);
  await ev(`window.__native.tr.hold = true`);
  await press('Download');
  await waitFor(`document.querySelector(${q(CARD + ' .upd-bar')})?.getAttribute('aria-valuenow') === '40'`);
  const dl = await ev(`(() => { const c = document.querySelector(${q(CARD)}); return { title: c.querySelector('h2').textContent, meta: [...c.querySelectorAll('.upd-meta span')].map(x => x.textContent),
    width: c.querySelector('.upd-fill').style.width, buttons: [...c.querySelectorAll('.sheet-foot .btn')].map(x => x.textContent) }; })()`);
  t.ok('translate: the download shows a progress bar in percent and MB, with Cancel', dl.title === 'Downloading French' && dl.meta[0] === '40%' && /^\d+(\.\d)? MB of 24 MB$/.test(dl.meta[1])
    && dl.width === '40%' && dl.buttons.join() === 'Cancel', JSON.stringify(dl));
  t.ok('translate: the main process is asked for exactly the French to English model', JSON.stringify(await calls('translation.download')) === '[["translation.download",["fr_en"]]]', JSON.stringify(await calls('translation.download')));
  await b.screenshot('translate-progress');
  await press('Cancel');
  await waitFor(`!document.querySelector(${q(CARD)})`);
  t.ok('translate: Cancel stops the download', (await calls('translation.cancel')).length === 1 && /one-time download/.test(await body()));

  await ev(`window.__native.tr.hold = false; document.querySelector('#trBody .btn.primary').click()`);
  await waitFor(`!!document.querySelector(${q(CARD)})`);
  await press('Download');
  await waitFor(`!!document.querySelector('#trBody .tr-para')`, 60000);
  // the real engine and the real model: French in, English out
  const done = await ev(`({ head: document.querySelector('#trBody .tr-page').textContent, text: [...document.querySelectorAll('#trBody .tr-para')].map(x => x.textContent).join(' ') })`);
  t.ok('translate: once downloaded, the page is translated, offline, by the real engine', done.head === 'Page 1 · French to English' && /annual report is ready/i.test(done.text) && /patience/i.test(done.text), JSON.stringify(done));
  t.ok('translate: ...after a note that the download is done', /French is downloaded/.test(await toasts()));
  t.ok('translate: the model went to the worker through the bridge', JSON.stringify(await calls('translation.model')) === '[["translation.model","fr_en"]]', JSON.stringify(await calls('translation.model')));
  t.ok('translate: the PDF itself is not changed', await ev(`window.__native.dirty`) === false && await ev(`!document.querySelector('#dirtyDot') || document.querySelector('#dirtyDot').hidden`));
  await b.screenshot('translate-done');

  // ---- Copy and Save as text
  await ev(`document.querySelector('#trCopy').click()`);
  await waitFor(`window.__copied !== null`);
  t.ok('translate: Copy copies the page translation', /^The annual report is ready/.test(await ev('window.__copied')) && /Copied/.test(await toasts()), await ev('window.__copied'));
  await ev(`document.querySelector('#trSave').click()`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'exportFile')`, 30000);
  const saved = await ev(`({ call: window.__native.calls.find(c => c[0] === 'exportFile')[1], text: new TextDecoder().decode(window.__native.exported) })`);
  t.ok('translate: Save as text writes every page, named after the language', saved.call.suggestedName === 'french (English).txt' && /^\[Page 1\]\nThe annual report is ready/.test(saved.text), JSON.stringify(saved));

  // ---- the selection pop-up translates just what is selected
  await ev(`T.selectText(0, 1)`); await sleep(150);
  await waitFor(`!document.querySelector('#selMenu').hidden`);
  t.ok('translate: the selection pop-up has Translate', await ev(`!document.querySelector('#selMenu [data-mark="translate"]').hidden`));
  await ev(`document.querySelector('#selMenu [data-mark="translate"]').click()`);
  await waitFor(`!!document.querySelector('#trSel .tr-para')`, 30000);
  const sel = await ev(`({ head: document.querySelector('#trSel .tr-sel-head span').textContent, src: document.querySelector('#trSel .tr-sel-src').textContent, text: document.querySelector('#trSel .tr-para').textContent })`);
  t.ok('translate: ...and the panel shows that selection translated, above the page', sel.head === 'Selected text · French to English' && sel.src === 'Le rapport annuel est prêt.' && /annual report/i.test(sel.text) && !/patience/i.test(sel.text), JSON.stringify(sel));
  await ev(`document.querySelector('#trSel [aria-label="Close the selected text"]').click()`);
  t.ok('translate: the selection card closes', await ev(`document.querySelector('#trSel').hidden`));

  // ---- one panel on the right at a time
  await ev(`document.querySelector('#btnComments').click()`);
  t.ok('translate: the comments list takes its place', !(await panelOpen()) && await ev(`!document.querySelector('#commentsPanel').hidden`));
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`!document.querySelector('#translatePanel').hidden`);
  t.ok('translate: the Tools menu command opens it again, and the comments list closes', await ev(`document.querySelector('#commentsPanel').hidden`));
  await waitFor(`!!document.querySelector('#trBody .tr-para')`, 30000);
  t.ok('translate: ...showing the translation straight away', /annual report/i.test(await body()));
  await ev(`document.querySelector('#btnMoreTools').click()`);
  t.ok('translate: All tools takes its place too', !(await panelOpen()) && await ev(`!document.querySelector('#toolsPanel').hidden`));
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`!document.querySelector('#translatePanel').hidden`);
  await ev(`document.querySelector('#translatePanel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  t.ok('translate: Escape closes the panel', !(await panelOpen()));
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`!document.querySelector('#translatePanel').hidden`);

  // ---- the To language is remembered; a language through English needs its second model
  await pick('#trTo', 'de');
  await waitFor(`!!document.querySelector(${q(CARD)})`, 10000);
  const de = await ev(`document.querySelector(${q(CARD)}).innerText`);
  t.ok('translate: French to German goes through English, so it asks for the German model only', /Download German\?/.test(de) && /German translation needs a one-time download of about \d+ MB/.test(de) && /English to German/.test(de), de);
  await press('Cancel');
  t.ok('translate: the To language is remembered', await ev(`JSON.parse(localStorage.getItem('inkwell.translateTo'))`) === 'de');
  await clean('first document');

  await open('app/index.html', { before: CLIPBOARD + desktopBridge({ ready: ['french'], models: ['fr_en'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 0`);
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`!document.querySelector('#translatePanel').hidden && document.querySelector('#trTo').options.length > 10`);
  t.ok('translate: ...and back the next time', await ev(`document.querySelector('#trTo').value`) === 'de' && await ev(`document.querySelector('#trTo').selectedOptions[0].textContent`) === 'German');
  t.ok('translate: the pickers list the most used languages first, then the others', await ev(`[...document.querySelectorAll('#trTo optgroup')].map(g => g.label + ':' + g.children.length).join()`) === 'Most used:16,More languages:42'
    && await ev(`[...document.querySelector('#trTo optgroup').children].map(o => o.textContent).join()`) === 'English,Spanish,French,German,Italian,Portuguese,Dutch,Polish,Russian,Ukrainian,Turkish,Arabic,Chinese (Simplified),Japanese,Korean,Hindi');
  await waitFor(`!!document.querySelector(${q(CARD)})`, 10000);
  await press('Cancel');
  await pick('#trTo', 'en');
  await waitFor(`!!document.querySelector('#trBody .tr-para')`, 30000);
  t.ok('translate: a model already on this computer is used without asking', !(await calls('translation.download')).length && /annual report/i.test(await body()));
  await pick('#trFrom', 'fr');
  t.ok('translate: From can be set by hand', await ev(`document.querySelector('#trFrom').value`) === 'fr');
  await clean('remembered language');

  // ---- it follows the page being read; Translate all pages, with its progress and Stop
  await open('app/index.html', { before: RESET + desktopBridge({ ready: ['mixed'], models: ['fr_en'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 2`);
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`/already in English/.test(document.querySelector('#trBody').innerText)`, 20000);
  t.ok('translate: an English page is already in English', (await body()).startsWith('Page 1'));
  await ev(`document.querySelector('#btnNext').click()`);
  await waitFor(`/^Page 2 · French to English/.test(document.querySelector('#trBody').innerText)`, 30000);
  t.ok('translate: the panel follows the page', /annual report/i.test(await body()));
  await ev(`document.querySelector('#btnPrev').click()`);
  await waitFor(`/^Page 1/.test(document.querySelector('#trBody').innerText)`, 30000);
  await ev(`document.querySelector('#trAll').click()`);
  await waitFor(`/Translated 2 pages/.test([...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' '))`, 60000);
  t.ok('translate: Translate all pages goes through every page', await ev(`!document.querySelector('#trAll').hidden && document.querySelector('#trProgress').hidden`));
  // Stop, while the second page waits for its model
  await open('app/index.html', { before: RESET + desktopBridge({ ready: ['mixed'], models: [] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 2`);
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`/already in English/.test(document.querySelector('#trBody').innerText)`, 20000);
  await ev(`document.querySelector('#trAll').click()`);
  await waitFor(`!!document.querySelector(${q(CARD)})`, 20000);
  const progress = await ev(`({ shown: !document.querySelector('#trProgress').hidden, text: document.querySelector('#trProgressText').textContent, now: document.querySelector('#trBar').getAttribute('aria-valuenow'), save: document.querySelector('#trSave').disabled })`);
  t.ok('translate: Translate all pages shows its progress and asks for the model a page needs', progress.shown && progress.text === 'Translating page 2 of 2' && progress.now === '50' && progress.save, JSON.stringify(progress));
  await b.screenshot('translate-all');
  await ev(`document.querySelector('#trStop').click()`);
  await press('Cancel');
  await waitFor(`document.querySelector('#trProgress').hidden`, 20000);
  t.ok('translate: Stop ends it, and nothing was downloaded', await ev(`!document.querySelector('#trAll').hidden`) && !(await calls('translation.download')).length);
  await clean('all pages');

  // ---- a page without text says so, and offers Make searchable
  await open('app/index.html', { before: RESET + desktopBridge({ ready: ['scan'], models: ['fr_en'] }) + PAGE_HELPERS });
  await waitFor(`!!T.page(0)?.querySelector('.cv canvas')`);
  await ev(`window.__native.fire('menu', 'translate')`);
  await waitFor(`/no text to translate/.test(document.querySelector('#trBody').innerText)`, 20000);
  t.ok('translate: a scanned page has no text to translate, and Make searchable is offered', /This page has no text to translate\. If it is a scan, Make searchable can recognise its text first\./.test(await body())
    && await ev(`[...document.querySelectorAll('#trBody .btn')].map(x => x.textContent).join()`) === 'Make searchable', await body());
  await ev(`[...document.querySelectorAll('#trBody .btn')].find(x => x.textContent === 'Make searchable').click()`);
  await waitFor(`!document.querySelector('#cfModal').hidden`, 20000);
  t.ok('translate: ...which asks to recognise the scanned page', /Recognise the text on 1 page/.test(await ev(`document.querySelector('#cfTitle').textContent`)));
  await ev(`document.querySelector('#cfModal [data-close]').click()`);
  await clean('no text');

  // ---- Preferences: the downloaded languages, their size, and Remove
  await open('app/index.html', { before: RESET + desktopBridge({ ready: ['french'], models: ['fr_en', 'en_fr', 'de_en'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 1`);
  await ev(`window.__native.fire('menu', 'preferences')`);
  await waitFor(`document.querySelectorAll('.tr-models .tr-model').length === 2`);
  const rows = await ev(`[...document.querySelectorAll('.tr-models .tr-model')].map(r => [r.querySelector('.name').textContent, r.querySelector('.size').textContent, r.querySelector('.btn').textContent])`);
  t.ok('translate: Preferences lists the downloaded languages, with their size and a Remove button', JSON.stringify(rows) === '[["French","71 MB","Remove"],["German","36 MB","Remove"]]', JSON.stringify(rows));
  await b.screenshot('translate-preferences');
  await ev(`document.querySelector('.tr-models .btn[aria-label="Remove French"]').click()`);
  await waitFor(`document.querySelectorAll('.tr-models .tr-model').length === 1`);
  t.ok('translate: Remove takes that language off this computer', JSON.stringify(await calls('translation.remove')) === '[["translation.remove","fr"]]' && /Removed French/.test(await toasts()));
  await ev(`document.querySelector('.tr-models .btn[aria-label="Remove German"]').click()`);
  await waitFor(`/None yet/.test(document.querySelector('.tr-models').textContent)`);
  t.ok('translate: with none left, it says how they come', /Translate downloads each language the first time it is needed/.test(await ev(`document.querySelector('.tr-models').textContent`)));
  await ev(`document.querySelector('.modal:not([hidden]) .sheet-head .btn').click()`);
  await clean('preferences');

  // ---- hidden with no document; not in the web edition
  await open('app/index.html', { before: RESET + desktopBridge({ ready: [], recent: [] }) + PAGE_HELPERS });
  await waitFor(`!!document.querySelector('.empty.home')`);
  await ev(`window.__native.fire('menu', 'translate')`); await sleep(300);
  t.ok('translate: with no document open there is nothing to translate', await ev(`getComputedStyle(document.querySelector('#translatePanel')).display === 'none'`));
  await open('app/index.html', { before: RESET + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length > 0`);
  await ev(`document.querySelector('#btnMoreTools').click()`);
  await waitFor(`!document.querySelector('#toolsPanel').hidden`); await sleep(300);
  t.ok('translate: without the desktop app there is no Translate tile', await ev(`!document.querySelector('.tool-tile[data-cmd="translate"]') && document.querySelectorAll('.tools-panel .tool-tile').length === 19`));
  t.ok('translate: ...and no Translate in the selection pop-up', await ev(`document.querySelector('#selMenu [data-mark="translate"]').hidden`));
  await clean('web edition');
}
