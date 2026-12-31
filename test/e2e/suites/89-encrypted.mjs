// PDFs encrypted with the standard security handler that open (with no password, or the one typed): Edit text, a
// drawing and saving, and a translated copy. Where the file's permissions forbid changes, the person is asked once,
// before the first change; Cancel changes nothing. The saved file keeps its encryption exactly (qpdf
// --show-encryption is the same before and after), qpdf finds nothing wrong with it, and pdftotext reads the edit.
// The fixtures are made by qpdf in fixtures.mjs: revisions 2 (RC4 40-bit), 3 (RC4 128-bit), 4 (AES-128, object
// streams), 6 (AES-256), one with an open password, and one that permits everything (no question).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopBridge } from '../mocks.mjs';
import { ROOT, sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';
import { fetchModelPair } from '../../../scripts/translation.mjs';

const fixture = name => join(ROOT, 'test', 'e2e', 'fixtures', name);
const qpdf = (args, ok = [0, 3]) => { try { return execFileSync('qpdf', args, { encoding: 'utf8' }); } catch (e) { if (ok.includes(e.status)) return String(e.stdout); throw e; } };
const ASK = `!!document.querySelector('.modal:not([hidden]) [role=dialog]') && /Change this PDF\\?/.test(document.querySelector('.modal:not([hidden]) [role=dialog] h2')?.textContent || '')`;
const press = label => `[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === ${JSON.stringify(label)}).click()`;

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const tmp = mkdtempSync(join(tmpdir(), 'inkwell-enc-'));
  try {
    // the line holding `needle` on page 1, clicked through the text layer
    const clickLine = needle => ev(`(() => { const sp = [...T.page(0).querySelectorAll('.textLayer span')].find(s => s.textContent.includes(${JSON.stringify(needle)}));
      const r = sp.getBoundingClientRect(); T.fire(0, 'pointerdown', [r.left + 4, r.top + r.height / 2], { detail: 1 }); T.fire(0, 'pointerup', [r.left + 4, r.top + r.height / 2], { detail: 1 }); return true; })()`);
    const saveOnce = async () => {
      await ev(`document.querySelector('#btnSave').click()`);
      await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') || window.__native.saves.length === 1 || !!document.querySelector('#toasts .toast.error')`, 30000);
      if (await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') && [...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].some(x => x.textContent === 'Save')`)) await ev(press('Save'));
      await waitFor(`window.__native.saves.length === 1 || !!document.querySelector('#toasts .toast.error')`, 30000);
      return ev(`document.querySelector('#toasts .toast.error')?.textContent || ''`);
    };
    const saved = async () => Buffer.from(await ev(`(() => { const u = window.__native.saves[0]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()`), 'base64');

    for (const [name, label, pw, asks] of [['enc-r2', 'RC4 40-bit', '', true], ['enc-r3', 'RC4 128-bit', '', true], ['enc-r4', 'AES-128, object streams', '', true],
      ['enc-r6', 'AES-256', '', true], ['enc-user', 'AES-256, open password', 'secret', true], ['enc-meta', 'AES-256, metadata in the clear', '', true],
      ['enc-open', 'AES-128, no restrictions', '', false]]) {
      await open('app/index.html', { before: desktopBridge({ ready: [name] }) + PAGE_HELPERS });
      if (pw) {
        await waitFor(`!document.querySelector('#pwModal').hidden`, 20000);
        await ev(`document.querySelector('#pwInput').value = ${JSON.stringify(pw)}; document.querySelector('#pwForm').requestSubmit(); true`);
      }
      await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`, 30000);
      await ev(`T.settle(0)`);
      await ev(`T.tool('edittext')`);
      await clickLine('quick brown fox');
      if (asks) {
        await waitFor(ASK, 10000);
        const text = await ev(`document.querySelector('.modal:not([hidden]) [role=dialog]').innerText`);
        await ev(press('Cancel'));
        await sleep(400);
        t.ok(`encrypted (${label}): before the first change it asks, and Cancel changes nothing`, /marked it “no changes”/.test(text) && /It’s mine, continue/.test(text)
          && !(await ev(`!!document.querySelector('.t-annot.editing')`)) && !(await ev(`window.__native.dirty`)), text);
        await ev(`T.tool('edittext')`);
        await clickLine('quick brown fox');
        await waitFor(ASK, 10000);
        await ev(press('It’s mine, continue'));
      }
      await waitFor(`!!document.querySelector('.t-annot.te-annot.editing')`, 15000);
      await ev(`(() => { const el = document.querySelector('.t-annot.editing'); el.innerText = 'The quick green fox jumps over the lazy dog!'; el.dispatchEvent(new FocusEvent('blur')); el.blur(); return true; })()`);
      await sleep(200);
      await ev(`T.tool('draw')`); await ev(`T.drag(0, [0.2, 0.8], [0.45, 0.86])`); await sleep(200);
      const err = await saveOnce();
      const asked = await ev(`!!document.querySelector('.modal:not([hidden]) [role=dialog]') && /Change this PDF/.test(document.querySelector('.modal:not([hidden]) [role=dialog]').innerText)`);
      if (!asks) t.ok(`encrypted (${label}): a file that permits changes is changed without a question`, !asked && !err, err);
      else t.ok(`encrypted (${label}): it asks once: not again for the drawing or the save`, !asked && !err, err);
      const out = await saved(), file = join(tmp, `${name}.pdf`);
      writeFileSync(file, out);
      const show = f => qpdf(['--show-encryption', ...(pw ? [`--password=${pw}`] : []), f]).replace(/Supplied password is (user|owner) password\n/, '');
      t.ok(`encrypted (${label}): the saved file keeps its encryption exactly`, show(fixture(`${name}.pdf`)) === show(file) && /R = /.test(show(file)), show(file));
      const check = qpdf(['--check', ...(pw ? [`--password=${pw}`] : []), file]);
      t.ok(`encrypted (${label}): qpdf finds nothing wrong with it`, /No syntax or stream encoding errors/.test(check), check.slice(0, 300));
      const text = execFileSync('pdftotext', ['-f', '1', '-l', '1', ...(pw ? ['-upw', pw] : []), file, '-'], { encoding: 'utf8' });   // (pages 2 and 3 have the same sentence)
      t.ok(`encrypted (${label}): the edit is in its text, and the old words are gone`, /quick green fox/.test(text) && !/quick brown fox/.test(text), text.slice(0, 200));
      if (name === 'enc-meta') t.ok(`encrypted (${label}): its metadata is still in the clear`, out.includes(Buffer.from('<dc:title>Clear metadata</dc:title>')));
      const ink = await ev(`(async () => { const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs'); const d = await getDocument({ data: window.__native.saves[0].slice(), password: ${JSON.stringify(pw)} }).promise;
        const a = await (await d.getPage(1)).getAnnotations(); d.destroy(); return a.map(x => x.subtype); })()`);
      t.ok(`encrypted (${label}): the drawing is saved with it`, ink.includes('Ink'), JSON.stringify(ink));
      t.ok(`encrypted (${label}): no console errors`, b.errors.length === 0, b.errors.join(' | '));
    }

    // a translated copy of a file marked "no changes" and "no copying": asked once, then a copy without encryption
    await fetchModelPair({ from: 'fr', to: 'en' });
    await open('app/index.html', { before: `localStorage.setItem('inkwell.translateTo', '"en"'); localStorage.setItem('inkwell.toolsPanel', 'false');\n` + desktopBridge({ ready: ['enc-french'], models: ['fr_en'] }) + PAGE_HELPERS });
    await waitFor(`document.querySelectorAll('#pages .page').length > 0 && !!document.querySelector('#pages .page canvas')`, 30000);
    await ev(`window.__native.fire('menu', 'translate')`);
    await waitFor(`!document.querySelector('#translatePanel').hidden && document.querySelector('#trTo').options.length > 10 && !document.querySelector('#trCopyPdf').hidden`, 20000);
    await ev(`document.querySelector('#trCopyPdf').click()`);
    await waitFor(ASK, 20000);
    await ev(press('Cancel'));
    await sleep(400);
    t.ok('encrypted (translated copy): Cancel makes no copy', !(await ev(`window.__native.calls.some(c => c[0] === 'exportFile')`)) && !(await ev(`!!document.querySelector('.tr-copy')`)));
    await ev(`document.querySelector('#trCopyPdf').click()`);
    await waitFor(ASK, 20000);
    await ev(press('It’s mine, continue'));
    await waitFor(`!!document.querySelector('.tr-summary') || [...document.querySelectorAll('#toasts .toast.error')].length > 0`, 90000);
    const summary = await ev(`document.querySelector('.tr-summary')?.innerText || [...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' ')`);
    const copy = Buffer.from(await ev('Array.from(window.__native.exported || [])')), cf = join(tmp, 'copy.pdf');
    writeFileSync(cf, copy);
    t.ok('encrypted (translated copy): the copy is made, and the summary says the "no changes" mark is not on it', /no changes” mark is not on the copy/.test(summary), summary);
    t.ok('encrypted (translated copy): the copy is not encrypted and has the translation', /not encrypted/.test(qpdf(['--show-encryption', cf])) && /annual report/i.test(execFileSync('pdftotext', [cf, '-'], { encoding: 'utf8' })),
      qpdf(['--show-encryption', cf]).slice(0, 120));
    t.ok('encrypted (translated copy): no console errors', b.errors.length === 0, b.errors.join(' | '));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
