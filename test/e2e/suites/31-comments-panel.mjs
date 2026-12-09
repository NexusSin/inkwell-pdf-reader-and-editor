// The comments list: comments from the file and new ones, replies (also to comments from the file), editing,
// filtering, the author name, and replies saved with In-Reply-To links.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const items = () => ev(`[...document.querySelectorAll('#commentList .cp-item')].map(x => ({ who: x.querySelector('.who')?.textContent, kind: x.querySelector('.cp-kind')?.textContent, text: x.querySelector('.cp-main .cp-text')?.textContent || '', replies: [...x.querySelectorAll('.cp-reply .cp-text')].map(r => r.textContent) }))`);
  const btnIn = (i, label) => `[...document.querySelectorAll('#commentList .cp-item')[${i}].querySelectorAll('.cp-actions .btn')].find(x => x.textContent === ${JSON.stringify(label)})`;
  const typeAndSubmit = (i, text, label) => ev(`(() => { const it = document.querySelectorAll('#commentList .cp-item')[${i}]; it.querySelector('.cp-edit textarea').value = ${JSON.stringify(text)}; [...it.querySelectorAll('.cp-edit .btn')].find(x => x.textContent === ${JSON.stringify(label)}).click(); })()`);

  await open('app/index.html', { before: desktopBridge({ ready: ['rich'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 3`);
  await ev(`localStorage.removeItem('inkwell.author')`);
  await ev(`document.querySelector('#btnComments').click()`);
  await waitFor(`document.querySelectorAll('#commentList .cp-item').length === 2`);
  let list = await items();
  t.ok('panel: lists the comments already in the file', list[0].kind.startsWith('Note') && list[0].who === 'Alex Reviewer' && list[1].kind.startsWith('Highlight'), JSON.stringify(list));
  t.ok('panel: a reply in the file is listed under its comment', JSON.stringify(list[0].replies) === '["Checked, it is fine."]');
  t.ok('panel: the reply is not a separate pin on the page', await ev(`document.querySelectorAll('#pages .page')[0].querySelectorAll('.note-pin.from-file').length === 1`));

  // reply to the file's note
  await ev(`${btnIn(0, 'Reply')}.click()`); await typeAndSubmit(0, 'Agreed, thanks.', 'Reply');
  await waitFor(`[...document.querySelectorAll('#commentList .cp-item')[0].querySelectorAll('.cp-reply .cp-text')].length === 2`);
  t.ok('panel: reply to a comment from the file', true);

  // the author name
  await ev(`document.querySelector('#commentAuthorChange').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) input.field-input')`);
  await ev(`(() => { const i = document.querySelector('.modal:not([hidden]) input.field-input'); i.value = 'Robin'; [...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click(); })()`);
  await waitFor(`document.querySelector('#commentAuthor').textContent === 'Robin'`);
  t.ok('panel: the author name can be changed', true);

  // a new highlight shows up; give it a comment and a reply from the panel
  await ev(`document.querySelector('#btnNext').click()`);
  await waitFor(`document.querySelectorAll('#pages .page')[1].querySelectorAll('.textLayer span').length > 3`);
  await ev(`T.settle(1)`);
  await ev(`T.selectText(1, 1)`); await sleep(150);
  await waitFor(`!document.querySelector('#selMenu').hidden`);
  await ev(`document.querySelector('#selMenu [data-mark="highlight"]').click()`);
  await waitFor(`document.querySelectorAll('#commentList .cp-item').length === 3`);
  list = await items();
  t.ok('panel: a new highlight is listed on its page, signed with the new name', list[2].who === 'Robin' && list[2].kind === 'Highlight', JSON.stringify(list[2]));
  await ev(`${btnIn(2, 'Add comment')}.click()`); await typeAndSubmit(2, 'Rephrase this.', 'Save');
  await waitFor(`(document.querySelectorAll('#commentList .cp-item')[2]?.querySelector('.cp-main .cp-text')?.textContent || '') === 'Rephrase this.'`);
  await ev(`${btnIn(2, 'Reply')}.click()`); await typeAndSubmit(2, 'Done.', 'Reply');
  await waitFor(`document.querySelectorAll('#commentList .cp-item')[2]?.querySelectorAll('.cp-reply').length === 1`);
  t.ok('panel: comment and reply on a new highlight', true);

  // filter
  await ev(`(() => { const f = document.querySelector('#commentFilter'); f.value = 'rephrase'; f.dispatchEvent(new Event('input')); })()`);
  await waitFor(`document.querySelectorAll('#commentList .cp-item').length === 1`);
  t.ok('panel: the filter narrows the list', true);
  await ev(`(() => { const f = document.querySelector('#commentFilter'); f.value = ''; f.dispatchEvent(new Event('input')); })()`);
  await waitFor(`document.querySelectorAll('#commentList .cp-item').length === 3`);

  // clicking a new comment selects it on the page
  await ev(`document.querySelectorAll('#commentList .cp-item')[2].querySelector('.cp-main').click()`);
  await waitFor(`!!document.querySelector('.sel-bar')`);
  t.ok('panel: clicking a comment selects it on its page', true);

  // save and check the reply links
  await ev(`document.querySelector('#btnSave').click()`);
  await waitFor(`!!document.querySelector('.modal:not([hidden]) [role=dialog]')`);
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  await waitFor(`window.__native.saves.length === 1`);
  const anns = await ev(`T.annots(window.__native.saves[0])`);
  const fileNote = anns.find(a => a.subtype === 'Text' && a.contents === 'Please check this paragraph.');
  const myReply = anns.find(a => a.contents === 'Agreed, thanks.');
  t.ok('panel: reply to the file comment saved with In-Reply-To', !!fileNote && myReply?.irt === fileNote.id, JSON.stringify({ fileNote: fileNote?.id, irt: myReply?.irt }));
  const hl = anns.find(a => a.subtype === 'Highlight' && a.contents === 'Rephrase this.');
  const hlReply = anns.find(a => a.contents === 'Done.');
  t.ok('panel: reply to a new highlight saved with In-Reply-To', !!hl && hlReply?.irt === hl.id && hlReply.author === 'Robin', JSON.stringify({ hl: hl?.id, reply: hlReply }));
  t.ok('panel: the file’s own reply is kept', anns.some(a => a.contents === 'Checked, it is fine.' && a.irt === fileNote?.id));

  // delete a new comment from the list
  await ev(`${btnIn(2, 'Delete')}.click()`);
  await waitFor(`document.querySelectorAll('#commentList .cp-item').length === 2`);
  t.ok('panel: delete removes a new comment', true);
  t.ok('panel: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('panel: no CSP violations', csp.length === 0, csp.join(' | '));
  await b.screenshot('comments-panel');
}
