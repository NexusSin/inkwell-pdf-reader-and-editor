// The desktop app's bridge: home screen, opening, Save over the file, Save As, closing with changes, menu commands.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const calls = name => ev(`window.__native.calls.filter(c => c[0] === ${JSON.stringify(name)})`);
  const dialogOpen = () => waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`);
  const pressDialog = label => ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === ${JSON.stringify(label)}).click()`);

  // starts on the home screen with recent files, not the sample
  await open('app/index.html', { before: desktopBridge() });
  await waitFor(`!!document.querySelector('.empty.home')`);
  const recent = await ev(`[...document.querySelectorAll('.recent-name')].map(x => x.textContent)`);
  t.ok('desktop: home screen lists recent files', recent.join() === 'basic.pdf,second.pdf', recent.join());
  t.ok('desktop: Save button is labelled Save', await ev(`document.querySelector('#btnSave .lbl').textContent === 'Save'`));
  t.ok('desktop: title with no document', await ev(`document.title === 'Inkwell PDF'`));

  // a recent file opens here
  await ev(`document.querySelector('.recent-item').click()`);
  await waitFor(`document.querySelectorAll('#pages .page').length === 3`);
  t.ok('desktop: recent file opens in this window', (await calls('recent.open')).length === 1 && await ev(`window.__native.hasDoc === true`));
  t.ok('desktop: window title is the file name', await ev(`document.title`) === 'basic.pdf – Inkwell PDF', await ev('document.title'));

  // with a document shown, Open sends picked files to new windows
  await ev(`document.querySelector('#btnOpen').click()`); await sleep(400);
  t.ok('desktop: Open with a document shown opens a new window', JSON.stringify(await calls('openInNewWindow')) === '[["openInNewWindow","id-second"]]');

  // an edit makes the window dirty; Save asks once before writing over the file
  await ev(`document.querySelector('[aria-label="Rotate page 1"]').click()`); await sleep(200);
  t.ok('desktop: an edit marks the window dirty', await ev(`window.__native.dirty === true && document.title.startsWith('• ')`));
  await ev(`document.querySelector('#btnSave').click()`);
  await dialogOpen();
  t.ok('desktop: first Save over the file asks first', /Save over basic\.pdf/.test(await ev(`document.querySelector('.modal:not([hidden]) h2').textContent`)));
  await pressDialog('Save');
  await waitFor(`window.__native.calls.some(c => c[0] === 'save')`);
  const s1 = (await calls('save'))[0][1];
  t.ok('desktop: Save writes over the open file', s1.fileId === 'id-basic' && s1.saveAs === false && s1.size > 1000, JSON.stringify(s1));
  await waitFor(`window.__native.dirty === false`);
  t.ok('desktop: saved document is clean', true);
  await ev(`document.querySelector('[aria-label="Rotate page 2"]').click()`); await sleep(200);
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`window.__native.calls.filter(c => c[0] === 'save').length === 2`);
  t.ok('desktop: second Save does not ask again', await ev(`!document.querySelector('.modal:not([hidden])')`));

  // Save As (Ctrl+Shift+S) always asks where, and the window then follows the new file
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))`);
  await waitFor(`window.__native.calls.filter(c => c[0] === 'save').length === 3`);
  const s3 = (await calls('save'))[2][1];
  t.ok('desktop: Save As goes through the dialog', s3.saveAs === true && !s3.fileId, JSON.stringify(s3));
  await waitFor(`document.title === 'saved-copy.pdf – Inkwell PDF'`);
  t.ok('desktop: title follows the saved copy', true);

  // the saved bytes are a real PDF that pdf.js can open, with the rotation applied
  const rot = await ev(`(async () => { const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs'); const d = await getDocument({ data: window.__native.saves[2].slice() }).promise; const r = (await d.getPage(1)).rotate; d.destroy(); return r; })()`);
  t.ok('desktop: saved file reopens with the page rotated', rot === 90, String(rot));

  // closing with unsaved changes asks; Don't save closes
  await ev(`document.querySelector('[aria-label="Rotate page 3"]').click()`); await sleep(200);
  await ev(`window.__native.fire('close')`);
  await dialogOpen();
  await pressDialog("Don't save");
  await waitFor(`window.__native.calls.some(c => c[0] === 'close')`);
  t.ok('desktop: closing with changes asks, then closes', true);

  // menu commands
  await ev(`window.__native.fire('menu', 'fit-width')`); await sleep(200);
  t.ok('desktop: menu command fit-width', await ev(`document.querySelector('#zoomSel').value === 'width'`), await ev(`document.querySelector('#zoomSel').value`));
  await ev(`window.__native.fire('menu', 'print')`); await waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Print'`); await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Print').click()`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'printTo')`);
  const pj = (await calls('printTo'))[0][1];
  t.ok('desktop: Print goes straight to the default printer, no system dialog', pj.deviceName === 'office-laser' && pj.copies === 1, JSON.stringify(pj));

  // files arriving later (Open with) go to a new window while a document is shown
  await ev(`window.__native.fire('open', [{ fileId: 'id-x', name: 'x.pdf', bytes: new Uint8Array(4) }])`); await sleep(200);
  t.ok('desktop: files from Open with go to a new window', (await calls('openInNewWindow')).some(c => c[1] === 'id-x'));
  t.ok('desktop: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('desktop: no CSP violations', csp.length === 0, csp.join(' | '));

  // opened with a file from the command line
  await open('app/index.html', { before: desktopBridge({ ready: ['second'] }) });
  await waitFor(`document.querySelectorAll('#pages .page').length === 1 && document.title.startsWith('second.pdf')`);
  t.ok('desktop: a file passed at launch opens directly', true);
}
