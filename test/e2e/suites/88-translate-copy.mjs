// Save translated copy: the Translate panel's button that writes a new PDF in the chosen language, laid out as the
// original (src/app.js, "translated copy"). The bridge is the mock in mocks.mjs, whose translation.typeset draws the
// blocks with pdf-lib in place of the desktop app's hidden window (electron/typeset.js; electron/smoke.js makes real
// copies in French and Arabic and checks them with poppler). The translations come from the real French to English
// model in the model cache. Here: the button, the download question it shares with the panel, the progress card with
// Stop, the name in the save dialog, the summary and Open the copy, the open document left as it was, scanned pages,
// and a paper set with LaTeX (test/e2e/latex) into French with the real English to French model: the original's fonts
// asked for by PostScript name, every line at its original's size, justified, the mathematics and links kept.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { desktopBridge } from '../mocks.mjs';
import { ROOT, sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { TOC_ROWS, TOC_TITLE_X } from '../fixtures.mjs';
import { fetchDictionary, fetchModelPair } from '../../../scripts/translation.mjs';

const q = s => JSON.stringify(s);
const RESET = (to = 'en') => `localStorage.setItem('inkwell.translateTo', '"${to}"'); localStorage.setItem('inkwell.toolsPanel', 'false');\n`;
const fixture = name => readFileSync(join(ROOT, 'test', 'e2e', 'fixtures', name));
// The progress card's line of text, each time it changes.
const WATCH = `window.__progress = []; new MutationObserver(() => { const s = document.querySelector('.tr-copy [role=status]');
  if (s && s.textContent !== window.__progress.at(-1)) window.__progress.push(s.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true }); true`;

// Every piece of text of a PDF (string, font's PostScript name, size), and its links (each with the page it leads to).
async function model(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const items = [], links = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i); await pg.getOperatorList();
      for (const it of (await pg.getTextContent()).items) if (it.str.trim()) items.push({ s: it.str, f: String(pg.commonObjs.get(it.fontName)?.name || '').replace(/^[A-Z]{6}\+/, ''), z: Math.hypot(it.transform[2], it.transform[3]) });
      for (const a of await pg.getAnnotations()) if (a.subtype === 'Link') {
        let to = null;
        try { const d = typeof a.dest === 'string' ? await doc.getDestination(a.dest) : a.dest; if (d) to = await doc.getPageIndex(d[0]); } catch {}
        links.push({ url: a.url || null, to });
      }
    }
    return { items, links, pages: doc.numPages };
  } finally { await doc.destroy(); }
}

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
  await fetchModelPair({ from: 'fr', to: 'en' });   // the real models, into the model cache (once)
  await fetchModelPair({ from: 'en', to: 'fr' });
  await fetchModelPair({ from: 'sq', to: 'en' });
  await fetchDictionary('en');   // the English spelling dictionary, which the test server hands to the bridge
  const calls = name => ev(`window.__native.calls.filter(c => c[0] === ${q(name)})`);
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' | ')`);
  const exported = async () => Buffer.from(await ev('Array.from(window.__native.exported || [])'));
  const clean = async label => {
    t.ok(`translated copy: ${label}: no console errors`, b.errors.length === 0, b.errors.join(' | '));
    const csp = await ev('window.__csp'); t.ok(`translated copy: ${label}: no CSP violations`, csp.length === 0, csp.join(' | '));
  };
  const desktop = async (doc, models, to = 'en') => {
    await open('app/index.html', { before: RESET(to) + desktopBridge({ ready: [doc], models }) + PAGE_HELPERS });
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

  // ---- a table of contents: each level's numbers, titles and page numbers stay at their tab stops
  await desktop('toc-fr', ['fr_en']);
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const tocBlocks = await ev(`window.__native.typeset.flatMap(r => r.pages.flatMap(p => p.blocks.map(b => ({ x: +b.x.toFixed(1), y: Math.round(b.y), text: b.spans.map(s => s.text).join('').trim() }))))`);
  const rowsOut = [...tocBlocks.reduce((m, b) => m.set(b.y, [...(m.get(b.y) || []), b]), new Map())].sort((a, b2) => a[0] - b2[0]).map(([, bs]) => bs.sort((a, b2) => a.x - b2.x)).filter(bs => /^([0-9]|v)$/.test(bs.at(-1).text));
  const rowsNum = rowsOut.filter(bs => !['8', '10', '11'].includes(bs.at(-1).text));   // (the wrapped entries' rows: checked below)
  // (rows with a page number: an entry that wraps has its number on its last line, under its title's first line)
  const numbered = TOC_ROWS.filter(r => r[3] && (r[0] || r[1] === 72) && r[0] !== '2.3.1');   // (the wrapped entries and the row closed up under one: below)
  const tocOff = numbered.map(([num, x, , page], k) => {
    const bs = rowsNum[k] || [], want = num ? [x, TOC_TITLE_X[x], 520] : [x, 520];
    return bs.length === want.length && bs.every((b, j) => Math.abs(b.x - want[j]) < 1) && bs.at(-1).text === page && (num ? bs[0].text === num : /\p{L}/u.test(bs[0].text) && (x !== 72 || /^\p{L}+$/u.test(bs[0].text))) ? null : { k, want, got: bs };
  }).filter(Boolean);
  const y22 = tocBlocks.find(b => b.text === '2.2')?.y ?? 0, y221 = tocBlocks.find(b => b.text === '2.2.1')?.y ?? 0;
  const wrapped = tocBlocks.filter(b => Math.abs(b.x - 151) < 1 && /\p{L}/u.test(b.text) && b.y >= y22 - 4 && b.y < y221 - 1);
  t.ok('translated copy: a table of contents keeps each level\'s number, title and page number where they were, a one-word entry whole',
    rowsNum.length === numbered.length && !tocOff.length && !/gestion|mémoire|système/.test(tocBlocks.map(b => b.text).join(' ')), JSON.stringify({ rows: rowsOut.length, off: tocOff.slice(0, 3) }));
  t.ok('translated copy: a contents entry that wraps is one entry: its title goes on under itself, its page number on its last line',
    tocBlocks.some(b => b.text === '2.2' && Math.abs(b.x - 117) < 1) && wrapped.length === 2 && wrapped[1].y - wrapped[0].y > 10 && wrapped[1].y - wrapped[0].y < 20 && tocBlocks.some(b => b.text === '8' && Math.abs(b.y - wrapped[1].y) < 3), JSON.stringify({ wrapped, rows: rowsOut.map(bs => bs.map(b => b.text).join(' | ')) }));
  // the paragraph in Calibri, not embedded: Carlito stands in for it (same metrics), or the summary names the package
  const tocSum = (await dialogOf('.tr-summary'))?.text || '', carlito = !!(await createRequire(import.meta.url)('../../../electron/fonts.js').find('Carlito-Regular'));
  t.ok(`translated copy: a font that is not installed is set in its stand-in, and the summary says which and how it matches (${carlito ? 'Carlito installed' : 'Carlito not installed'})`,
    carlito ? /Calibri → Carlito \(Carlito-Regular\), same metrics/.test(tocSum) : /Calibri → Carlito, same metrics \(on Linux, the fonts-crosextra-carlito package\)/.test(tocSum), tocSum);
  const t23 = tocBlocks.find(b => b.text === '2.3'), p10 = tocBlocks.find(b => b.text === '10'), p11 = tocBlocks.find(b => b.text === '11'), r231 = tocBlocks.find(b => b.text === '2.3.1');
  t.ok('translated copy: a contents entry whose translation fits one line has its page number on that line, and the rows below close up',
    t23 && p10 && r231 && p11 && Math.abs(p10.y - t23.y) < 3 && Math.abs(r231.y - t23.y - 18) < 3 && Math.abs(p11.y - r231.y) < 3, JSON.stringify({ t23, p10, r231, p11 }));
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
  await clean('table of contents');

  // ---- abbreviations the document defines take the new language's form everywhere; HPC, NASA and a code do not
  for (const [doc, model, to, map, other] of [['abbr-sq', 'sq_en', 'en', { IA: 'AI', BE: 'EU', OBSH: 'WHO' }, 'en'], ['abbr-en', 'en_fr', 'fr', { AI: 'IA', EU: 'UE', WHO: 'OMS' }, 'fr']]) {
    await desktop(doc, [model], to);
    await ev(`document.querySelector('#trCopyPdf').click()`);
    await summary();
    const sum = (await dialogOf('.tr-summary'))?.text || '', [txt] = await pagesText(await exported());
    const count = w => (txt.match(new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, 'gu')) || []).length;
    const wrong = Object.entries(map).filter(([a, b]) => count(a) || count(b) < 2);
    t.ok(`translated copy (abbreviations, ${doc} into ${to}): each defined abbreviation is written in the new language's form, every time, and the summary lists them`,
      !wrong.length && Object.entries(map).every(([a, b]) => sum.includes(`${a} → ${b} (`)) && /^Abbreviations: /m.test(sum), JSON.stringify({ wrong, txt, sum }));
    if (to === 'en') t.ok('translated copy (abbreviations): one long form per abbreviation: NUMA is "Non-Uniform Memory Access" wherever it is spelled out', /NUMA/.test(txt) && /Non-Uniform Memory Access/.test(txt) && !/Not Equal|Unequal/i.test(txt), txt);
    t.ok(`translated copy (abbreviations, ${doc} into ${to}): HPC (already the international form), NASA and the code MPI_Init stay as written`,
      count('HPC') >= 2 && count('NASA') === 1 && /MPI_Init/.test(txt) && !/HPC →|NASA →/.test(sum), JSON.stringify({ txt, sum, other }));
    await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
    await clean(`abbreviations ${doc}`);
  }

  // ---- the rules that set a translation's abbreviations right, sentence by sentence: what the Albanian to English
  // model wrote in a thesis (the first of each pair), the Albanian it translated (the second), and what the copy must
  // say (the third). The rules are general ones (src/app.js, trAcronymText): none of these sentences is named in them.
  const ACRONYM_FIXES = [
    ['Exploration involves a theoretical examination of the integration of emerging technologies, such as “non-volatile memory” technologies, in (NVM) existing HPC memory management practices.',
      'Eksplorimi përfshin një shqyrtim teorik të integrimit të teknologjive në zhvillim, si teknologjitë e “memorjes jo-volatile” (NVM), në praktikat ekzistuese të menaxhimit të memories HPC.',
      'Exploration involves a theoretical examination of the integration of emerging technologies, such as “non-volatile memory” (NVM) technologies, in existing HPC memory management practices.'],
    ['Innovations like Non-Volatile Memory Technologies, (NVM) High Band Memory (HBM), and the integration of machine learning algorithms are transforming traditional approaches.',
      'Inovacionet si Teknologjitë e Memories Jo-Volatile (NVM), Kujtesa me Bandë të Lartë (HBM), dhe integrimi i algoritmeve të mësimit të makinës po transformojnë qasjet tradicionale.',
      'Innovations like Non-Volatile Memory (NVM) Technologies, High-Bandwidth Memory (HBM), and the integration of machine learning algorithms are transforming traditional approaches.'],
    ['High Performance (HPC) calculation relies on advanced algorithms designed to make the most of the computing power of hardware resources.',
      'Llogaritja me performancë të lartë (HPC) mbështetet në algoritme të avancuara të dizajnuara për të shfrytëzuar sa më mirë fuqinë llogaritëse të burimeve harduerike.',
      'High Performance Computing (HPC) relies on advanced algorithms designed to make the most of the computing power of hardware resources.'],
    ['For example, in the field of computational fluid dynamics, (CFD) the optimization of algorithms for the solution of Navier-Stokes equations has led to major improvements.',
      'Për shembull, në fushën e dinamikës kompjuterike të fluideve (CFD), optimizimi i algoritmeve për zgjidhjen e ekuacioneve Navier-Stokes ka çuar në përmirësime të mëdha.',
      'For example, in the field of computational fluid dynamics (CFD), the optimization of algorithms for the solution of Navier-Stokes equations has led to major improvements.'],
    ['Another approach is the use of conscious memory management techniques NUMA for, which minimize the latency of memory access.',
      'Një qasje tjetër është përdorimi i teknikave të menaxhimit të memories të ndërgjegjshme për NUMA, të cilat minimizojnë latencën e qasjes në memorie.',
      'Another approach is the use of conscious memory management techniques for NUMA, which minimize the latency of memory access.'],
    ['Similarly, the use of data structures that optimally exploit the GPU memory hierarchy can significantly improve the performance of HPC applications that run on. GPU',
      'Në mënyrë të ngjashme, përdorimi i strukturave të të dhënave që shfrytëzojnë në mënyrë optimale hierarkinë e memories së GPU-së mund të përmirësojë ndjeshëm performancën e aplikacioneve HPC që ekzekutohen në GPU.',
      'Similarly, the use of data structures that optimally exploit the GPU memory hierarchy can significantly improve the performance of HPC applications that run on GPUs.'],
    ['Modern processors include advanced features to support efficient memory management, such as Transactional Memory (TM) and Direct Memory (DMA) Access.',
      'Procesorët modernë përfshijnë veçori të avancuara për të mbështetur menaxhimin efikas të memories, si Memoria Transaksionale (TM) dhe Qasja Direkte në Memorje (DMA).',
      'Modern processors include advanced features to support efficient memory management, such as Transactional Memory (TM) and Direct Memory Access (DMA).'],
    ['They promise to fill the gap between traditional volatile storage (DRAM) and non-volatile storage (SSD) NVM. It offers the speed of the DRAM with the stability of SSDs.',
      'Ato premtojnë të mbushin hendekun midis ruajtjes tradicionale të paqëndrueshme (DRAM) dhe ruajtjes jo të paqëndrueshme (SSD). NVM ofron shpejtësinë e DRAM me stabilitetin e SSD-ve.',
      'They promise to fill the gap between traditional volatile storage (DRAM) and non-volatile storage (SSD). NVM offers the speed of the DRAM with the stability of SSDs.'],
    // (the noun Albanian sets after an abbreviation that names its kind, set before it; a long form the model wrote
    // in another order, and one in the plural, the one long form in the same number)
    ['This minimizes latency by utilizing the locality of memory references in architectures NUMA (63).',
      'Kjo minimizon latencën duke shfrytëzuar lokalitetin e referencave të memories në arkitekturat NUMA (63).',
      'This minimizes latency by utilizing the locality of memory references in NUMA architectures (63).'],
    ['Technologies such as 3D XPoint, Phase-Change Memory (PCM) and RAM resistant (ReRAM) promise to fill the gap.',
      'Teknologjitë si 3D XPoint, phase-change memory (PCM) dhe resistive RAM (ReRAM) premtojnë të mbushin hendekun.',
      'Technologies such as 3D XPoint, Phase-Change Memory (PCM) and Resistive RAM (ReRAM) promise to fill the gap.'],
    ['Graphics Processing Units (GPU) have become a key component in HPC systems.',
      'Grafical Processing Units (GPU) janë bërë një komponent kyç në sistemet HPC.',
      'Graphics Processing Units (GPU) have become a key component in HPC systems.'],
  ];
  const fixed = await ev(`(async () => { const m = await import('/app/app.js'), job = { from: 'sq', to: 'en', abbr: m.trTableAbbr() };
    return ${q(ACRONYM_FIXES)}.map(([out, src]) => m.trAcronymText(job, out, src)); })()`);
  ACRONYM_FIXES.forEach(([out, , want], k) => t.ok(`translated copy (abbreviations): "${out.slice(0, 60)}…" is set right`, fixed[k] === want, JSON.stringify({ got: fixed[k], want })));
  // A word the model wrote twice running is written once, where the original repeats no word of substance (Albanian's
  // "të të dhënave" repeats a small word only); where the original repeats one, the copy may too
  const REPEATS = [
    ['With the shift from one-core to multi-core processing processing, there has been a display of more sophisticated techniques.',
      'Me kalimin nga përpunimi me një bërthamë në përpunimin me shumë bërthama, ka pasur një shfaqje të teknikave më të sofistikuara.',
      'With the shift from one-core to multi-core processing, there has been a display of more sophisticated techniques.'],
    ['It reduces fragmentation and makes the operations of allocating and more more predictable memory.',
      'Ai redukton fragmentimin dhe i bën operacionet e alokimit dhe çalokimit të memories më të parashikueshme, si për të të dhënat.',
      'It reduces fragmentation and makes the operations of allocating and more predictable memory.'],
    ['It was very, very fast: fast fast enough.', 'Ishte shumë, shumë i shpejtë: i shpejtë shpejtë mjaftueshëm.', 'It was very, very fast: fast fast enough.'],
  ];
  const once = await ev(`import('/app/app.js').then(m => ${q(REPEATS)}.map(([out, src]) => m.trNoRepeats(out, src)))`);
  REPEATS.forEach(([out, , want], k) => t.ok(`translated copy: a word written twice by the model ${want === out ? 'stays twice where the original repeats one too' : 'is written once'} ("${out.slice(0, 50)}…")`, once[k] === want, JSON.stringify({ got: once[k], want })));
  // ---- the spelling check: the real English dictionary, in its worker. Each misspelling the offline model made in a
  // thesis is fixed where the fix is plain (one word a letter away); nothing else is touched: a word that is right, one
  // the original itself writes (English terms in an Albanian thesis), a name, an abbreviation, a code, an address
  const SPELL = [
    ['The lattency and scalpability of the tbles in memory alocation matter.', 'The latency and scalability of the tables in memory allocation matter.'],
    ['Algorithts for the 99th percentil improve appliability across hieraries.', 'Algorithms for the 99th percentile improve applicability across hierarchies.'],
    ['Its predicability helps. Escalability and Lattency are key.', 'Its predictability helps. Scalability and Latency are key.'],
    // (left as they are: the original's words throughput, middleware, multithreaded and Helbecque; HPC and OpenMP;
    // MPI_Init; an address; and stationry, which has two fixes a letter away: stationary and stationery)
    ['Helbecque measured throughput of multithreaded middleware with HPC and OpenMP, MPI_Init and https://example.org/tbles, using stationry tools.',
      'Helbecque measured throughput of multithreaded middleware with HPC and OpenMP, MPI_Init and https://example.org/tbles, using stationry tools.'],
    // (words right that the dictionary lacks: a known word with an ending or a prefix, a British spelling; a phrase it
    // does not know; and a misspelling one edit from two words, Refining and Refraining, which is listed, not guessed)
    ['Genomic topologies stay uncontained in neighbouring modelling, avant-garde work. Refrining algorithms helps.',
      'Genomic topologies stay uncontained in neighbouring modelling, avant-garde work. Refrining algorithms helps.'],
    // (the document's own words elsewhere, in this form or another, which support each fix above, and settle "tbles"
    // and "alocation" between their one-letter neighbours)
    ['Latency, scalability and hash tables matter: we allocate memory with an algorithm, measure percentiles, check applicability and predictability, and keep a hierarchy.',
      'Latency, scalability and hash tables matter: we allocate memory with an algorithm, measure percentiles, check applicability and predictability, and keep a hierarchy.'],
    // (a fix one edit away that the document does not support, a real word that would hide the mistake: not made, the
    // word listed with it as a suggestion; "Decorement" was "decoherence", "coalescy" "coalescing")
    ['Quantum Decorement is hard, as is the coalescy of memory access.', 'Quantum Decorement is hard, as is the coalescy of memory access.'],
  ];
  const spelt = await ev(`(async () => {
    const m = await import('/app/app.js'), job = { from: 'sq', to: 'en' };
    const pages = [{ lines: [{ text: 'Ky studim mat throughput në middleware multithreaded (Helbecque).' }], names: new Set(['Helbecque']) }];
    job.spell = await m.trSpellStart(job, pages);
    if (!job.spell.ready) return { why: job.spell.why };
    job.spell.retried = 99;   // (no translating again here: that needs the model)
    const paras = ${q(SPELL)}.map(([t]) => ({ out: [{ look: null, text: t }], parts: [{ k: 'text', text: t }] }));
    await m.trSpellCollect(job, paras, 7);
    await m.trSpellSettle(job);
    const sp = job.spell; m.trSpellStop(sp);
    return { out: paras.map(p => p.out[0].text), fixes: sp.fixes, flagged: sp.flagged };
  })()`);
  SPELL.forEach(([src, want], k) => t.ok(`translated copy (spelling): "${src.slice(0, 50)}…" ${src === want ? 'is left as it is' : 'is fixed'}`, spelt.out?.[k] === want, JSON.stringify({ got: spelt.out?.[k], want, why: spelt.why })));
  t.ok('translated copy (spelling): each fix the document supports is made and listed with its page; one it does not support is not made, and the word is listed to check with the fix as a suggestion',
    spelt.fixes?.length === 11 && spelt.fixes.every(f => f.page === 7) && JSON.stringify(spelt.flagged) === JSON.stringify([...['stationry', 'avant', 'garde', 'Refrining'].map(word => ({ page: 7, word })), { page: 7, word: 'Decorement', maybe: 'Decrement' }, { page: 7, word: 'coalescy', maybe: 'coalesce' }]), JSON.stringify({ fixes: spelt.fixes, flagged: spelt.flagged }));
  const choice = await ev(`import('/app/app.js').then(m => [
    m.trSpellChoice({ w: 'stationry', ok: false, missing: ['stationary', 'stationery'], doubled: [], sugg: ['stationary', 'stationery'], missing2: [] }),
    m.trSpellChoice({ w: 'paris', ok: false, missing: [], doubled: [], sugg: ['Paris'], missing2: [] }),
    m.trSpellChoice({ w: 'Lattency', ok: false, missing: [], doubled: ['latency'], sugg: ['Latency'], missing2: [] }),
    m.trSpellChoice({ w: 'tbles', ok: false, missing: ['tables'], doubled: [], sugg: ['tables', 'tales', 'tiles'], missing2: [] }),
    m.trSpellChoice({ w: 'tbles', ok: false, missing: ['tables'], doubled: [], sugg: ['tables', 'tales', 'tiles'], missing2: [] }, w => w === 'tables'),
    m.trSpellSkip('NUMA'), m.trSpellSkip('OpenMP'), m.trSpellSkip('x86'), m.trSpellSkip('throughput', { source: new Set(['throughput']) }), m.trSpellSkip('tbles')])`);
  t.ok('translated copy (spelling): two fixes a letter away, or a name for a word in lower case, are no fix, unless the document uses one of them only; the case is kept; names, abbreviations and the original\'s words are not checked',
    JSON.stringify(choice) === JSON.stringify([null, null, 'Latency', null, 'tables', true, true, true, true, false]), JSON.stringify(choice));
  // a damaged or hostile dictionary: one that is not a Hunspell dictionary is refused; one whose rules make it slow
  // (a pattern that takes for ever to match) is stopped when its answer is late, worker and all
  const hostile = await ev(`(async () => {
    const m = await import('/app/app.js'), out = {};
    const sp = { worker: new Worker('/app/spell-worker.js') };
    try { await m.trSpellCall(sp, { type: 'load', aff: 'SET UTF-8\\n', dic: '<html>not a dictionary</html>' }, 5000); out.bad = 'loaded'; } catch (e) { out.bad = e.message; }
    const sp2 = { worker: new Worker('/app/spell-worker.js') };
    await m.trSpellCall(sp2, { type: 'load', aff: 'SET UTF-8\\nICONV 1\\nICONV (a+)+b x\\n', dic: '1\\naaaa\\n' }, 5000);
    const t0 = Date.now();
    try { await m.trSpellCall(sp2, { type: 'look', words: ['aaaaaaaaaaaaaaaaaaaaaaac'] }, 1500); out.slow = 'answered'; } catch (e) { out.slow = e.message; }
    out.ms = Date.now() - t0; out.gone = sp2.worker === null;
    m.trSpellStop(sp);
    return out;
  })()`);
  t.ok('translated copy (spelling): a file that is not a Hunspell dictionary is refused, and a dictionary whose rules hang is stopped in time',
    /not a Hunspell dictionary/.test(hostile.bad) && /took too long/.test(hostile.slow) && hostile.ms < 4000 && hostile.gone, JSON.stringify(hostile));
  // ...and a sentence the model already wrote right is left as it was
  const kept = 'Memory management in High Performance Computing (HPC) systems, such as those with Non-Volatile Memory (NVM), is essential.';
  t.ok('translated copy (abbreviations): a sentence whose abbreviations are already right is left as it was', await ev(`import('/app/app.js').then(m => m.trAcronymText({ to: 'en', abbr: m.trTableAbbr() }, ${q(kept)}, ''))`) === kept);
  // Before translation, a definition's long form in Albanian, in any case and inflection, is the one long form; the
  // ones in another word order than the abbreviation's letters once their own translation says the same thing (as the
  // copy learns: trLearnLongForms); words before it that are not part of it stay ("sistemeve të")
  const LONG_FORMS = [
    ['Në fushën e llogaritjes me performancë të lartë (HPC), menaxhimi', 'Në fushën e High Performance Computing (HPC), menaxhimi'],
    ['strategjitë e sistemeve të kompjuterizimit me performancë të lartë (HPC).', 'strategjitë e sistemeve të High Performance Computing (HPC).'],
    ['e memories në kompjutimin me performancë të lartë (HPC), duke', 'e memories në High Performance Computing (HPC), duke'],
    ['mjediset e kompjuterëve me performancë të lartë (HPC)', 'mjediset e High Performance Computing (HPC)'],
    ['Llogaritja me Performancë të Lartë (HPC)', 'High Performance Computing (HPC)'],
    ['Menaxhimit të Memories në “High Performance Computing” (HPC)', 'Menaxhimit të Memories në “High Performance Computing” (HPC)'],
    ['si Fushat e Programueshme të Portave të Përgjithshme (FPGAs), janë', 'si Field-Programmable Gate Arrays (FPGAs), janë'],
    ['Memoria Transaksionale (TM) dhe Qasja Direkte në Memorje (DMA).', 'Transactional Memory (TM) dhe Direct Memory Access (DMA).'],
    ['Teknologjitë e Memories Jo-Volatile (NVM), Kujtesa me Bandë të Lartë (HBM), dhe', 'Teknologjitë e Non-Volatile Memory (NVM), High-Bandwidth Memory (HBM), dhe'],
    ['Metoda si efektiviteti i përdorimit të energjisë (PUE) ndihmojnë', 'Metoda si Power Usage Effectiveness (PUE) ndihmojnë'],
    ['Metodat përfshijnë koha mesatare deri në dështim (MTTF), koha mesatare për riparim (MTTR) dhe', 'Metodat përfshijnë Mean Time To Failure (MTTF), Mean Time To Repair (MTTR) dhe'],
    ['si shkallëzimi dinamik i tensionit dhe frekuencës (DVFS), dhe', 'si Dynamic Voltage and Frequency Scaling (DVFS), dhe'],
    ['zhvillimin e sistemeve të përpunimit masivisht paralel (MPP).', 'zhvillimin e sistemeve të Massively Parallel Processing (MPP).'],
    // (the long form's own words already, in another spelling: left for the model as written, and set to the one long
    // form after translation, trCanonApply)
    ['krahasuar me structure-of-arrays (SoA).', 'krahasuar me structure-of-arrays (SoA).'],
    // (an example in brackets, not a long form: its translation, "non-volatile storage", is no Solid-State Drive)
    ['midis ruajtjes tradicionale të paqëndrueshme (DRAM) dhe ruajtjes jo të paqëndrueshme (SSD).', 'midis ruajtjes tradicionale të paqëndrueshme (DRAM) dhe ruajtjes jo të paqëndrueshme (SSD).'],
  ];
  const learned = ['llogaritjes me performancë të lartë', 'kompjuterizimit me performancë të lartë', 'kompjutimin me performancë të lartë', 'kompjuterëve me performancë të lartë', 'Llogaritja me Performancë të Lartë',
    'Fushat e Programueshme të Portave të Përgjithshme', 'Qasja Direkte në Memorje', 'Kujtesa me Bandë të Lartë', 'efektiviteti i përdorimit të energjisë', 'koha mesatare deri në dështim', 'koha mesatare për riparim',
    'shkallëzimi dinamik i tensionit dhe frekuencës', 'përpunimit masivisht paralel', 'Memoria Transaksionale', 'Memories Jo-Volatile'];
  const subs = await ev(`(async () => { const m = await import('/app/app.js'), abbr = m.trTableAbbr();
    for (const [a, said] of [['HPC', 0], ['HPC', 1], ['HPC', 2], ['HPC', 3], ['HPC', 4], ['FPGA', 5], ['DMA', 6], ['HBM', 7], ['PUE', 8], ['MTTF', 9], ['MTTR', 10], ['DVFS', 11], ['MPP', 12], ['TM', 13], ['NVM', 14]])
      (abbr.get(a).orders ??= new Set()).add(${q(learned)}[said].normalize('NFD').replace(/\\p{M}/gu, '').toLowerCase().replace(/[\\s‐‑-]+/gu, ''));
    return ${q(LONG_FORMS)}.map(([src]) => m.trLongFormsIn(abbr, src)); })()`);
  LONG_FORMS.forEach(([src, want], k) => t.ok(`translated copy (abbreviations): before translation, "${src.slice(0, 50)}…" has the one long form`, subs[k] === want, JSON.stringify({ got: subs[k], want })));

  // ---- a report set by a word processor, into English: a contents entry that wraps stays one entry, the figure keeps
  // its place under its heading, a paragraph split by a page break stays justified, no citation or stop starts a line,
  // the bullets are the original's glyphs, the English bibliography is kept as it was drawn, the page numbers too
  await desktop('report-fr', ['fr_en']);
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const rep = await ev(`window.__native.typeset.flatMap(r => r.pages.flatMap((p, pi) => p.blocks.map(b => ({ x: +b.x.toFixed(1), y: Math.round(b.y), size: b.size, align: b.align, text: b.spans.map(s => s.text).join('').trim() }))))`);
  const repPages = await pagesText(await exported()), RM = await model(fixture('report-fr.pdf')), CM = await model(await exported());
  const fig = repPages.findIndex(t => /Figure 1/.test(t));
  t.ok('translated copy (word processor): the figure stays under its heading, on the same page, in reading order', fig >= 0 && /1\.1\s+\S[^]*Figure 1/.test(repPages[fig]), JSON.stringify(repPages.map(t => t.slice(0, 120))));
  const pageOf = (pages, re) => pages.findIndex(t => re.test(t));
  t.ok('translated copy (word processor): the figure stays on the page it was on', pageOf(repPages, /Figure 1/) === pageOf(await pagesText(fixture('report-fr.pdf')), /Figure 1/), JSON.stringify(repPages.map(t => t.slice(0, 60))));
  t.ok('translated copy (word processor): no line starts with a citation mark or a lone stop', !rep.some(b => /^\(\d+\)|^[.;:]$/.test(b.text)), JSON.stringify(rep.filter(b => /^\(\d+\)|^[.;:]$/.test(b.text))));
  t.ok('translated copy (word processor): running text is justified, never centred', rep.filter(b => b.size === 12 && b.align === 'fill').length > 10 && !rep.some(b => b.size === 12 && b.align === 'center' && b.text.length > 40), JSON.stringify(rep.filter(b => b.align === 'center').slice(0, 5)));
  const bullet = m => m.items.filter(i => i.s.trim() === '•').map(i => i.f);
  t.ok('translated copy (word processor): the bullets are drawn in the original\'s own glyphs and font', bullet(RM).length === 3 && JSON.stringify(bullet(CM)) === JSON.stringify(bullet(RM)), JSON.stringify({ orig: bullet(RM), copy: bullet(CM) }));
  t.ok('translated copy (word processor): the English bibliography is kept as it was drawn, not set again', /A\. Smith and B\. Jones\. Memory management in high performance computing systems/.test(repPages.join(' ')) && !rep.some(b => /Smith|Wilson|Brown/.test(b.text)), JSON.stringify(rep.filter(b => /Smith/.test(b.text))));
  // (each contents entry says what its heading says: the two are translated once, trTitles)
  // (an entry's number is in the contents' first column, where "1.1" is; its title on the same row after it)
  const numX = rep.find(b => b.text === '1.1')?.x;
  const entryOf = n => { const nb = rep.find(b => b.text === n && Math.abs(b.x - numX) < 2); return nb ? rep.filter(b => Math.abs(b.y - nb.y) < 2 && b.x > nb.x + 20 && /\p{L}{2}/u.test(b.text)).map(b => b.text)[0] : null; };
  const headOf = n => rep.find(b => b.text.startsWith(n + ' ') && /\p{L}{2}/u.test(b.text))?.text.slice(n.length + 1) ?? null;
  t.ok('translated copy (word processor): each contents entry is worded as the heading it points to', ['1', '1.1', '2'].every(n => entryOf(n) && entryOf(n) === headOf(n)),
    JSON.stringify(['1', '1.1', '2'].map(n => [entryOf(n), headOf(n)])));
  t.ok('translated copy (word processor): a contents entry that wraps has its page number on its last line', (() => { const n = rep.find(b => b.text === '1.2'); if (!n) return false; const lines = rep.filter(b => /\p{L}/u.test(b.text) && b.y >= n.y - 1 && b.y < n.y + 25 && b.x > n.x + 20); const last = lines.sort((a, c) => c.y - a.y)[0]; return lines.length === 2 && rep.some(b => b.text === '2' && Math.abs(b.y - last.y) < 2); })(), JSON.stringify(rep.filter(b => b.y < 300).map(b => [b.text.slice(0, 30), b.x, b.y])));
  // a list item's wrapped line starts at the item's text, not at its bullet (the third item wraps: "...themselves (9).")
  const cont = rep.find(b => /themselves|eux-mêmes/.test(b.text) && b.text.length < 40), firstL = cont && rep.filter(b => b.y < cont.y && cont.y - b.y < 20).sort((a, c) => c.y - a.y)[0];
  t.ok('translated copy (word processor): a list item\'s wrapped lines start at its text, not at its bullet', cont && firstL && cont.x > firstL.x + 5, JSON.stringify({ cont, firstL }));
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
  await clean('word processor report');

  // ---- a cover set by a word processor: its centred lines stay centred, the widest of them too
  await desktop('cover-en', ['en_fr'], 'fr');
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const cov = await ev(`window.__native.typeset.flatMap(r => r.pages.flatMap(p => p.blocks.map(b => ({ x: b.x, w: b.w, align: b.align, text: b.spans.map(s => s.text).join('').trim() }))))`);
  const CV = await model(fixture('cover-en.pdf')), prog = cov.find(b => /Master|programme|Information/i.test(b.text));
  t.ok('translated copy (word processor): a cover\'s widest centred line stays centred on its axis', prog && prog.align === 'center', JSON.stringify({ prog, cov: cov.map(b => [b.text.slice(0, 30), b.align]) }));
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
  await clean('word processor cover');

  // ---- a LaTeX paper into French: its own fonts, sizes, justified lines, mathematics and links
  await desktop('latex-paper', ['en_fr'], 'fr');
  await ev(`document.querySelector('#trCopyPdf').click()`);
  await summary();
  const lx = await dialogOf('.tr-summary');
  const A = await model(fixture('latex-paper.pdf')), B = await model(await exported());
  const fontCalls = (await calls('translation.font')).map(c => c[1]);
  const installed = createRequire(import.meta.url)('../../../electron/fonts.js');
  const body = [...A.items.reduce((m, i) => m.set(+i.z.toFixed(1), (m.get(+i.z.toFixed(1)) || 0) + i.s.length), new Map())].sort((x, y) => y[1] - x[1])[0][0];
  const words = [...new Set(A.items.filter(i => /\p{L}{3}/u.test(i.s) && !/Math|Mono/.test(i.f) && i.z > 0.75 * body).map(i => i.f))];   // (not a formula's subscripts)
  const here = []; for (const f of words) if (await installed.find(f)) here.push(f);
  t.ok('translated copy (LaTeX): each original font is asked for by its PostScript name, and the summary names them',
    words.every(f => fontCalls.includes(f)) && here.every(f => new RegExp(`Fonts as in the original[^:\n]*: [^\n]*\\b${f}\\b`).test(lx?.text)), JSON.stringify({ words, here, fontCalls, text: lx?.text }));
  const blocks = await ev(`window.__native.typeset.flatMap(r => r.pages.flatMap(p => p.blocks.map(b => ({ size: b.size, align: b.align, nowrap: !!b.nowrap }))))`);
  const sizes = new Set(A.items.map(i => +i.z.toFixed(3)));
  t.ok('translated copy (LaTeX): every line is set at a size the original has, one line per block, justified lines filled',
    blocks.length > 50 && blocks.every(b => [...sizes].some(z => Math.abs(z - b.size) < 0.01) && b.nowrap) && blocks.filter(b => b.align === 'fill').length > 20, JSON.stringify({ blocks: blocks.length, fill: blocks.filter(b => b.align === 'fill').length, odd: blocks.filter(b => ![...sizes].some(z => Math.abs(z - b.size) < 0.01)).slice(0, 3) }));
  const glyphs = m => m.items.filter(i => /Math/.test(i.f)).map(i => i.s).join('').replace(/\s/g, '').split('').sort().join('');
  t.ok('translated copy (LaTeX): the mathematics is drawn as it was, glyph for glyph', glyphs(A).length > 20 && glyphs(A) === glyphs(B), `${glyphs(A).length} vs ${glyphs(B).length}`);
  t.ok('translated copy (LaTeX): the links are kept and lead to pages of the copy', B.links.length >= A.links.length - 1 && B.links.every(l => l.url || (l.to != null && l.to < B.pages)), JSON.stringify({ a: A.links.length, b: B.links }));
  t.ok('translated copy (LaTeX): the English is gone', !/\b(cache keeps|the origin|we will)\b/i.test(B.items.filter(i => !/Math|Mono/.test(i.f)).map(i => i.s).join(' ')));
  await b.screenshot('translate-copy-latex');
  await ev(`[...document.querySelectorAll('.modal .sheet-foot .btn')].find(x => x.textContent === 'Done').click()`);
  await clean('LaTeX paper');

  // ---- not in the web edition, which cannot set pages
  await open('app/index.html', { before: RESET() + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length > 0`);
  await sleep(300);
  t.ok('translated copy: without the desktop app the button stays hidden', await ev(`document.querySelector('#trCopyPdf').hidden`));
  await clean('web edition');
}
