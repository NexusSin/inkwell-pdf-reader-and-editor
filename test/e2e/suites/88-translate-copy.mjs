// Save translated copy: the Translate panel's button that writes a new PDF in the chosen language, laid out as the
// original (src/app.js, "translated copy"). The bridge is the mock in mocks.mjs, whose translation.typeset draws the
// blocks with pdf-lib in place of the desktop app's hidden window (electron/typeset.js; electron/smoke.js makes real
// copies in French and Arabic and checks them with poppler). The translations come from the real French to English
// model in the model cache. Here: the button, the download question it shares with the panel, the progress card with
// Stop, the name in the save dialog, the summary and Open the copy, the open document left as it was, and scanned pages.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { desktopBridge } from '../mocks.mjs';
import { ROOT, sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { fetchModelPair } from '../../../scripts/translation.mjs';

const q = s => JSON.stringify(s);
const RESET = `localStorage.setItem('inkwell.translateTo', '"en"'); localStorage.setItem('inkwell.toolsPanel', 'false');\n`;
const fixture = name => readFileSync(join(ROOT, 'test', 'e2e', 'fixtures', name));
// The progress card's line of text, each time it changes.
const WATCH = `window.__progress = []; new MutationObserver(() => { const s = document.querySelector('.tr-copy [role=status]');
  if (s && s.textContent !== window.__progress.at(-1)) window.__progress.push(s.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true }); true`;

// The text of each page of a PDF, read with pdf.js in Node.
async function pagesText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const out = [];
    for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map(it => it.str).join(' ').replace(/\s+/g, ' '));
    return out;
  } finally { await doc.destroy(); }
}

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await fetchModelPair({ from: 'fr', to: 'en' });   // the real model, into the model cache (once)
  const calls = name => ev(`window.__native.calls.filter(c => c[0] === ${q(name)})`);
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' | ')`);
  const exported = async () => Buffer.from(await ev('Array.from(window.__native.exported || [])'));
  const clean = async label => {
    t.ok(`translated copy: ${label}: no console errors`, b.errors.length === 0, b.errors.join(' | '));
    const csp = await ev('window.__csp'); t.ok(`translated copy: ${label}: no CSP violations`, csp.length === 0, csp.join(' | '));
  };
  const desktop = async (doc, models) => {
    await open('app/index.html', { before: RESET + desktopBridge({ ready: [doc], models }) + PAGE_HELPERS });
    await waitFor(`document.querySelectorAll('#pages .page').length > 0 && !!document.querySelector('#pages .page canvas')`, 30000);
    await ev(`window.__native.fire('menu', 'translate')`);
    await waitFor(`!document.querySelector('#translatePanel').hidden && document.querySelector('#trTo').options.length > 10 && !document.querySelector('#trCopyPdf').hidden`, 20000);
    await ev(WATCH);
  };
  const summary = () => waitFor(`!!document.querySelector('.tr-summary') || [...document.querySelectorAll('#toasts .toast.error')].length > 0`, 90000);
  const dialogOf = sel => ev(`(() => { const d = document.querySelector(${q(sel)})?.closest('[role=dialog]'); return d && { title: d.querySelector('h2').textContent, modal: d.getAttribute('aria-modal'),
    text: d.querySelector(${q(sel)}).innerText, buttons: [...d.querySelectorAll('.sheet-foot .btn')].map(x => x.textContent) }; })()`);

  // ---- the button, the copy and its name, the summary; the open document stays as it was
  await desktop('french', ['fr_en']);
  const btn = await ev(`(() => { const x = document.querySelector('#trCopyPdf'); return { text: x.textContent, title: x.title, type: x.type, inFoot: !!x.closest('.tr-foot') }; })()`);
  t.ok('translated copy: the Translate panel has a "Save translated copy…" button', btn.text === 'Save translated copy…' && btn.title === 'Save a copy of the PDF in the chosen language, laid out as the original'
    && btn.type === 'button' && btn.inFoot, JSON.stringify(btn));
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const card = await dialogOf('.tr-summary');
  t.ok('translated copy: it ends with a summary: the name it was saved under, with Open the copy and Done', card?.title === 'Translated copy saved' && card.modal === 'true'
    && /^Saved french \(English\)\.pdf, in English\./.test(card.text) && card.buttons.join() === 'Open the copy,Done', JSON.stringify(card));
  const exp = await calls('exportFile');
  t.ok('translated copy: the new PDF goes through the save dialog, named after the language', exp.length === 1 && exp[0][1].suggestedName === 'french (English).pdf', JSON.stringify(exp));
  const progress = await ev('window.__progress');
  t.ok('translated copy: a progress card counts the pages', progress.includes('Page 1 of 1') && progress.includes('Setting the pages…'), JSON.stringify(progress));
  const req = await ev(`window.__native.typeset.map(r => ({ lang: r.lang, pages: r.pages.map(p => ({ w: p.w, h: p.h, text: p.blocks.map(b => b.spans.map(s => s.text).join('')) })) }))`);
  t.ok('translated copy: the page is sent to be set as blocks of translated text, at the page\'s size', req.length === 1 && req[0].lang === 'en' && req[0].pages.length === 1
    && req[0].pages[0].w === 612 && req[0].pages[0].h === 792 && /annual report is ready/i.test(req[0].pages[0].text.join(' ')) && !/rapport/i.test(req[0].pages[0].text.join(' ')), JSON.stringify(req));
  const [text] = await pagesText(await exported());
  t.ok('translated copy: the saved PDF has the translation and not the original words', /annual report is ready/i.test(text) && !/rapport annuel|réunion/i.test(text), text);
  await b.screenshot('translate-copy-summary');
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Open the copy').click()`);
  t.ok('translated copy: Open the copy opens the saved file in a new window', JSON.stringify(await calls('openInNewWindow')) === '[["openInNewWindow","id-export"]]', JSON.stringify(await calls('openInNewWindow')));
  t.ok('translated copy: the open document is not changed or marked as changed', await ev(`window.__native.dirty`) === false && await ev(`document.querySelector('#dirtyDot').hidden`)
    && /Le rapport annuel est prêt/.test(await ev(`document.querySelector('#pages .page .textLayer').textContent`)) && await ev(`document.querySelectorAll('#pages .page').length`) === 1);
  await ev(`window.__native.fire('menu', 'save-as')`);
  await waitFor(`window.__native.saves.length === 1`);
  t.ok('translated copy: ...and saving it still writes the original bytes', Buffer.from(await ev('Array.from(window.__native.saves[0])')).equals(fixture('french.pdf')));
  await clean('one page');

  // ---- the download question, as for the panel: Cancel makes nothing
  await desktop('french', []);
  const cancel = () => ev(`[...document.querySelectorAll('.modal:not([hidden]) .tr-dl .sheet-foot .btn')].find(x => x.textContent === 'Cancel').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) .tr-dl')`, 20000);   // the panel's own question, for the page it shows
  await cancel();
  await waitFor(`!document.querySelector('.modal:not([hidden]) .tr-dl') && /one-time download/.test(document.querySelector('#trBody').innerText)`);
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) .tr-dl')`, 20000);
  t.ok('translated copy: a language not on this computer yet asks before its one-time download', /^Download French\?/.test(await ev(`document.querySelector('.modal:not([hidden]) .tr-dl').innerText`)));
  await cancel();
  await waitFor(`!document.querySelector('#trCopyPdf').disabled`);
  t.ok('translated copy: ...and Cancel downloads, sets and saves nothing', !(await calls('translation.download')).length && !(await calls('translation.typeset')).length && !(await calls('exportFile')).length);
  await clean('download question');

  // ---- progress over several pages, and Stop: nothing is saved
  await desktop('french3', ['fr_en']);
  await ev(`window.__native.tr.typesetHold = true; document.querySelector('#trCopyPdf').click()`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'translation.typeset')`, 60000);
  const held = await ev(`(() => { const d = document.querySelector('.tr-copy'); return { title: d.querySelector('h2').textContent, role: d.getAttribute('role'), status: d.querySelector('[role=status]').textContent,
    now: d.querySelector('[role=progressbar]').getAttribute('aria-valuenow'), buttons: [...d.querySelectorAll('.sheet-foot .btn')].map(x => x.textContent), busy: document.querySelector('#trCopyPdf').disabled }; })()`);
  t.ok('translated copy: the progress card goes page by page, with Stop', held.title === 'Translating into English' && held.role === 'dialog' && held.status === 'Setting the pages…' && held.now === '67'
    && held.buttons.join() === 'Stop' && held.busy, JSON.stringify(held));
  const steps = await ev('window.__progress');
  t.ok('translated copy: ..."Page 1 of 3", "Page 2 of 3", "Page 3 of 3"', ['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3'].every(x => steps.includes(x)), JSON.stringify(steps));
  await b.screenshot('translate-copy-progress');
  await ev(`[...document.querySelectorAll('.tr-copy .sheet-foot .btn')].find(x => x.textContent === 'Stop').click()`);
  const stopping = await ev(`({ text: document.querySelector('.tr-copy [role=status]').textContent, off: document.querySelector('.tr-copy .sheet-foot .btn').disabled })`);
  await ev(`window.__native.tr.typesetHold = false; window.__native.tr.releaseTypeset()`);
  await waitFor(`!document.querySelector('.tr-copy') && /Stopped/.test([...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' '))`, 30000);
  t.ok('translated copy: Stop stops it, and nothing is saved', stopping.text === 'Stopping…' && stopping.off && /Stopped\. Nothing was saved\./.test(await toasts())
    && !(await calls('exportFile')).length && !(await ev(`document.querySelector('#trCopyPdf').disabled`)), JSON.stringify(stopping));
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const three = await pagesText(await exported());
  t.ok('translated copy: run again, every page is translated', three.length === 3 && /annual report/i.test(three[0]) && /meeting/i.test(three[1]) && /sales/i.test(three[2]) && !three.some(p => /rapport|réunion|ventes/i.test(p)), JSON.stringify(three));
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
  await clean('three pages');

  // ---- scanned pages stay as they are, and the summary says so
  await desktop('scanned-mix', ['fr_en']);
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const scan = await dialogOf('.tr-summary');
  t.ok('translated copy: a scan with only a hidden text layer, and a scan with no text, are kept and listed', /Kept as they were, because their words are part of a picture \(a scan\): page 2\./.test(scan?.text)
    && /No text to translate on page 3\./.test(scan?.text), JSON.stringify(scan));
  const mix = await pagesText(await exported()), sent = await ev(`window.__native.typeset.map(r => r.pages.length)`);
  t.ok('translated copy: ...only the page with visible text is set again; the scan keeps its hidden text', JSON.stringify(sent) === '[1]' && mix.length === 3 && /annual report/i.test(mix[0])
    && /Rapport de maintenance du trimestre/.test(mix[1]) && !mix[2].trim(), JSON.stringify({ sent, mix }));
  await b.screenshot('translate-copy-scan');
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
  await clean('scanned pages');

  // ---- not in the web edition, which cannot set pages
  await open('app/index.html', { before: RESET + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length > 0`);
  await sleep(300);
  t.ok('translated copy: without the desktop app the button stays hidden', await ev(`document.querySelector('#trCopyPdf').hidden`));
  await clean('web edition');
}
