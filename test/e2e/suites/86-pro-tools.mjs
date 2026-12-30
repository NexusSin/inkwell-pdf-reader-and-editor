// The Pro tools, each run on real files and checked in what it writes: header and footer, Bates numbers, watermark,
// Word export, split, password protection (checked with qpdf), the accessibility check, the reflow view, form fields,
// links, crop, redaction (the words must leave the file), compare, combine, a smaller file and make searchable.
import { desktopBridge } from '../mocks.mjs';
import { sleep, ROOT } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { TEXT_OF } from './70-edittext.mjs';
import { buildBrowserFixtures } from '../fixtures.mjs';
import { PDFDocument, PDFRawStream, PDFName, decodePDFRawStream } from 'pdf-lib';
import { writeFileSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await b.send('Page.setInterceptFileChooserDialog', { enabled: true });   // file pickers: the test hands the files over
  const lastModal = `[...document.querySelectorAll('.modal:not([hidden])')].at(-1)`;
  const tool = cmd => ev(`(async () => { if (document.querySelector('#toolsPanel').hidden) document.querySelector('#btnMoreTools').click(); await new Promise(r => setTimeout(r, 60)); document.querySelector('.tool-tile[data-cmd="${cmd}"]').click(); return true; })()`);
  const dialogUp = title => waitFor(`(${lastModal})?.querySelector('.sheet-head h2')?.textContent.includes(${JSON.stringify(title)})`, 20000);
  const press = label => ev(`[...(${lastModal}).querySelectorAll('.sheet-foot .btn')].find(x => x.textContent === ${JSON.stringify(label)}).click()`);
  const setField = (label, value) => ev(`(() => { const f = [...(${lastModal}).querySelectorAll('.tool-field')].find(x => x.firstChild.textContent === ${JSON.stringify(label)}); const i = f.querySelector('input, select, textarea'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const idle = (ms = 60000) => sleep(150).then(() => waitFor(`document.querySelector('#busyBar').hidden`, ms));
  const giveFiles = list => ev(`(async () => {
    await new Promise(r => setTimeout(r, 120));
    const inp = [...document.querySelectorAll('body > input[type=file]')].at(-1), dt = new DataTransfer();
    for (const [name, url, type] of ${JSON.stringify(list)}) {
      let blob;
      if (url === 'canvas') { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#2B4BD2'; g.fillRect(0, 0, 600, 400); blob = await new Promise(r => c.toBlob(r, 'image/png')); }
      else blob = new Blob([await (await fetch(url)).arrayBuffer()]);
      dt.items.add(new File([blob], name, { type }));
    }
    inp.files = dt.files; inp.dispatchEvent(new Event('change')); return inp.files.length;
  })()`);
  const bytesOf = expr => ev(`(() => { const u = ${expr}; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`).then(s => Buffer.from(s, 'base64'));
  let saves = 0;
  const save = async () => {
    saves++;
    await ev(`document.querySelector('#btnSave').click()`);
    await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') || window.__native.saves.length === ${saves}`);
    if (await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`)) await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
    await waitFor(`window.__native.saves.length === ${saves}`, 30000);
    return bytesOf(`window.__native.saves[${saves - 1}]`);
  };
  const textOf = buf => ev(`(${TEXT_OF})(Uint8Array.from(atob(${JSON.stringify(buf.toString('base64'))}), c => c.charCodeAt(0)))`);

  await open('app/index.html', { before: desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`T.settle(0)`);
  await ev(`document.querySelector('#toolsPanel').hidden && document.querySelector('#btnMoreTools').click()`);   // it may be open already: it remembers
  await waitFor(`!document.querySelector('#toolsPanel').hidden`);
  t.ok('pro: All tools lists every tool, grouped', await ev(`document.querySelectorAll('.tools-panel .tool-tile').length === 19 && document.querySelectorAll('.tools-panel .tools-sec').length === 7`));

  // ---- header, footer and page numbers; Bates numbers; a watermark
  await tool('header-footer'); await dialogUp('Header, footer');
  await setField('Top left', 'Inkwell test header'); await press('Add'); await idle();
  await tool('bates'); await dialogUp('Bates');
  await setField('Prefix', 'ACME-'); await press('Number the pages'); await idle();
  await tool('watermark'); await dialogUp('Watermark');
  await setField('Words', 'DRAFT COPY'); await press('Add'); await idle();
  let saved = await save(), txt = await textOf(saved);
  const p = n => txt.filter(x => x.page === n).map(x => x.str).join(' | ');
  t.ok('pro: page numbers on every page', /Page 1 of 3/.test(p(1)) && /Page 3 of 3/.test(p(3)), p(3));
  t.ok('pro: the header text', /Inkwell test header/.test(p(1)) && /Inkwell test header/.test(p(2)), p(1));
  t.ok('pro: Bates numbers run on', /ACME-000001/.test(p(1)) && /ACME-000003/.test(p(3)), p(3));
  t.ok('pro: the watermark', /DRAFT COPY/.test(p(2)), p(2));
  t.ok('pro: the document is still all there', /quick brown fox/.test(p(1)) && txt.some(x => x.page === 3), String(txt.length));

  // ---- Word export, split, password
  await tool('export-word'); await idle();
  const docx = await bytesOf(`window.__native.exported`), docxText = docx.toString('latin1');
  t.ok('pro: Export to Word makes a .docx with the text', docx.subarray(0, 2).toString() === 'PK' && docxText.includes('word/document.xml') && docxText.includes('Pack my box with five dozen liquor jugs.') && /<w:br w:type="page"\/>/.test(docxText));
  writeFileSync(join(ROOT, 'test/e2e/out/export.docx'), docx);
  await tool('split'); await dialogUp('Split');
  await setField('Pages', '2-3'); await press('Save'); await idle();
  const part = await PDFDocument.load(await bytesOf(`window.__native.exported`));
  t.ok('pro: Split saves the pages asked for', part.getPageCount() === 2);
  await tool('protect'); await dialogUp('Protect');
  await setField('Password to open it', 'secret1'); await setField('The same password again', 'secret1');
  await ev(`(() => { const c = [...(${lastModal}).querySelectorAll('label.check')].find(x => x.textContent.includes('Limit what others')).querySelector('input'); c.checked = true; c.dispatchEvent(new Event('change')); })()`);
  await ev(`(() => { const c = [...(${lastModal}).querySelectorAll('label.check')].find(x => x.textContent.includes('Copy its text')).querySelector('input'); c.checked = false; })()`);
  await setField('Password to change these rules', 'owner-2');
  await press('Save a protected copy'); await idle(90000);
  const enc = await bytesOf(`window.__native.exported`), encPath = join(ROOT, 'test/e2e/out/protected.pdf');
  writeFileSync(encPath, enc);
  // qpdf reads the file independently of pdf.js; without it these checks can't run, so say so instead of crashing
  if (spawnSync('qpdf', ['--version']).status !== 0) t.ok('pro: qpdf is installed, to check the protected copy (apt install qpdf)', false);
  else {
    const qp = args => spawnSync('qpdf', [...args, encPath], { encoding: 'utf8' });
    const ok = qp(['--check', '--password=secret1']), wrong = qp(['--check', '--password=nope']), show = qp(['--show-encryption', '--password=secret1']);
    t.ok('pro: the protected copy opens with its password (qpdf)', ok.status === 0 || ok.status === 3, (ok.stdout + ok.stderr).slice(0, 300));
    t.ok('pro: and not without it', wrong.status === 2 && /password/i.test(wrong.stderr), wrong.stderr.slice(0, 200));
    t.ok('pro: it is AES-256, with copying turned off', /R = 6/.test(show.stdout) && /AESv3/.test(show.stdout) && /extract for any purpose: not allowed/.test(show.stdout) && /print high resolution: allowed/.test(show.stdout), show.stdout.slice(0, 600));
  }
  t.ok('pro: pdf.js reads it with the password', await ev(`(async () => { const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs'); const u = window.__native.exported; try { await getDocument({ data: u.slice() }).promise; return false; } catch (e) { if (e.name !== 'PasswordException') return false; } const d = await getDocument({ data: u.slice(), password: 'secret1' }).promise; const s = (await (await d.getPage(1)).getTextContent()).items.map(i => i.str).join(' '); d.destroy(); return /quick brown fox/.test(s); })()`));

  // ---- accessibility check, with the language fix; the reflow view
  await tool('accessibility'); await dialogUp('Accessibility check');
  t.ok('pro: the accessibility check runs eight checks', await ev(`(${lastModal}).querySelectorAll('.tool-list li').length === 8`));
  await ev(`[...(${lastModal}).querySelectorAll('.tool-list .btn')].find(x => x.textContent === 'Set the language…').click()`);
  await dialogUp('Document language'); await setField('The language the document is written in', 'fr'); await press('Set');
  await sleep(200); await press('Close');
  await tool('reflow'); await waitFor(`!!document.querySelector('.reflow article p')`);
  t.ok('pro: the reflow view shows the text in one column', await ev(`document.querySelector('.reflow article').textContent.includes('How vexingly quick daft zebras jump.')`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  t.ok('pro: Escape closes it', await ev(`!document.querySelector('.reflow')`));

  // ---- a form field, a link, then crop (which builds them into the file)
  await tool('prepare-form');
  await ev(`T.drag(0, [0.55, 0.42], [0.85, 0.46])`);
  await dialogUp('New form field'); await setField('Name', 'Full name'); await press('Save');
  await tool('link');
  await ev(`T.drag(0, [0.1, 0.5], [0.3, 0.53])`);
  await dialogUp('New link'); await setField('Web address', 'https://example.org/inkwell'); await press('Save');
  await ev(`T.tool('select')`);
  await tool('crop');
  await ev(`T.drag(0, [0.02, 0.02], [0.98, 0.7])`);
  await dialogUp('Crop pages'); await press('Crop'); await idle();
  saved = await save();
  const info = await ev(`(async () => {
    const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
    const d = await getDocument({ data: window.__native.saves[${saves - 1}].slice() }).promise;
    const fields = Object.keys(await d.getFieldObjects() || {}), p1 = await d.getPage(1), annots = await p1.getAnnotations(), meta = await d.getMetadata();
    const r = { fields, links: annots.filter(a => a.subtype === 'Link').map(a => a.url), view: p1.view, view2: (await d.getPage(2)).view, lang: meta.info.Language || null };
    d.destroy(); return r;
  })()`);
  t.ok('pro: the form field is a real field', info.fields.includes('Full name'), JSON.stringify(info.fields));
  t.ok('pro: the link goes to its web address', info.links.includes('https://example.org/inkwell'), JSON.stringify(info.links));
  t.ok('pro: page 1 is cropped, page 2 is not', info.view[3] - info.view[1] < 600 && info.view2[3] - info.view2[1] > 780, JSON.stringify([info.view, info.view2]));
  const lib = await PDFDocument.load(saved);
  t.ok('pro: the language fix is written', String(lib.catalog.lookup(PDFName.of('Lang'))) === '(fr)', String(lib.catalog.lookup(PDFName.of('Lang'))));

  // ---- redaction: found by its words, applied, and gone from the file
  await tool('redact');
  await ev(`[...document.querySelectorAll('#optTool .btn')].find(x => x.textContent === 'Find text to redact…').click()`);
  await dialogUp('Find text to redact');
  await setField('Find', 'quick brown fox'); await press('Mark them');
  await waitFor(`document.querySelectorAll('rect.k-redact').length >= 1`, 10000).catch(() => {});
  t.ok('pro: Find marks every match', await ev(`[...document.querySelectorAll('#optTool .tool-hint')].some(x => /3 areas marked/.test(x.textContent))`), await ev(`document.querySelector('#optTool')?.textContent`));
  await ev(`[...document.querySelectorAll('#optTool .btn')].find(x => x.textContent.startsWith('Apply redactions')).click()`);
  await dialogUp('Apply 3 redactions'); await press('Apply redactions'); await idle(90000);
  saved = await save(); txt = await textOf(saved);
  t.ok('pro: the redacted words are gone from the text', !txt.some(x => /brown/.test(x.str)) && /Pack my box/.test(txt.filter(x => x.page === 1).map(x => x.str).join(' ')), txt.filter(x => x.page === 1).map(x => x.str).join(' | ').slice(0, 300));
  const streams = (await PDFDocument.load(saved)).context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream).map(([, o]) => { try { return Buffer.from(decodePDFRawStream(o).decode()).toString('latin1').toLowerCase(); } catch { return ''; } });
  t.ok('pro: and from every stream in the file', !streams.some(s => s.includes('brown') || s.includes(Buffer.from('brown').toString('hex'))));
  t.ok('pro: the pages are all still there', txt.some(x => x.page === 3) && (await PDFDocument.load(saved)).getPageCount() === 3);

  // ---- compare with another document
  await tool('compare'); await giveFiles([['second.pdf', '/fixtures/second.pdf', 'application/pdf']]);
  await dialogUp('Differences from second.pdf');
  t.ok('pro: Compare lists the differences and shades the new words', await ev(`(${lastModal}).querySelectorAll('.tool-list li').length > 0 && document.querySelectorAll('rect.cmp-add').length > 0 && /differences? from second\\.pdf/.test(document.querySelector('.cmp-chip').textContent)`));
  await press('Close');
  await ev(`[...document.querySelectorAll('.cmp-chip .btn')].find(x => x.textContent === 'Clear').click()`);
  t.ok('pro: Clear takes the shading away', await ev(`!document.querySelector('rect.cmp-add') && !document.querySelector('.cmp-chip')`));

  // ---- combine: this document, another PDF and a picture
  await tool('combine'); await dialogUp('Combine files');
  await ev(`[...(${lastModal}).querySelectorAll('.btn')].find(x => x.textContent === 'Add files…').click()`);
  await giveFiles([['second.pdf', '/fixtures/second.pdf', 'application/pdf'], ['blue.png', 'canvas', 'image/png']]);
  await waitFor(`(${lastModal}).querySelectorAll('.file-order li').length === 3`);
  await press('Combine'); await idle();
  await waitFor(`document.querySelectorAll('#pages .page').length === 5`, 20000).catch(() => {});
  t.ok('pro: Combine joins PDFs and a picture, in order', await ev(`document.querySelectorAll('#pages .page').length === 5 && document.querySelector('#fileName').textContent === 'Combined.pdf'`));

  // ---- a smaller file, and make searchable, on a scanned page
  await open('app/index.html', { before: desktopBridge({ ready: ['photo'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page canvas').length >= 1`);
  await tool('compress'); await dialogUp('Reduce file size'); await press('Make a smaller copy'); await idle();
  const before = statSync(join(ROOT, 'test/e2e/fixtures/photo.pdf')).size, small = await bytesOf(`window.__native.exported || new Uint8Array(0)`);
  t.ok('pro: Reduce file size makes a much smaller copy that still opens', small.length > 0 && small.length < before * 0.5 && (await PDFDocument.load(small)).getPageCount() === 1, `${before} -> ${small.length}`);
  if (!existsSync(join(ROOT, 'test/e2e/fixtures/scan.pdf'))) await buildBrowserFixtures(b);
  await open('app/index.html', { before: desktopBridge({ ready: ['scan'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page canvas').length >= 1`);
  await tool('make-searchable');
  await waitFor(`!document.querySelector('#cfModal').hidden`); await ev(`document.querySelector('#cfOk').click()`);
  await sleep(500); await idle(240000);
  await waitFor(`document.querySelector('#dirtyDot') && !document.querySelector('#dirtyDot').hidden`, 30000).catch(() => {});
  saves = 0;
  txt = await textOf(await save());
  t.ok('pro: Make searchable adds the recognised text', /Quarterly maintenance report/i.test(txt.map(x => x.str).join(' ')), txt.map(x => x.str).join(' | ').slice(0, 300));

  t.ok('pro: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('pro: no CSP violations', csp.length === 0, csp.join(' | '));
  await b.send('Page.setInterceptFileChooserDialog', { enabled: false });
}
