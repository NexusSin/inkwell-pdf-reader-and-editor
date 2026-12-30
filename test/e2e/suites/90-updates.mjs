// Updates in the desktop app: the pop-up when a newer version is out (X, Later, Escape, and Update now with its
// progress), the File > Check for Updates card in each of its states, unsaved changes before installing, a window
// asked to close for an update, the Preferences switch that turns the startup check off, and the web edition, which
// shows none of it. The bridge is the mock in mocks.mjs; electron/smoke.js tests the main process's side.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';

const CARD = '.modal:not([hidden]) .sheet.upd';
const RESET = "try { localStorage.removeItem('inkwell.checkUpdates'); } catch {}\n";
const q = s => JSON.stringify(s);

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const calls = name => ev(`window.__native.calls.filter(c => c[0] === ${q(name)})`);
  const title = () => ev(`document.querySelector(${q(CARD + ' h2')})?.textContent ?? null`);
  const buttons = () => ev(`[...document.querySelectorAll(${q(CARD + ' .sheet-foot .btn')})].map(x => x.textContent)`);
  const press = label => ev(`[...document.querySelectorAll(${q(CARD + ' .sheet-foot .btn')})].find(x => x.textContent === ${q(label)}).click()`);
  const waitTitle = (s, ms) => waitFor(`document.querySelector(${q(CARD + ' h2')})?.textContent === ${q(s)}`, ms);
  const waitCard = () => waitFor(`!!document.querySelector(${q(CARD)})`, 9000);
  const noCard = () => ev(`!document.querySelector('.sheet.upd')`);
  const escape = () => ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  const clean = async label => {
    t.ok(`updates: ${label}: no console errors`, b.errors.length === 0, b.errors.join(' | '));
    const csp = await ev('window.__csp'); t.ok(`updates: ${label}: no CSP violations`, csp.length === 0, csp.join(' | '));
  };
  const desktop = (opts = {}, reset = true) => open('app/index.html', { before: (reset ? RESET : '') + desktopBridge({ update: 'available', ...opts }) });
  // the titles the card goes through, in order
  const watchTitles = () => ev(`(() => { window.__titles = [document.querySelector('.sheet.upd h2')?.textContent].filter(Boolean); new MutationObserver(() => { const s = document.querySelector('.sheet.upd h2')?.textContent;
    if (s && window.__titles.at(-1) !== s) window.__titles.push(s); }).observe(document.body, { subtree: true, childList: true, characterData: true }); return true; })()`);

  // ---- the pop-up, a few seconds after Inkwell opens
  const t0 = Date.now();
  await desktop();
  await waitFor(`!!document.querySelector('.empty.home')`);
  t.ok('updates: nothing shows straight away', await noCard());
  await waitCard();
  const after = Date.now() - t0;
  t.ok('updates: a newer version pops up a few seconds after Inkwell opens', after > 2500 && after < 9000, `${after} ms`);
  t.ok('updates: Inkwell checks quietly when it opens', JSON.stringify(await calls('checkUpdate')) === JSON.stringify([['checkUpdate', { startup: true }]]), JSON.stringify(await calls('checkUpdate')));
  t.ok('updates: the pop-up names the new version', await title() === 'Inkwell PDF 1.4.0 is available', await title());
  const pop = await ev(`(() => { const c = document.querySelector(${q(CARD)}), x = c.querySelector('.sheet-head .btn'); return {
    versions: [...c.querySelectorAll('.upd-versions .v')].map(v => v.textContent), when: c.querySelector('.upd-versions .when')?.textContent || '',
    notes: c.querySelector('.upd-notes')?.textContent || '', notesKids: c.querySelector('.upd-notes')?.children.length ?? -1,
    x: x?.getAttribute('aria-label') === 'Close' && !x.hidden && x === c.querySelector('.sheet-head').lastElementChild,
    focus: c.contains(document.activeElement), dialog: c.getAttribute('role') === 'dialog' && c.getAttribute('aria-modal') === 'true' && !!c.getAttribute('aria-labelledby') }; })()`);
  t.ok('updates: current and new version side by side, with the release date', JSON.stringify(pop.versions) === '["1.0.0-test","1.4.0"]' && /2026/.test(pop.when), JSON.stringify(pop));
  t.ok('updates: the release notes show as plain text', pop.notes.includes('Updates from inside the app') && pop.notes.includes('<b>Not bold</b>') && pop.notesKids === 0, pop.notes);
  t.ok('updates: Later and Update now, an X at the top right, focus in the card', JSON.stringify(await buttons()) === '["Later","Update now"]' && pop.x && pop.focus && pop.dialog, JSON.stringify({ ...pop, buttons: await buttons() }));
  await b.screenshot('updates-popup');
  await ev(`document.querySelector(${q(CARD + ' .sheet-head .btn')}).click()`);
  t.ok('updates: X closes the pop-up, and nothing is downloaded', await noCard() && !(await calls('downloadUpdate')).length);
  await sleep(1200);
  t.ok('updates: once closed, the pop-up stays closed', await noCard());
  await clean('pop-up');

  await desktop();
  await waitCard();
  await press('Later');
  t.ok('updates: Later closes the pop-up', await noCard() && !(await calls('downloadUpdate')).length && !(await calls('cancelUpdate')).length);

  await desktop();
  await waitCard();
  await escape();
  t.ok('updates: Escape closes the pop-up', await noCard());

  // ---- Update now: downloading with a progress bar, checking, installing, then "restarting"
  await desktop();
  await waitCard();
  await watchTitles();
  await ev(`window.__native.upd.hold = true`);
  await press('Update now');
  await waitFor(`document.querySelector(${q(CARD + ' .upd-bar')})?.getAttribute('aria-valuenow') === '40'`);
  const dl = await ev(`(() => { const c = document.querySelector(${q(CARD)}); return { title: c.querySelector('h2').textContent,
    meta: [...c.querySelectorAll('.upd-meta span')].map(x => x.textContent), width: c.querySelector('.upd-fill').style.width,
    role: c.querySelector('.upd-bar').getAttribute('role'), buttons: [...c.querySelectorAll('.sheet-foot .btn')].map(x => x.textContent) }; })()`);
  t.ok('updates: Update now downloads, with a progress bar in percent and MB', dl.title === 'Downloading Inkwell PDF 1.4.0' && dl.meta.join('|') === '40%|20 MB of 50 MB'
    && dl.width === '40%' && dl.role === 'progressbar' && dl.buttons.join() === 'Cancel', JSON.stringify(dl));
  await b.screenshot('updates-downloading');
  await ev(`window.__native.upd.release()`);
  await waitTitle('Update installed — restarting');
  const done = await ev(`(() => { const c = document.querySelector(${q(CARD)}); return { meta: c.querySelector('.upd-meta').textContent, now: c.querySelector('.upd-bar').getAttribute('aria-valuenow'),
    x: c.querySelector('.sheet-head .btn').hidden, foot: c.querySelector('.sheet-foot').hidden, titles: window.__titles }; })()`);
  t.ok('updates: after the download, the file is checked and installed', JSON.stringify(done.titles) === JSON.stringify(['Inkwell PDF 1.4.0 is available', 'Downloading Inkwell PDF 1.4.0',
    'Checking the download', 'Installing Inkwell PDF 1.4.0', 'Update installed — restarting']), JSON.stringify(done.titles));
  t.ok('updates: "Update completed!" with the bar full', done.meta === 'Update completed!100%' && done.now === '100' && done.x && done.foot, JSON.stringify(done));
  t.ok('updates: downloaded, then installed', JSON.stringify((await ev('window.__native.calls')).filter(c => /Update$/.test(c[0])).map(c => c[0])) === '["checkUpdate","downloadUpdate","installUpdate"]');
  await b.screenshot('updates-done');
  await escape();
  t.ok('updates: once it installs, the card cannot be closed', !(await noCard()));
  await clean('update now');

  // Cancel while downloading
  await desktop();
  await waitCard();
  await ev(`window.__native.upd.hold = true`);
  await press('Update now');
  await waitFor(`document.querySelector(${q(CARD + ' .upd-bar')})?.getAttribute('aria-valuenow') === '40'`);
  await press('Cancel');
  await sleep(150);
  t.ok('updates: Cancel stops the download and closes the card', await noCard() && (await calls('cancelUpdate')).length === 1 && !(await calls('installUpdate')).length);

  // ---- this window has unsaved changes: the usual question comes first
  await desktop({ ready: ['basic'] });
  await waitFor(`document.querySelectorAll('#pages .page').length === 3`);
  await waitCard();
  await ev(`document.querySelector('[aria-label="Rotate page 1"]').click()`);
  await waitFor(`window.__native.dirty === true`);
  await press('Update now');
  const SAVE_Q = `[...document.querySelectorAll('.modal:not([hidden]) h2')].some(x => x.textContent === 'Save changes to basic.pdf?')`;
  await waitFor(SAVE_Q);
  t.ok('updates: with unsaved changes, it asks about them before installing', !(await calls('installUpdate')).length);
  const answer = label => ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === ${q(label)} && !x.closest('.upd')).click()`);
  await answer('Cancel');
  await waitTitle('Inkwell PDF 1.4.0 is available');
  t.ok('updates: Cancel there keeps the document as it is and installs nothing', !(await calls('installUpdate')).length && await ev('window.__native.dirty === true')
    && /downloaded/.test(await ev(`document.querySelector(${q(CARD + ' .upd-note')})?.textContent || ''`)));
  await press('Update now');
  await waitFor(SAVE_Q);
  await answer("Don't save");
  await waitTitle('Update installed — restarting');
  t.ok("updates: Don't save goes on to install", (await calls('installUpdate')).length === 1);

  // another window kept its changes: back to "available", with the reason; an error offers Try again
  await desktop();
  await waitCard();
  const kept = 'A window with unsaved changes stayed open, so the update was not installed.';
  await ev(`window.__native.upd.install = { ok: false, canceled: true, reason: ${q(kept)} }`);
  await press('Update now');
  await waitFor(`document.querySelector(${q(CARD + ' .upd-note')})?.textContent === ${q(kept)}`);
  t.ok('updates: when another window stays open, the card says why and offers the update again', await title() === 'Inkwell PDF 1.4.0 is available' && JSON.stringify(await buttons()) === '["Later","Update now"]');
  await ev(`window.__native.upd.install = { ok: false, reason: "apt couldn't install the update: dpkg was interrupted" }`);
  await press('Update now');
  await waitTitle("Couldn't install the update");
  const err = await ev(`document.querySelector(${q(CARD + ' .upd-err')})?.textContent`);
  t.ok('updates: an install error says what went wrong, with Try again', /dpkg was interrupted/.test(err) && JSON.stringify(await buttons()) === '["Close","Try again"]', err);
  await b.screenshot('updates-error');
  await ev(`window.__native.upd.install = { ok: true, how: 'deb' }`);
  await press('Try again');
  await waitTitle('Update installed — restarting');
  t.ok('updates: Try again installs', (await calls('installUpdate')).length === 3);
  await clean('installing');

  // ---- File > Check for Updates
  await desktop({ update: 'current' });
  await waitFor(`!!document.querySelector('.empty.home')`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'checkUpdate')`, 6000);
  await sleep(600);
  t.ok('updates: when Inkwell is up to date, the check when it opens shows nothing', await noCard());
  await ev(`window.__native.upd.delay = 900; window.__native.fire('menu', 'check-updates')`);
  await waitTitle('Checking for updates');
  t.ok('updates: File > Check for Updates shows that it is checking', await ev(`!!document.querySelector(${q(CARD + ' .upd-bar.indet')})`) && JSON.stringify(await buttons()) === '["Cancel"]');
  await waitTitle("You're up to date");
  t.ok("updates: then \"You're up to date\" with the version", await ev(`document.querySelector(${q(CARD + ' p')})?.textContent`) === 'Inkwell PDF 1.0.0-test is the newest version.'
    && JSON.stringify(await buttons()) === '["Close"]' && JSON.stringify((await calls('checkUpdate')).at(-1)) === '["checkUpdate",null]');
  await b.screenshot('updates-current');
  await press('Close');
  t.ok('updates: Close closes the card', await noCard());
  await ev(`window.__native.upd.mode = 'error'; window.__native.upd.delay = 50; window.__native.fire('menu', 'check-updates')`);
  await waitTitle("Couldn't check for updates");
  t.ok('updates: a failed check says why, with Try again', /couldn't reach GitHub/.test(await ev(`document.querySelector(${q(CARD + ' .upd-err')})?.textContent`))
    && JSON.stringify(await buttons()) === '["Close","Try again"]');
  await ev(`window.__native.upd.mode = 'available'`);
  await press('Try again');
  await waitTitle('Inkwell PDF 1.4.0 is available');
  t.ok('updates: Try again checks again and finds the new version', JSON.stringify(await buttons()) === '["Later","Update now"]');
  await press('Later');
  await clean('check for updates');

  // ---- this window is asked to close because another one installs an update
  await desktop({ update: 'current', ready: ['basic'] });
  await waitFor(`document.querySelectorAll('#pages .page').length === 3`);
  await ev(`window.__native.fire('closeForUpdate')`);
  await waitFor(`window.__native.calls.some(c => c[0] === 'keepOpenForUpdate')`);
  const order = (await ev('window.__native.calls')).map(c => c[0]).filter(c => c === 'close' || c === 'keepOpenForUpdate');
  t.ok('updates: asked to close for an update, a window without changes closes', JSON.stringify(order) === '["close","keepOpenForUpdate"]', JSON.stringify(order));
  await ev(`document.querySelector('[aria-label="Rotate page 1"]').click()`);
  await waitFor(`window.__native.dirty === true`);
  await ev(`window.__native.fire('closeForUpdate')`);
  await waitFor(SAVE_Q);
  await answer('Cancel');
  await waitFor(`window.__native.calls.filter(c => c[0] === 'keepOpenForUpdate').length === 2`);
  t.ok('updates: one with unsaved changes asks; on Cancel it stays open', (await calls('close')).length === 1);

  // ---- Preferences: the switch, and no check at all when it is off
  await desktop();
  await waitFor(`!!document.querySelector('.empty.home')`);
  await ev(`window.__native.fire('menu', 'preferences')`);
  await waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Preferences'`);
  const box = `[...document.querySelectorAll('.modal:not([hidden]) label.check')].find(l => l.textContent === 'Check for updates when Inkwell opens')`;
  t.ok('updates: Preferences has "Check for updates when Inkwell opens", on at first', await ev(`${box}?.querySelector('input').checked === true`)
    && /Nothing about you or your documents is sent/.test(await ev(`document.querySelector('.modal:not([hidden]) .formgrid').textContent`)));
  await ev(`${box}.querySelector('input').click()`);
  await ev(`[...document.querySelectorAll('.modal:not([hidden]) .sheet-foot .btn')].find(x => x.textContent === 'Save').click()`);
  t.ok('updates: turning it off is kept', await ev(`localStorage.getItem('inkwell.checkUpdates') === 'false'`));
  await waitCard();   // this session's check had started; the card waited for Preferences to close
  await press('Later');
  await desktop({}, false);
  await waitFor(`!!document.querySelector('.empty.home')`);
  await sleep(4500);
  t.ok('updates: with the switch off, Inkwell does not check when it opens', await noCard() && !(await calls('checkUpdate')).length);
  await ev(`window.__native.fire('menu', 'check-updates')`);
  await waitTitle('Inkwell PDF 1.4.0 is available');
  t.ok('updates: with the switch off, File > Check for Updates still checks', JSON.stringify(await calls('checkUpdate')) === '[["checkUpdate",null]]');
  await press('Later');
  await clean('preferences');
  await ev(`localStorage.removeItem('inkwell.checkUpdates')`);

  // ---- the web edition: no bridge, so no check, no card and no switch
  await open('app/index.html', { before: RESET });
  await waitFor(`document.querySelectorAll('#pages .page').length > 0`);
  await sleep(4000);
  t.ok('updates: the web edition shows no update card', await noCard());
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))`);
  await waitFor(`document.querySelector('.modal:not([hidden]) h2')?.textContent === 'Preferences'`);
  t.ok('updates: the web edition has no update switch in Preferences', !(await ev(`/Check for updates|Updates/.test(document.querySelector('.modal:not([hidden]) .formgrid').textContent)`)));
  await escape();
  await clean('web edition');
}
