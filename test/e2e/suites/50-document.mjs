// Bookmarks, attachments and layers panes; document properties; exported text; flattened copies; shortcuts; about.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const menuPick = label => ev(`(() => { document.querySelector('#btnMore').click(); [...document.querySelectorAll('.menu .menu-item')].find(x => x.querySelector('.ml').textContent === ${JSON.stringify(label)}).click(); })()`);
  const pressDialog = label => ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === ${JSON.stringify(label)}).click()`);
  await open('app/index.html', { before: desktopBridge({ ready: ['rich'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 4`);
  await ev(`T.settle(0)`);

  // bookmarks
  await ev(`document.querySelector('.side-tabs [data-pane="outline"]').click()`);
  await waitFor(`document.querySelectorAll('#outlineBody .ol-link').length >= 2`);
  const titles = await ev(`[...document.querySelectorAll('#outlineBody .ol-link')].map(x => x.textContent)`);
  t.ok('document: bookmarks pane shows the outline', titles.join('|') === 'Chapter 1|Section 1.1|Chapter 2', titles.join('|'));
  await ev(`[...document.querySelectorAll('#outlineBody .ol-link')].find(x => x.textContent === 'Chapter 2').click()`);
  await waitFor(`document.querySelector('#pageNum').value === '3'`);
  t.ok('document: a bookmark goes to its page', true);

  // attachments
  await ev(`document.querySelector('.side-tabs [data-pane="attach"]').click()`);
  await waitFor(`document.querySelectorAll('#attachBody .att').length === 1`);
  await ev(`document.querySelector('#attachBody .att .btn').click()`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'exportFile')`);
  const exp = (await ev(`window.__native.calls.filter(c => c[0] === 'exportFile')`))[0][1];
  t.ok('document: an attachment is saved, not opened', exp.suggestedName === 'data.csv' && exp.size > 10, JSON.stringify(exp));

  // layers: the hidden layer can be shown
  await ev(`document.querySelector('.side-tabs [data-pane="layers"]').click()`);
  await waitFor(`document.querySelectorAll('#layersBody .layer-row').length === 2`);
  const layers = await ev(`[...document.querySelectorAll('#layersBody .layer-row')].map(x => x.textContent + ':' + x.querySelector('input').checked)`);
  t.ok('document: layers pane lists the layers and their state', layers.join('|') === 'Base layer:true|Notes layer:false', layers.join('|'));
  await ev(`T.page(0).scrollIntoView(); document.querySelector('#pageNum').value = '1'`); await ev(`T.settle(0)`);
  const red = `(() => { const c = T.page(0).querySelector('.cv canvas'); const g = c.getContext('2d'); const d = g.getImageData(Math.round(c.width * 172 / 612), Math.round(c.height * (792 - 360) / 792), 1, 1).data; return d[0] > 200 && d[1] < 80 && d[2] < 80; })()`;
  t.ok('document: the hidden layer is not drawn', !(await ev(red)));
  await ev(`[...document.querySelectorAll('#layersBody .layer-row input')][1].click()`);
  await waitFor(red, 10000).catch(() => {});
  t.ok('document: showing a layer redraws the page with it', await ev(red));
  await ev(`document.querySelector('.side-tabs [data-pane="pages"]').click()`);

  // document properties: read and edit the title
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true }))`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) .props')`);
  const props = await ev(`Object.fromEntries([...document.querySelectorAll('.modal:not([hidden]) .props dt')].map(dt => [dt.textContent, dt.nextElementSibling.querySelector('input')?.value ?? dt.nextElementSibling.textContent]))`);
  t.ok('document: properties show the metadata', props.Title === 'Rich document' && props.Author === 'Inkwell tests' && props.Pages === '4' && /216 × 279 mm/.test(props['Page size']), JSON.stringify(props));
  await ev(`(() => { const i = document.querySelector('.modal:not([hidden]) .props input'); i.value = 'Renamed report'; })()`);
  await pressDialog('Save changes');
  await waitFor(`window.__native.dirty === true`);
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`); await pressDialog('Save');
  await waitFor(`window.__native.saves.length === 1`);
  const title = await ev(`(async () => { const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs'); const d = await getDocument({ data: window.__native.saves[0].slice() }).promise; const t = (await d.getMetadata()).info.Title; d.destroy(); return t; })()`);
  t.ok('document: an edited title is saved', title === 'Renamed report', title);

  // a comment made in this session, which a flattened copy must draw into the page
  await ev(`T.tool('highlight')`); await ev(`T.drag(0, [0.55, 0.6], [0.8, 0.7])`); await ev(`T.tool('select')`);

  // exported text and a flattened copy
  await menuPick('Export the text…');
  await waitFor(`window.__native.calls.filter(c => c[0] === 'exportFile').length === 2`);
  const txt = await ev(`new TextDecoder().decode(window.__native.exported)`);
  t.ok('document: text export has every page in order', /\[Page 1\][\s\S]*quick brown fox[\s\S]*\[Page 4\]/.test(txt) && (await ev(`window.__native.calls.filter(c => c[0] === 'exportFile')[1][1].suggestedName`)) === 'rich.txt');
  await menuPick('Save a flattened copy…');
  await waitFor(`window.__native.calls.filter(c => c[0] === 'exportFile').length === 3 || [...document.querySelectorAll('#toasts .toast.error')].some(x => /flatten/i.test(x.textContent))`);
  const ferr = await ev(`[...document.querySelectorAll('#toasts .toast.error')].map(x => x.textContent).join(' | ')`);
  if (ferr) throw new Error('flatten: ' + ferr + ' || ' + b.errors.join(' | '));
  const flat = await ev(`T.annots(window.__native.exported)`);
  t.ok('document: a flattened copy has no annotations left', flat.length === 0, JSON.stringify(flat.map(a => a.subtype)));
  const px = await ev(`(async () => {
    const { getDocument } = await import('./vendor/pdfjs/pdf.min.mjs');
    const d = await getDocument({ data: window.__native.exported.slice() }).promise, pg = await d.getPage(1), vp = pg.getViewport({ scale: 1 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const v = c.getContext('2d').getImageData(Math.round(vp.width * 0.675), Math.round(vp.height * 0.65), 1, 1).data; d.destroy(); return [v[0], v[1], v[2]];
  })()`);
  t.ok('document: the flattened copy draws the comments into the page', px[0] > 200 && px[1] > 170 && px[2] < 140, JSON.stringify(px));

  // highlight fields, shortcuts, about
  await menuPick('Highlight form fields');
  t.ok('document: form field highlighting can be turned off', await ev(`document.querySelector('#viewer').classList.contains('no-field-hl')`));
  await menuPick('Highlight form fields');
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }))`);
  await waitFor(`document.querySelectorAll('.modal:not([hidden]) .keys tr').length > 20`);
  await pressDialog('Close');
  await menuPick('About Inkwell PDF');
  await waitFor(`/Version 1.0.0-test for Linux/.test(document.querySelector('.modal:not([hidden])')?.textContent || '')`);
  await pressDialog('Close');
  t.ok('document: shortcuts and about dialogs', true);
  t.ok('document: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('document: no CSP violations', csp.length === 0, csp.join(' | '));
}
