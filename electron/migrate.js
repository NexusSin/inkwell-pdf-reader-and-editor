'use strict';
// Moving an install of Inkwell PDF (the app's name up to 1.4.0) over to Morax, on Morax's first start. The old names
// below are the migration's own: they say what to look for, and nothing else in the app uses them.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OLD_NAME = 'Inkwell PDF';            // its userData folder: ~/.config/Inkwell PDF, %APPDATA%\Inkwell PDF
const OLD_DESKTOP = 'inkwell-pdf.desktop';
const OLD_ID = 'inkwell-pdf';              // its menu entry, icons, thumbnailer and command in a "just for me" install
const NEW_DESKTOP = 'morax.desktop';
const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];

// Files of Morax's own in its userData folder (and Inkwell's in its), as opposed to what Chromium writes there by itself:
// the page's storage (settings, signatures, stamps, the recent list's names), the recent files and window position,
// the downloaded translation models and spelling dictionaries.
const APP_DATA = ['Local Storage', 'IndexedDB', 'recent.json', 'window-state.json', 'translation-models', 'dictionaries'];
const MARKER = '.moved-from-inkwell-pdf';   // written once the old folder's data is in Morax's: never again after that
const REQUEST = '.bring-inkwell-pdf';       // "Bring them over" was chosen: done at the next start, before anything opens the folder
const OFFER = '.inkwell-pdf-offer';         // { asked, never }: how often "Not now" was answered
const BACKUP_NAME = 'Morax (before Inkwell settings)';
// Chromium's own files, which the old folder's copies of may be dropped once its data is moved: Morax's start made
// its own (Crashpad exists before main.js runs), and an old process lock must never be taken over.
const CHROMIUM = new Set(['Crashpad', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'Local State', 'Preferences', 'Cache', 'Code Cache',
  'GPUCache', 'GPUPersistentCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Dictionaries', 'Shared Dictionary', 'Session Storage',
  'Network Persistent State', 'TransportSecurity', 'Trust Tokens', 'Trust Tokens-journal', 'Cookies', 'Cookies-journal', 'blob_storage',
  'DIPS', 'DIPS-wal', 'Extension State', 'declarative_performance_observer.db', 'declarative_performance_observer.db-journal', 'SharedStorage', 'SharedStorage-wal', 'shared_proto_db', 'VideoDecodeStats']);
const NEVER_MOVE = name => name.startsWith('Singleton');   // another process's lock, live or stale: never Morax's

const lexists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };
const isDir = p => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
const hasAppData = dir => APP_DATA.some(n => lexists(path.join(dir, n)));

