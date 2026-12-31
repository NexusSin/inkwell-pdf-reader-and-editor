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

// The old userData folder, moved whole to `to` (settings, saved signatures and stamps, recent files, the downloaded
// translation models and dictionaries) when it is there and `to` is not: true when it was moved. Never merged into a
// Morax folder that already exists, so a second start (or a person who already used Morax) changes nothing.
function moveUserData({ from, to }) {
  let st;
  try { st = fs.lstatSync(from); } catch { return false; }
  if (!st.isDirectory() || fs.existsSync(to)) return false;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); }
  catch (err) {
    // (another file system: copied, then the old one removed only once the copy is whole)
    if (err.code !== 'EXDEV') throw err;
    fs.cpSync(from, to, { recursive: true, preserveTimestamps: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
  return true;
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

module.exports = { moveUserData, oldUserData, linuxDesktop, OLD_NAME, OLD_DESKTOP, NEW_DESKTOP };