// An Inkwell PDF that is still running (its lock names this host and a live process): its folder is left alone until
// a later start.
function inUse(dir) {
  try {
    const lock = fs.readlinkSync(path.join(dir, 'SingletonLock'));
    const at = lock.lastIndexOf('-'), host = lock.slice(0, at), pid = Number(lock.slice(at + 1));
    if (host !== os.hostname() || !Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
    process.kill(pid, 0);
    return true;
  } catch { return false; }
}

function moveEntry(src, dst) {
  try { fs.renameSync(src, dst); }
  catch (err) {
    // (another file system: copied, then the old one removed only once the copy is whole)
    if (err.code !== 'EXDEV') throw err;
    fs.cpSync(src, dst, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

// The old userData folder's data, moved into Morax's folder `to`: true when it was. This runs at the top of main.js,
// but Electron has made `to` already by then (its crash reporter's Crashpad folder, at least), so `to` counts as empty
// while it holds none of Morax's own data (APP_DATA). Each entry moves (entries `to` already has stay where they are,
// and the old copies of Chromium's own files then go), the old folder goes once it is empty, and the marker keeps this
// from running again. A Morax folder that has data of its own is never merged into: see offerState.
function moveUserData({ from, to }) {
  if (!isDir(from) || !hasAppData(from) || lexists(path.join(to, MARKER)) || hasAppData(to) || inUse(from)) return false;
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(from)) {
    if (NEVER_MOVE(name) || lexists(path.join(to, name))) continue;
    moveEntry(path.join(from, name), path.join(to, name));
  }
  for (const name of fs.readdirSync(from)) {
    if (CHROMIUM.has(name) || NEVER_MOVE(name)) fs.rmSync(path.join(from, name), { recursive: true, force: true });
  }
  try { fs.rmdirSync(from); } catch {}   // (kept if something unknown is left in it)
  fs.writeFileSync(path.join(to, MARKER), JSON.stringify({ from, at: new Date().toISOString() }) + '\n');
  return true;
}

// Morax 1.5.0 missed the move (it took the folder Electron had made for data of its own), so a person who ran it has
// Inkwell's data and Morax's side by side. Returns 'ask' (offer to bring Inkwell's over), 'ask-last' (the second time,
// with "Don't ask again"), or null.
function offerState({ from, to }) {
  if (!isDir(from) || !hasAppData(from) || lexists(path.join(to, MARKER)) || !hasAppData(to)) return null;
  let st = {};
  try { st = JSON.parse(fs.readFileSync(path.join(to, OFFER), 'utf8')) || {}; } catch {}
  if (st.never === true) return null;
  return st.asked > 0 ? 'ask-last' : 'ask';
}

// The person's answer: yes asks the next start to bring the data over (main.js restarts Morax); no asks again next
// time, unless "Don't ask again" was ticked.
function answerOffer({ to, yes, never = false }) {
  if (yes) { fs.writeFileSync(path.join(to, REQUEST), ''); return; }
  let st = {};
  try { st = JSON.parse(fs.readFileSync(path.join(to, OFFER), 'utf8')) || {}; } catch {}
  fs.writeFileSync(path.join(to, OFFER), JSON.stringify({ asked: (Number(st.asked) || 0) + 1, never: !!never }) + '\n');
}
const bringOverRequested = to => lexists(path.join(to, REQUEST));

// "Bring them over", at the start after it was chosen: Morax's own data goes aside, next to it, into "Morax (before
// Inkwell settings)" (kept, not deleted), then the old folder's data moves in as on a first start.
function bringOver({ from, to }) {
  fs.rmSync(path.join(to, REQUEST), { force: true });
  if (!isDir(from) || !hasAppData(from) || lexists(path.join(to, MARKER)) || inUse(from)) return false;
  let backup = path.join(path.dirname(to), BACKUP_NAME);
  for (let n = 2; lexists(backup); n++) backup = path.join(path.dirname(to), `${BACKUP_NAME} ${n}`);
  fs.mkdirSync(backup, { mode: 0o700 });
  for (const name of fs.readdirSync(to)) {
    if (name === 'Crashpad' || NEVER_MOVE(name)) continue;   // (in use by this start)
    moveEntry(path.join(to, name), path.join(backup, name));
  }
  return moveUserData({ from, to });
}
const oldUserData = appDataDir => path.join(appDataDir, OLD_NAME);

const run = (cmd, args) => new Promise(resolve => {
  execFile(cmd, args, { timeout: 10000, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
});

// Linux: Morax takes Inkwell's place as the default PDF app (the way the setup wizard sets it, through xdg-mime), where
// Inkwell was the default and a Morax menu entry exists to point at. And what an old "just for me" install left in
// ~/.local (its menu entry, icons, thumbnailer and command, as its uninstall removes them) goes, unless this Morax runs
// from that install (the old updater replaced its AppImage in place), whose menu entry is then the one that works.
// Returns what it did, for the log and the tests.
async function linuxDesktop({ home = os.homedir(), execPath = process.execPath, dataDirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':'),
  dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), appImage = process.env.APPIMAGE, xdgMime = run } = {}) {
  const done = [];
  const hasEntry = [dataHome, ...dataDirs].some(d => d && fs.existsSync(path.join(d, 'applications', NEW_DESKTOP)));
  if (hasEntry && await xdgMime('xdg-mime', ['query', 'default', 'application/pdf']) === OLD_DESKTOP) {
    if (await xdgMime('xdg-mime', ['default', NEW_DESKTOP, 'application/pdf']) !== null) done.push('default');
  }
  const oldPrefix = path.join(home, '.local', 'opt', OLD_ID);
  // (an AppImage runs from its mount: the file itself is in APPIMAGE) Its menu entry stays, as it starts this program,
  // but is called Morax, and names Morax's window class so the dock matches the window to it.
  if ([execPath, appImage].some(p => p && p.startsWith(oldPrefix + path.sep))) {
    const entry = path.join(dataHome, 'applications', OLD_DESKTOP);
    try {
      const st = fs.lstatSync(entry);
      const text = st.isFile() && (!process.getuid || st.uid === process.getuid()) ? fs.readFileSync(entry, 'utf8') : '';
      if (/^Name=Inkwell PDF$/m.test(text)) {
        fs.writeFileSync(entry, text.replace(/^Name=Inkwell PDF$/m, 'Name=Morax').replace(/^StartupWMClass=inkwell-pdf$/m, 'StartupWMClass=morax'));
        done.push('renamed ' + path.relative(home, entry));
      }
    } catch {}
    return done;
  }
  const remove = f => { try { if (fs.lstatSync(f)) { fs.rmSync(f, { force: true }); done.push(path.relative(home, f)); } } catch {} };
  remove(path.join(dataHome, 'applications', OLD_DESKTOP));
  for (const size of ICON_SIZES) remove(path.join(dataHome, 'icons', 'hicolor', `${size}x${size}`, 'apps', `${OLD_ID}.png`));
  remove(path.join(dataHome, 'thumbnailers', `${OLD_ID}.thumbnailer`));
  // (its command only where it is the old install's link, as the old uninstall checked)
  const bin = path.join(home, '.local', 'bin', OLD_ID);
  try { if (fs.readlinkSync(bin) === path.join(oldPrefix, OLD_ID)) remove(bin); } catch {}
  return done;
}

module.exports = { moveUserData, offerState, answerOffer, bringOverRequested, bringOver, hasAppData, oldUserData, linuxDesktop,
  OLD_NAME, OLD_DESKTOP, NEW_DESKTOP, MARKER, BACKUP_NAME };
