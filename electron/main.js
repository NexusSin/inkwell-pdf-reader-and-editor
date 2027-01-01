'use strict';
// Morax's main process: windows, the app:// protocol, native file dialogs, recent files and the menu.
// The page talks to it only through the bridge in preload.js (docs/ARCHITECTURE.md).
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, screen, session, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const appProtocol = require('./protocol');
const appMenu = require('./menu');
const updater = require('./updater');
const translation = require('./translation');
const typeset = require('./typeset');
const fonts = require('./fonts');
const migrate = require('./migrate');

const SMOKE = process.env.MORAX_SMOKE_TEST === '1' || process.argv.includes('--smoke-test');
// A real start that checks the move from Inkwell PDF (electron/smoke.js starts Morax this way, with a throwaway
// XDG_CONFIG_HOME): no window on screen, one line of results on stdout, then it quits. 'read' and 'write:<name>'
// read or set the page's stored author name; 'answer:yes|no|never' also answers the offer to bring Inkwell's data over.
const CHECK = !SMOKE && /^(read|write:.{1,40}|answer:(yes|no|never))$/.test(process.env.MORAX_MIGRATION_CHECK || '') ? process.env.MORAX_MIGRATION_CHECK : null;
const APP_ID = 'io.github.nexussin.inkwell';
const DESK = { light: '#E7DFD2', dark: '#0E0B08' };   // the page's desk colour (styles.css --desk), painted before the first frame
// Linux and Windows: the page draws the title bar itself (its top bar, with the app's menus). The system's window
// buttons stay, drawn over its right end in the page's colours, which the page sends when its theme is set.
const OWN_TITLE_BAR = process.platform !== 'darwin';
const TITLE_BAR_HEIGHT = 44;
// (styles.css --chrome and --text of each theme, so the window buttons sit on the top bar's own colour)
const TITLE_COLORS = { light: { color: '#FBF8F2', symbolColor: '#1D1712' }, dark: { color: '#19140F', symbolColor: '#F2EADD' } };
const MAX_RECENT = 20;
const MAX_FILE_BYTES = 1024 * 1024 * 1024;    // 1 GiB: the bytes travel through IPC in one piece
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const PDF_FILTERS = [{ name: 'PDF documents', extensions: process.platform === 'linux' ? ['pdf', 'PDF'] : ['pdf'] }];
const PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);

// ---------- before ready ----------

appProtocol.registerSchemes();
app.enableSandbox();

// The smoke test runs against a throwaway profile, so it never touches the person's recent files or signatures.
// Chromium writes a little more into the profile after the 'quit' event, so each run also removes the folders
// that earlier runs left behind: only ours (marker file, our uid, not a symlink).
let smokeDir = null;
if (SMOKE) {
  const MARK = '.morax-smoke';
  for (const name of fs.readdirSync(os.tmpdir())) {
    const dir = path.join(os.tmpdir(), name);
    try {
      const st = fs.lstatSync(dir);
      if (name.startsWith('morax-smoke-') && st.isDirectory() && (!process.getuid || st.uid === process.getuid())
        && fs.existsSync(path.join(dir, MARK))) fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
  smokeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morax-smoke-'));
  fs.writeFileSync(path.join(smokeDir, MARK), '');
  app.setPath('userData', smokeDir);
}

// Inkwell PDF, this app's name up to 1.4.0: its settings, saved signatures and stamps, recent files and downloaded
// translation models move to Morax's folder on the first start, before anything opens that folder (migrate.js). The
// first window says so, once.
// This runs before the single-instance lock, the window and its session, so nothing has opened the folder's Local
// Storage or other databases yet. If Morax 1.5.0 missed the move (see migrate.offerState), the first window offers it.
let migratedFrom = null, inkwellOffer = null;
const checkAtStart = CHECK ? { entries: fs.existsSync(app.getPath('userData')) ? fs.readdirSync(app.getPath('userData')).sort() : [], open: openUnder(app.getPath('userData')) } : null;
if (!SMOKE) {
  try {
    const from = migrate.oldUserData(app.getPath('appData')), to = app.getPath('userData');
    if (migrate.bringOverRequested(to) ? migrate.bringOver({ from, to }) : migrate.moveUserData({ from, to })) migratedFrom = from;
    else inkwellOffer = migrate.offerState({ from, to });
  } catch (err) { console.error('migrate:', err.message); }
}
const checkMigrated = migratedFrom !== null;
// (the migration check: files this process has open in the folder, as Linux lists them)
function openUnder(dir) {
  try { return fs.readdirSync('/proc/self/fd').map(fd => { try { return fs.readlinkSync('/proc/self/fd/' + fd); } catch { return ''; } }).filter(p => p.startsWith(dir + path.sep)); }
  catch { return null; }
}

// The offer, in the first window: yes restarts Morax, which brings the data over before anything opens the folder.
async function offerInkwell(win, answer = null) {
  const state = inkwellOffer;
  inkwellOffer = null;
  if (!state) return null;
  const to = app.getPath('userData');
  let yes, never = false;
  if (answer) { yes = answer === 'yes'; never = answer === 'never'; }
  else {
    const r = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Bring them over', 'Not now'], defaultId: 0, cancelId: 1, noLink: true,
      message: "Your settings, signatures and translation languages from Inkwell PDF weren't brought over.",
      detail: 'Bring them over now? Morax restarts.',
      ...(state === 'ask-last' ? { checkboxLabel: "Don't ask again" } : {}),
    });
    yes = r.response === 0; never = !yes && r.checkboxChecked === true;
  }
  migrate.answerOffer({ to, yes, never });
  if (yes && !answer) { app.relaunch(); app.quit(); }
  return state;
}

// ---------- files and fileIds ----------

function isPdfFile(p) {
  try {
    return typeof p === 'string' && path.isAbsolute(p) && /\.pdf$/i.test(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// PDFs named on a command line. A packaged app's argv is [exe, ...args]; `electron .` adds the app path.
// On Windows argv also carries Chromium switches, and desktop files on Linux pass file:// URIs (%U).
function pdfPathsFromArgv(argv, cwd) {
  const out = [];
  for (const arg of argv.slice(process.defaultApp ? 2 : 1)) {
    if (typeof arg !== 'string' || arg === '' || arg.startsWith('-')) continue;
    let p = arg;
    if (/^file:\/\//i.test(arg)) {
      try {
        const host = new URL(arg).hostname;
        if (host && host !== 'localhost') continue;   // file://server/share/... is a network path
        p = fileURLToPath(arg);
      } catch { continue; }
    } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) {
      continue;
    }
    if (isNetworkPath(p)) continue;
    p = path.resolve(cwd || process.cwd(), p);
    if (isLocalPdfFile(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

// On Windows, even a stat() of \\server\share\x.pdf makes the system sign in to that server with the person's
// NTLM credentials. Paths from a command line or a second instance are never followed there. (\\?\ and \\.\
// device paths are refused too.) Paths the person picks in a dialog or drops are not checked here.
function isNetworkPath(p) {
  return process.platform === 'win32' && typeof p === 'string' && /^[\\/]{2}/.test(p);
}

const isLocalPdfFile = p => !isNetworkPath(p) && isPdfFile(p);

// One map for the whole app session: a fileId works in every window. The same path always gets the same id.
const idToPath = new Map();
const keyToId = new Map();
const pathKey = p => (process.platform === 'win32' ? p.toLowerCase() : p);

function fileIdFor(p) {
  const key = pathKey(p);
  let id = keyToId.get(key);
  if (!id) {
    id = crypto.randomUUID();
    keyToId.set(key, id);
    idToPath.set(id, p);
  }
  return id;
}

const pathOf = id => (typeof id === 'string' ? idToPath.get(id) ?? null : null);

async function readOpened(id) {
  const p = pathOf(id);
  if (!p) throw new Error('Morax does not know this file.');
  const name = path.basename(p);
  const st = await fsp.stat(p).catch(() => null);
  if (!st || !st.isFile()) throw new Error(`"${name}" is no longer available. It may have been moved or deleted.`);
  if (st.size > MAX_FILE_BYTES) throw new Error(`"${name}" is too large to open (over 1 GB).`);
  return { fileId: id, name, bytes: await fsp.readFile(p) };
}

async function readMany(ids) {
  const files = [];
  for (const id of ids) {
    try { files.push(await readOpened(id)); } catch (err) { console.error(err.message); }
  }
  return files;
}

// A file name the page suggested, made safe to use as one. ext, when given, is appended if missing.
function safeName(name, fallback, ext = '') {
  let n = String(name ?? '').split(/[\\/]/).pop();
  n = n.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 180);
  if (!n) n = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`;
  if (ext && !n.toLowerCase().endsWith(ext)) n += ext;
  return n;
}

function writeJsonAtomicSync(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

async function renameWithRetry(from, to) {
  // On Windows a virus scanner or the search indexer can hold the target for a moment.
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      if (process.platform !== 'win32' || i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await new Promise(r => setTimeout(r, 100 * (i + 1)));
    }
  }
}

// Writes a temp file next to the target and renames it over the target, so a failed save never leaves a
// half-written PDF. Returns the path actually written (a symlink is followed to its file).
async function writeAtomic(target, bytes) {
  try { if ((await fsp.lstat(target)).isSymbolicLink()) target = await fsp.realpath(target); } catch {}
  let mode = null;
  try {
    const st = await fsp.stat(target);
    if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
    mode = st.mode & 0o7777;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const dir = path.dirname(target);
  const tmp = path.join(dir, `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.morax-tmp`);
  const fh = await fsp.open(tmp, 'wx', mode ?? 0o666);
  try {
    await fh.writeFile(bytes);
    await fh.sync();
  } catch (err) {
    await fh.close().catch(() => {});
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  await fh.close();
  try {
    if (mode !== null && process.platform !== 'win32') await fsp.chmod(tmp, mode);
    await renameWithRetry(tmp, target);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  if (process.platform !== 'win32') {
    try { const d = await fsp.open(dir, 'r'); await d.sync(); await d.close(); } catch {}
  }
  return target;
}

function fsMessage(err, target) {
  const name = path.basename(target);
  const where = path.dirname(target);
  switch (err?.code) {
    case 'EACCES':
    case 'EPERM': return `Morax can't write "${name}". Check that you can change files in ${where} and that no other program has the file open.`;
    case 'EBUSY': return `"${name}" is in use by another program. Close it there and try again.`;
    case 'ENOSPC': return `There isn't enough free space to save "${name}".`;
    case 'EROFS': return `${where} is read-only.`;
    case 'ENOENT': return `The folder ${where} no longer exists.`;
    case 'EISDIR': return `"${name}" is a folder, not a file.`;
    default: return `Morax couldn't save "${name}": ${err?.message ?? err}`;
  }
}

// ---------- recent files (userData/recent.json) ----------

let recentCache = null;
const recentFile = () => path.join(app.getPath('userData'), 'recent.json');

function recentLoad() {
  if (recentCache) return recentCache;
  try {
    const j = JSON.parse(fs.readFileSync(recentFile(), 'utf8'));
    recentCache = (Array.isArray(j.files) ? j.files : []).filter(p => typeof p === 'string' && path.isAbsolute(p)).slice(0, MAX_RECENT);
  } catch {
    recentCache = [];
  }
  return recentCache;
}

function recentStore(list) {
  recentCache = list.slice(0, MAX_RECENT);
  try { writeJsonAtomicSync(recentFile(), { files: recentCache }); } catch (err) { console.error('recent.json:', err.message); }
  scheduleMenu();
}

function recentAdd(p) {
  const key = pathKey(p);
  recentStore([p, ...recentLoad().filter(x => pathKey(x) !== key)]);
  try { app.addRecentDocument(p); } catch {}
}

function recentRemove(p) {
  const key = pathKey(p);
  recentStore(recentLoad().filter(x => pathKey(x) !== key));
}

// Newest first, only files that still exist; the ones that don't are dropped from the list for good.
function recentList() {
  const all = recentLoad();
  const live = all.filter(isPdfFile);
  if (live.length !== all.length) recentStore(live);
  return live;
}

const recentItems = () => recentList().map(p => ({ fileId: fileIdFor(p), name: path.basename(p), folder: path.dirname(p) }));

// ---------- window size and position (userData/window-state.json) ----------

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; }
}

function saveWindowState(win) {
  try {
    const b = win.getNormalBounds();
    writeJsonAtomicSync(stateFile(), { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() });
  } catch {}
}

const clamp = (v, lo, hi, dflt) => (Number.isFinite(v) ? Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi))) : dflt);

function visibleOnADisplay(b) {
  return screen.getAllDisplays().some(({ workArea: a }) => {
    const w = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
    const h = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
    return w >= 120 && h >= 80;
  });
}

// New windows opened from another one cascade from it; the first one uses the remembered place.
function initialBounds(parent) {
  if (parent && !parent.isDestroyed()) {
    const b = parent.getNormalBounds();
    const area = screen.getDisplayMatching(b).workArea;
    let x = b.x + 28;
    let y = b.y + 28;
    if (x + b.width > area.x + area.width || y + b.height > area.y + area.height) { x = area.x + 24; y = area.y + 24; }
    return { bounds: { x, y, width: b.width, height: b.height }, maximized: false };
  }
  const saved = loadWindowState() || {};
  const area = screen.getPrimaryDisplay().workArea;
  const width = clamp(saved.width, 480, area.width, Math.min(1280, area.width));
  const height = clamp(saved.height, 420, area.height, Math.min(900, area.height));
  if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const b = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
    if (visibleOnADisplay(b)) return { bounds: b, maximized: !!saved.maximized };
  }
  return { bounds: { width, height }, maximized: !!saved.maximized };
}

// ---------- windows ----------

// id -> { win, pending: fileIds for ready(), readyCalled, hasDocument, dirty, forceClose, resumeQuit, fileId }
const wins = new Map();
let quitting = false;
let linkPromptOpen = false;
let lastDir = null;

const stateOf = win => (win && !win.isDestroyed() ? wins.get(win.id) ?? null : null);

function defaultFolder(st) {
  const p = pathOf(st?.fileId);
  if (p) return path.dirname(p);
  if (lastDir) return lastDir;
  try { return app.getPath('documents'); } catch { return os.homedir(); }
}

function bringToFront(win) {
  if (SMOKE || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

function createWindow({ files = [], parent = null } = {}) {
  const { bounds, maximized } = initialBounds(parent);
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 480,
    minHeight: 420,
    show: false,
    backgroundColor: DESK[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
    title: app.getName(),
    ...(OWN_TITLE_BAR ? { titleBarStyle: 'hidden', titleBarOverlay: { ...TITLE_COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'], height: TITLE_BAR_HEIGHT } } : {}),
    icon: fs.existsSync(ICON) ? ICON : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
      devTools: !app.isPackaged,
      additionalArguments: [`--morax-version=${app.getVersion()}`],
    },
  });
  if (OWN_TITLE_BAR) win.setMenuBarVisibility(false);   // the page shows the menu in its title bar
  const id = win.id;
  // canSave: the fileIds this window may save over without asking (see saveDocument).
  const st = { win, pending: [...files], readyCalled: false, hasDocument: files.length > 0, dirty: false, forceClose: false, resumeQuit: false, fileId: files[0] ?? null, canSave: new Set(files) };
  wins.set(id, st);

  const wc = win.webContents;
  wc.on('will-navigate', e => e.preventDefault());
  wc.setWindowOpenHandler(({ url }) => { askOpenExternal(win, url); return { action: 'deny' }; });
  wc.on('render-process-gone', (_e, details) => onRendererGone(win, details));
  win.on('page-title-updated', () => scheduleMenu());
  win.once('ready-to-show', () => {
    if (SMOKE || CHECK) return;   // the smoke test and the migration check never put a window on screen
    if (maximized) win.maximize();
    win.show();
  });
  win.on('close', e => onClose(win, e));
  win.on('closed', () => { wins.delete(id); translation.cancel(id); typeset.cancel(id); scheduleMenu(); });   // a model download or a translated copy it started stops

  win.loadURL(`${appProtocol.ORIGIN}/index.html`);
  scheduleMenu();
  return win;
}

// Hands files to a window: through ready() if the page hasn't asked yet, else through onOpenFiles.
async function deliver(win, ids) {
  const st = stateOf(win);
  if (!st || !ids.length) return;
  st.hasDocument = true;
  for (const id of ids) st.canSave.add(id);
  if (!st.readyCalled) { st.pending.push(...ids); return; }
  const files = await readMany(ids);
  if (files.length && !win.isDestroyed()) {
    st.fileId = files[0].fileId;
    win.webContents.send('inkwell:open-files', files);
  }
}

// Files from a second instance or macOS open-file: each goes to a window that shows no document, or a new one.
function routeExternal(paths) {
  let target = null;
  for (const p of paths) {
    if (!isLocalPdfFile(p)) continue;
    const fid = fileIdFor(p);
    recentAdd(p);
    const empty = [...wins.values()].find(s => !s.win.isDestroyed() && !s.hasDocument);
    if (empty) {
      deliver(empty.win, [fid]);
      target = empty.win;
    } else {
      const parent = BrowserWindow.getFocusedWindow() ?? [...wins.values()].at(-1)?.win ?? null;
      createWindow({ files: [fid], parent });
      target = null;   // a new window shows and focuses itself when it's ready
    }
  }
  if (target) bringToFront(target);
  else if (!paths.length) {
    const any = BrowserWindow.getFocusedWindow() ?? [...wins.values()].at(-1)?.win;
    if (any) bringToFront(any); else createWindow();
  }
}

function onClose(win, e) {
  const st = stateOf(win);
  if (st && st.dirty && !st.forceClose && !win.webContents.isCrashed()) {
    e.preventDefault();
    st.resumeQuit = quitting;
    bringToFront(win);
    win.webContents.send('inkwell:close-requested');
    return;
  }
  saveWindowState(win);
}

function closeForReal(win) {
  const st = stateOf(win);
  if (!st) return;
  st.forceClose = true;
  const resume = st.resumeQuit;
  win.close();
  if (resume) setImmediate(() => app.quit());
}

function onRendererGone(win, details) {
  if (details.reason === 'clean-exit' || win.isDestroyed()) return;
  const st = stateOf(win);
  if (st) st.dirty = false;
  if (SMOKE) return;
  dialog.showMessageBox(win, {
    type: 'error',
    buttons: ['Reload', 'Close Window'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    message: 'Morax stopped working in this window.',
    detail: 'Changes that were not saved are lost. Reload to open the document again from disk.',
  }).then(({ response }) => {
    if (win.isDestroyed()) return;
    if (response !== 0) { win.destroy(); return; }
    if (st) Object.assign(st, { readyCalled: false, pending: st.fileId ? [st.fileId] : [], hasDocument: !!st.fileId });
    win.loadURL(`${appProtocol.ORIGIN}/index.html`);
  }).catch(() => {});
}

// Links in documents arrive through window.open. Only https: links, and only after the person says yes.
async function askOpenExternal(win, url) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (u.protocol !== 'https:' || u.href.length > 2048 || linkPromptOpen || SMOKE || win.isDestroyed()) return;
  linkPromptOpen = true;
  try {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Open Link', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      title: 'Open link',
      message: 'Open this link in your browser?',
      detail: u.href,
    });
    if (response === 0) await shell.openExternal(u.href);
  } catch (err) {
    console.error(err.message);
  } finally {
    linkPromptOpen = false;
  }
}

// ---------- save and export ----------

function checkRequest(req, allowed) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) throw new Error('Expected a request object.');
  for (const k of Object.keys(req)) if (!allowed.includes(k)) throw new Error(`Unexpected field "${k}".`);
  if (!(req.bytes instanceof Uint8Array) || req.bytes.length === 0) throw new Error('Expected the file contents as a non-empty Uint8Array.');
  if (req.bytes.length > MAX_FILE_BYTES) throw new Error('The file is too large to save (over 1 GB).');
  if (typeof req.suggestedName !== 'string') throw new Error('Expected suggestedName to be a string.');
}

function checkFilters(filters) {
  if (!Array.isArray(filters) || filters.length > 10) throw new Error('Expected filters to be a short array.');
  return filters.map(f => {
    if (!f || typeof f.name !== 'string' || !Array.isArray(f.extensions) || !f.extensions.length || f.extensions.length > 20
      || !f.extensions.every(e => typeof e === 'string' && /^(\*|[A-Za-z0-9]{1,16})$/.test(e))) {
      throw new Error('Each filter needs a name and a list of extensions such as ["txt"].');
    }
    return { name: f.name.slice(0, 100), extensions: [...f.extensions] };
  });
}

// Shows the save dialog. ext is added when the chosen name lacks it (GTK dialogs don't add it), with a
// replace-confirmation if that new name exists: the dialog only confirmed the name it saw.
async function askSavePath(win, { title, folder, name, filters, ext, force }) {
  const r = await dialog.showSaveDialog(win, {
    title,
    defaultPath: path.join(folder, name),
    filters,
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  });
  if (r.canceled || !r.filePath) return null;
  let p = r.filePath;
  const cur = path.extname(p).toLowerCase();
  if (ext && (force ? cur !== ext : cur === '')) {
    p += ext;
    if (fs.existsSync(p)) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Replace', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        message: `"${path.basename(p)}" already exists. Do you want to replace it?`,
        detail: `It is in ${path.dirname(p)}.`,
      });
      if (response !== 0) return null;
    }
  }
  lastDir = path.dirname(p);
  return p;
}

async function saveDocument(win, st, req) {
  try {
    checkRequest(req, ['bytes', 'fileId', 'suggestedName', 'saveAs']);
    if (req.saveAs != null && typeof req.saveAs !== 'boolean') throw new Error('Expected saveAs to be true or false.');
    if (req.fileId != null && typeof req.fileId !== 'string') throw new Error('Expected fileId to be a string.');
  } catch (err) {
    return { status: 'error', message: err.message };
  }
  const known = req.fileId != null ? pathOf(req.fileId) : null;
  if (req.fileId != null && !known) {
    return { status: 'error', message: 'Morax does not know this file. Use Save As to choose where to save it.' };
  }
  let target = known && !req.saveAs && /\.pdf$/i.test(known) ? known : null;
  // Saving over a file this window wasn't given (by the command line, its open dialog, a drop or its own Save
  // As), such as one reopened from the recent list, asks first: a page taken over by a hostile PDF could
  // otherwise overwrite every recent file without anyone seeing it.
  if (target && !st.canSave.has(req.fileId)) {
    if (!(await confirmOverwrite(win, target))) return { status: 'canceled' };
    st.canSave.add(req.fileId);
  }
  if (!target) {
    target = await askSavePath(win, {
      title: 'Save PDF',
      folder: known ? path.dirname(known) : defaultFolder(st),
      name: safeName(req.suggestedName || (known ? path.basename(known) : ''), 'document.pdf', '.pdf'),
      filters: PDF_FILTERS,
      ext: '.pdf',
      force: true,
    });
    if (!target) return { status: 'canceled' };
  }
  try {
    target = await writeAtomic(target, req.bytes);
  } catch (err) {
    return { status: 'error', message: fsMessage(err, target) };
  }
  const fid = fileIdFor(target);
  st.fileId = fid;
  st.canSave.add(fid);
  recentAdd(target);
  return { status: 'saved', fileId: fid, name: path.basename(target) };
}

// Asks before an in-place save over a file the window wasn't given. The smoke test swaps in its own answer
// (setConfirmOverwrite), and in smoke mode no dialog is ever shown: the default answer there is Cancel.
let confirmOverwrite = SMOKE ? async () => false : async (win, target) => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Save', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    message: `Save changes over "${path.basename(target)}"?`,
    detail: `It is in ${path.dirname(target)}.`,
  });
  return response === 0;
};

// Where Export saves. The smoke test swaps in its own answer (setSavePath); in smoke mode no dialog is ever shown, so
// the default answer there is Cancel.
let pickSavePath = SMOKE ? async () => null : askSavePath;

async function exportFile(win, st, req) {
  let filters;
  try {
    checkRequest(req, ['bytes', 'suggestedName', 'filters']);
    filters = req.filters == null ? null : checkFilters(req.filters);
  } catch (err) {
    return { status: 'error', message: err.message };
  }
  const name = safeName(req.suggestedName, 'export');
  const nameExt = path.extname(name).slice(1);
  filters ??= nameExt ? [{ name: `${nameExt.toUpperCase()} files`, extensions: [nameExt] }] : [];
  const firstExt = filters[0]?.extensions.find(e => e !== '*');
  let target = await pickSavePath(win, {
    title: 'Export',
    folder: defaultFolder(st),
    name,
    filters: [...filters, { name: 'All files', extensions: ['*'] }],
    ext: firstExt ? `.${firstExt.toLowerCase()}` : '',
    force: false,
  });
  if (!target) return { status: 'canceled' };
  try {
    target = await writeAtomic(target, req.bytes);
  } catch (err) {
    return { status: 'error', message: fsMessage(err, target) };
  }
  return { status: 'saved', fileId: fileIdFor(target), name: path.basename(target) };
}

// ---------- updates (updater.js; docs/ARCHITECTURE.md, "Updates") ----------

let startupChecked = false;
let installingUpdate = false;
// A page taken over by a hostile PDF could ask again and again: a check's answer is reused for a minute, and after an
// install that failed at the installer (a refused password, say) the next try waits a few seconds.
let lastCheck = null;
let installFailedAt = 0;
// How this copy was installed, and what happens once an update is in. The smoke test swaps in its own of each.
let detectUpdateInstall = () => updater.detectInstall();
let finishUpdate = relaunch => {
  if (relaunch) app.relaunch(relaunch);
  for (const s of wins.values()) s.forceClose = true;   // each document's question was already answered
  app.quit();
};

function sendUpdateProgress(win, p) {
  if (win.isDestroyed()) return;
  const n = v => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  win.webContents.send('inkwell:update-progress', { phase: String(p?.phase ?? ''), received: n(p?.received), total: n(p?.total) });
}

// Asks one other window to close before an update installs. A window without unsaved changes just closes; one with
// them asks the person, through its page's usual Save / Don't save / Cancel question. Resolves false on Cancel.
function closeForUpdate(s, requester) {
  return new Promise(resolve => {
    const { win } = s;
    if (win.isDestroyed()) { resolve(true); return; }
    const done = closed => { win.removeListener('closed', onClosed); s.keepOpen = null; resolve(closed); };
    const onClosed = () => done(true);
    win.on('closed', onClosed);
    if (!s.dirty || win.webContents.isCrashed()) { s.forceClose = true; win.close(); return; }
    s.keepOpen = () => done(false);
    sendUpdateProgress(requester.win, { phase: 'waiting' });
    bringToFront(win);
    win.webContents.send('inkwell:close-for-update');
  });
}

async function closeOtherWindows(requester) {
  for (const s of [...wins.values()]) {
    if (s === requester || s.win.isDestroyed()) continue;
    if (!(await closeForUpdate(s, requester))) { bringToFront(requester.win); return false; }
  }
  return true;
}

// The page asked about its own unsaved changes before it called installUpdate (src/app.js, "updates"), so its window
// closes without asking again once the update is in.
async function installUpdate(st) {
  if (installingUpdate) return { ok: false, reason: 'An update is already being installed.' };
  if (Date.now() - installFailedAt < 5000) return { ok: false, reason: 'Wait a few seconds, then try again.' };
  const how = detectUpdateInstall();
  if (!how.kind) return { ok: false, reason: how.reason };
  installingUpdate = true;
  try {
    const r = await updater.install({ kind: how.kind, target: how.target, prepare: () => closeOtherWindows(st), onProgress: p => sendUpdateProgress(st.win, p) });
    if (!r.ok) {
      if (!r.canceled) installFailedAt = Date.now();
      return { ok: false, canceled: !!r.canceled, reason: r.reason };
    }
    // A moment for the page to show that the update is in, then Morax quits (the Windows installer takes over) or
    // starts again as the new version. Its card covers the page while it installs, so the document can't change after
    // the page asked about it.
    setTimeout(() => finishUpdate(r.relaunch), r.how === 'windows' ? 800 : 1500);
    return { ok: true, how: r.how };
  } finally {
    installingUpdate = false;
  }
}

// ---------- translation models (translation.js; docs/ARCHITECTURE.md, "Translation") ----------

function sendTranslationProgress(win, p) {
  if (win.isDestroyed()) return;
  const n = v => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  win.webContents.send('inkwell:translation-progress', { received: n(p?.received), total: n(p?.total) });
}

// ---------- IPC ----------

// Every message must come from the main frame of one of our windows, showing a page from app://inkwell/.
function trustedState(event) {
  let url;
  try {
    const frame = event.senderFrame;
    if (!frame || frame.parent) return null;
    url = frame.url;
  } catch {
    return null;
  }
  if (!appProtocol.isAppUrl(url)) return null;
  return stateOf(BrowserWindow.fromWebContents(event.sender));
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    const st = trustedState(event);
    if (!st) throw new Error('Blocked: this request did not come from the Morax page.');
    return fn(st.win, st, ...args);
  });
}

function on(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    const st = trustedState(event);
    if (!st) return;
    try { fn(st.win, st, ...args); } catch (err) { console.error(channel, err); }
  });
}

function onSync(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    const st = trustedState(event);
    let result = null;
    if (st) {
      try { result = fn(st.win, st, ...args); } catch (err) { console.error(channel, err); }
    }
    event.returnValue = result;
  });
}

function registerIpc() {
  handle('inkwell:migrated', () => { const was = migratedFrom; migratedFrom = null; return was ? 'Your settings from Inkwell PDF were moved to Morax' : null; });
  handle('inkwell:ready', async (_win, st) => {
    if (st.readyCalled) return [];
    st.readyCalled = true;
    return readMany(st.pending.splice(0));
  });

  handle('inkwell:open-dialog', async (win, st) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Open PDF',
      defaultPath: defaultFolder(st),
      filters: PDF_FILTERS,
      properties: ['openFile', 'multiSelections'],
    });
    if (r.canceled) return [];
    const paths = r.filePaths.filter(isPdfFile);
    if (paths.length) lastDir = path.dirname(paths[0]);
    for (const p of paths) recentAdd(p);
    const ids = paths.map(fileIdFor);
    for (const id of ids) st.canSave.add(id);
    return readMany(ids);
  });

  on('inkwell:open-in-new-window', (win, _st, fileId) => {
    const p = pathOf(fileId);
    if (!p || !isPdfFile(p)) return;
    recentAdd(p);
    createWindow({ files: [fileId], parent: win });
  });

  on('inkwell:set-has-document', (_win, st, has) => { st.hasDocument = has === true; });

  // preload resolved the dropped File to a path with webUtils.getPathForFile; only real PDFs get an id.
  onSync('inkwell:file-id-for-drop', (_win, st, p) => {
    if (typeof p !== 'string' || !isPdfFile(p)) return null;
    recentAdd(p);
    const id = fileIdFor(p);
    st.canSave.add(id);
    return id;
  });

  handle('inkwell:save', (win, st, req) => saveDocument(win, st, req));
  handle('inkwell:export-file', (win, st, req) => exportFile(win, st, req));

  handle('inkwell:recent-list', () => recentItems());
  handle('inkwell:recent-open', async (_win, _st, fileId) => {
    const p = pathOf(fileId);
    if (!p) throw new Error('Morax does not know this file.');
    if (!isPdfFile(p)) {
      recentRemove(p);
      throw new Error(`"${path.basename(p)}" is no longer available. It may have been moved or deleted.`);
    }
    const file = await readOpened(fileId);
    recentAdd(p);
    return file;
  });
  handle('inkwell:recent-clear', () => {
    recentStore([]);
    try { app.clearRecentDocuments(); } catch {}
  });

  on('inkwell:set-dirty', (win, st, dirty) => {
    st.dirty = dirty === true;
    if (process.platform === 'darwin') win.setDocumentEdited(st.dirty);
  });
  on('inkwell:close', win => closeForReal(win));
  handle('inkwell:print', win => new Promise(resolve => {
    win.webContents.print({ silent: false, printBackground: true }, success => resolve(!!success));
  }));
  // Morax's own printer choice. The system print dialog does not open on some Linux desktops (Wayland), so the
  // page lists the printers itself and sends the job straight to the one picked.
  // The page's own menu bar: the native menu's items as plain data, and running the one picked (by its position) as
  // the native menu would, so both stay one menu (menu.js).
  handle('inkwell:menu-model', () => menuModel(appMenu.buildTemplate(menuOptions())));
  // The third-party notices, for the About box: the copy installed next to the program (electron-builder.yml,
  // extraFiles), or the repository's in a development copy.
  handle('inkwell:notices', async () => {
    const file = path.join(app.isPackaged ? path.dirname(app.getPath('exe')) : path.join(__dirname, '..'), 'THIRD_PARTY_NOTICES.md');
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st?.isFile() || st.size > 4 * 1048576) throw new Error('The list of open-source licences is missing from this installation.');
    return fs.promises.readFile(file, 'utf8');
  });
  handle('inkwell:menu-pick', (win, _st, at) => {
    if (typeof at !== 'string' || !/^\d{1,2}(\.\d{1,2}){1,3}$/.test(at)) throw new Error('Bad menu item.');
    let items = Menu.buildFromTemplate(appMenu.buildTemplate(menuOptions())).items, item = null;
    for (const i of at.split('.').map(Number)) { item = items?.[i]; items = item?.submenu?.items; }
    if (!item || !item.enabled || item.type === 'separator' || item.type === 'submenu') throw new Error('That menu item is not available.');
    item.click(undefined, win, win.webContents);
    return true;
  });
  handle('inkwell:title-bar', (win, _st, c) => {
    if (!OWN_TITLE_BAR) return false;
    const hex = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
    if (!c || !hex(c.color) || !hex(c.symbolColor)) throw new Error('Bad title bar colours.');
    win.setTitleBarOverlay({ color: c.color, symbolColor: c.symbolColor, height: TITLE_BAR_HEIGHT });
    return true;
  });
  handle('inkwell:printers', async win => (await win.webContents.getPrintersAsync()).map(p => ({
    name: String(p.name), displayName: String(p.displayName || p.name), description: String(p.description || ''),
    isDefault: !!(p.isDefault ?? (p.options && p.options['printer-is-default'] === 'true')),
  })));
  handle('inkwell:print-to', async (win, st, req) => {
    if (!req || typeof req !== 'object' || typeof req.deviceName !== 'string' || req.deviceName.length > 512) throw new Error('Bad print request.');
    const printers = await win.webContents.getPrintersAsync();
    if (!printers.some(p => p.name === req.deviceName)) return { ok: false, reason: 'That printer is no longer available.' };
    const copies = Number.isInteger(req.copies) && req.copies >= 1 && req.copies <= 99 ? req.copies : 1;
    return new Promise(resolve => win.webContents.print(
      { silent: true, printBackground: true, deviceName: req.deviceName, copies, margins: { marginType: 'none' } },
      (ok, reason) => resolve(ok ? { ok: true } : { ok: false, reason: String(reason || 'The printer did not accept the job.') })));
  });

  // Updates: the page asks and shows the steps; this process talks to GitHub, checks the file and installs it.
  handle('inkwell:update-check', async (_win, _st, opts) => {
    const { startup } = updater.checkOptions(opts);
    // The quiet check when Morax opens runs once a session, for the first window, and never in the smoke test.
    if (startup && (startupChecked || SMOKE)) return { available: false, current: app.getVersion(), skipped: true };
    if (startup) startupChecked = true;
    if (lastCheck && Date.now() - lastCheck.at < 60000) return lastCheck.info;
    const how = detectUpdateInstall();
    const info = { ...(await updater.check()), canInstall: !!how.kind, install: how.kind, ...(how.kind ? {} : { manual: how.reason }) };
    lastCheck = info.error ? null : { at: Date.now(), info };   // a failed check can be tried again at once
    return info;
  });
  handle('inkwell:update-download', async (win, _st, ...extra) => {
    if (extra.some(a => a !== undefined)) throw new Error('Bad update request.');
    const how = detectUpdateInstall();
    if (!how.kind) return { ok: false, reason: how.reason };
    return updater.download({ kind: how.kind, pkg: how.package ?? null, onProgress: p => sendUpdateProgress(win, p) });
  });
  on('inkwell:update-cancel', () => updater.cancel());
  handle('inkwell:update-install', async (_win, st, ...extra) => {
    if (extra.some(a => a !== undefined)) throw new Error('Bad update request.');
    return installUpdate(st);
  });
  // A window asked to close for an update stays open: the person chose Cancel in its unsaved-changes question.
  on('inkwell:update-keep-open', (_win, st) => { if (!st.forceClose) st.keepOpen?.(); });

  // Translation models: the page names language pairs from the pinned list, never a file or an address, and only
  // downloads after the person agreed in its dialog. translation.js checks every file against the list.
  const noExtra = extra => { if (extra.some(a => a !== undefined)) throw new Error('Bad translation request.'); };
  handle('inkwell:translation-list', (_win, _st, ...extra) => { noExtra(extra); return translation.list(); });
  // (with a language's spelling dictionary when `dict` names one; no models at all when only the dictionary is missing)
  handle('inkwell:translation-download', (win, _st, pairs, dict, ...extra) => {
    noExtra(extra);
    const lang = translation.checkDictLang(dict ?? null);
    const list = lang && Array.isArray(pairs) && pairs.length === 0 ? [] : translation.checkPairs(pairs);
    return translation.download(list, p => sendTranslationProgress(win, p), win.id, lang);
  });
  handle('inkwell:translation-dictionary', (_win, _st, lang, ...extra) => { noExtra(extra); return translation.dictionary(translation.checkDictLang(lang)); });
  on('inkwell:translation-cancel', win => translation.cancel(win.id));
  handle('inkwell:translation-model', (_win, _st, pair, ...extra) => { noExtra(extra); return translation.model(translation.checkPair(pair)); });
  handle('inkwell:translation-remove', (_win, _st, lang, ...extra) => { noExtra(extra); return translation.remove(translation.checkLang(lang)); });
  // An installed font, by the PostScript name a PDF gives it (fonts.js): a translated copy draws its text in it.
  // (with { truetype: true }, a font with CFF outlines comes back with TrueType ones: Edit text embeds it itself)
  handle('inkwell:translation-font', (_win, _st, name, opts, ...extra) => { noExtra(extra); return fonts.find(name, { truetype: opts?.truetype === true }); });
  // A translated copy's pages: the page sends where each block of translated text goes, as data; typeset.js checks it,
  // writes it as HTML and prints it in a hidden window with no scripts and no network.
  handle('inkwell:translation-typeset', (win, _st, req, ...extra) => {
    noExtra(extra);
    const spec = typeset.check(req);
    if (SMOKE) lastTypeset = spec;
    return typeset.render(spec, win.id);
  });
}
let lastTypeset = null;   // the smoke test compares the printed pages with what was asked for

// ---------- menu ----------

let menuTimer = null;

function scheduleMenu() {
  if (menuTimer || !app.isReady()) return;
  menuTimer = setTimeout(() => { menuTimer = null; refreshMenu(); }, 50);
}

function sendCommand(win, command) {
  const st = stateOf(win) ?? stateOf(BrowserWindow.getFocusedWindow());
  if (st) st.win.webContents.send('inkwell:menu', command);
}

function menuOptions() {
  return {
    isPackaged: app.isPackaged,
    platform: process.platform,
    recent: recentItems(),
    windows: [...wins.values()].filter(s => !s.win.isDestroyed()).map(s => ({ id: s.win.id, title: s.win.getTitle() })),
    send: sendCommand,
    focusWindow: id => { const w = BrowserWindow.fromId(id); if (w) bringToFront(w); },
  };
}

// The menu template as data for the page's menu bar: labels without their "&" mnemonics, the shortcuts as the page
// shows them, and each item's position ("1.4", "0.2.3") for inkwell:menu-pick. A submenu keeps its items.
const ROLE_LABELS = { undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', pasteAndMatchStyle: 'Paste and Match Style', delete: 'Delete',
  selectAll: 'Select All', minimize: 'Minimize', close: 'Close Window', quit: 'Quit', togglefullscreen: 'Full Screen', zoom: 'Zoom', reload: 'Reload',
  forceReload: 'Force Reload', toggleDevTools: 'Toggle Developer Tools', resetZoom: 'Actual Size', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', front: 'Bring All to Front' };
const ROLE_KEYS = { undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z', cut: 'Ctrl+X', copy: 'Ctrl+C', paste: 'Ctrl+V', selectAll: 'Ctrl+A' };
function menuModel(template) {
  const label = it => String(it.label ?? ROLE_LABELS[it.role] ?? it.role ?? '').replace(/&&/g, '\u0000').replace(/&/g, '').replace(/\u0000/g, '&');
  const keys = a => a ? String(a).replace(/CommandOrControl|CmdOrCtrl/g, 'Ctrl').replace(/\bPlus\b/g, '+') : undefined;
  const walk = (items, at) => items.filter(it => it.visible !== false).map(it => {
    const i = items.indexOf(it), here = [...at, i];
    if (it.type === 'separator') return { sep: true };
    if (Array.isArray(it.submenu)) return { label: label(it), items: walk(it.submenu, here) };
    return { id: here.join('.'), label: label(it), keys: keys(it.accelerator) ?? ROLE_KEYS[it.role], disabled: it.enabled === false,
      check: it.type === 'checkbox', radio: it.type === 'radio', on: !!it.checked };
  });
  return walk(template, []);
}

function refreshMenu() {
  Menu.setApplicationMenu(appMenu.buildMenu(menuOptions()));
}

// ---------- session hardening ----------

function secureSession(ses) {
  const fromApp = (wc, details) => appProtocol.isAppUrl(details?.requestingUrl ?? wc?.getURL?.());
  ses.setPermissionRequestHandler((wc, permission, callback, details) => callback(PERMISSIONS.has(permission) && fromApp(wc, details)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => PERMISSIONS.has(permission)
    && (origin === appProtocol.ORIGIN || appProtocol.isAppUrl(origin)));
  ses.setDevicePermissionHandler(() => false);
  // Belt and braces next to the CSP: nothing in the session may reach the network or file://.
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    callback({ cancel: !(appProtocol.isAppUrl(details.url) || /^(data|blob|devtools):/.test(details.url)) });
  });
}

// ---------- app lifecycle ----------

const initialPaths = SMOKE ? [] : pdfPathsFromArgv(process.argv, process.cwd());
const earlyOpenFiles = [];
let booted = false;

// The migration check (CHECK, above): the page's stored author after the start, what happened to the folders, and the
// offer, answered as asked. It quits normally, so Chromium writes its storage to disk.
async function runMigrationCheck(win) {
  const wc = win.webContents;
  if (wc.isLoading()) await new Promise(r => wc.once('did-finish-load', r));
  const KEY = 'inkwell.author';
  if (CHECK.startsWith('write:')) await wc.executeJavaScript(`localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(JSON.stringify(CHECK.slice(6)))}); true`);
  const stored = await wc.executeJavaScript(`localStorage.getItem(${JSON.stringify(KEY)})`);
  const offer = CHECK.startsWith('answer:') ? await offerInkwell(win, CHECK.slice(7)) : inkwellOffer;
  const to = app.getPath('userData');
  const report = { migrated: checkMigrated, author: stored === null ? null : JSON.parse(stored), offer, atStart: checkAtStart,
    marker: fs.existsSync(path.join(to, migrate.MARKER)), entries: fs.readdirSync(to).sort(), oldLeft: fs.existsSync(migrate.oldUserData(app.getPath('appData'))) };
  process.stdout.write('MIGRATION-CHECK ' + JSON.stringify(report) + '\n');
  for (const s of wins.values()) if (!s.win.isDestroyed()) s.win.destroy();
  app.quit();
}

// The paths travel to the first instance as additionalData: its argv can't be trusted to keep their order.
const primary = SMOKE || app.requestSingleInstanceLock({ files: initialPaths });

if (!primary) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd, data) => {
    const sent = Array.isArray(data?.files) ? data.files.filter(f => typeof f === 'string') : null;
    const paths = (sent ?? pdfPathsFromArgv(argv, cwd)).filter(isLocalPdfFile);
    if (booted) routeExternal(paths); else earlyOpenFiles.push(...paths);
  });

  app.on('open-file', (e, p) => {   // macOS: Finder's "Open With", or a file dropped on the Dock icon
    e.preventDefault();
    if (booted) routeExternal([p]); else earlyOpenFiles.push(p);
  });

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', e => e.preventDefault());
    contents.on('will-navigate', e => e.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));   // our windows replace this with the asking handler
  });

  app.on('before-quit', () => {
    quitting = true;
    setTimeout(() => { quitting = false; }, 1000);
  });

  app.on('window-all-closed', () => {
    if (SMOKE) return;   // the smoke test decides when to exit
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (booted && wins.size === 0) createWindow();
  });

  app.whenReady().then(async () => {
    // (Linux: Morax as the default PDF app where Inkwell was, and an old "just for me" install's leftovers gone)
    if (!SMOKE && !CHECK && app.isPackaged && process.platform === 'linux') migrate.linuxDesktop().then(d => { if (d.length) console.log('migrate:', d.join(', ')); }).catch(() => {});
    if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
    appProtocol.registerHandler();
    secureSession(session.defaultSession);
    registerIpc();

    const smoke = SMOKE ? require('./smoke') : null;
    const fixtures = smoke ? smoke.prepare(smokeDir) : null;

    const paths = [...initialPaths, ...earlyOpenFiles.splice(0)].filter(isLocalPdfFile);
    for (const p of paths) recentAdd(p);
    const win = createWindow({ files: [...new Set(paths)].map(fileIdFor) });
    refreshMenu();
    booted = true;
    if (!SMOKE && !CHECK) setTimeout(() => { updater.sweep().catch(() => {}); }, 15000);   // leftovers of earlier updates
    if (!SMOKE && !CHECK && inkwellOffer) win.once('ready-to-show', () => { offerInkwell(win).catch(err => console.error('migrate offer:', err)); });
    if (CHECK) runMigrationCheck(win).catch(err => { console.error('migration check:', err); app.exit(1); });

    if (smoke) {
      const internals = { wins, fileIdFor, pathOf, menuOptions, createWindow, setConfirmOverwrite: fn => { confirmOverwrite = fn; },
        setUpdateInstall: fn => { detectUpdateInstall = fn; }, setFinishUpdate: fn => { finishUpdate = fn; }, setSavePath: fn => { pickSavePath = fn; },
        lastTypeset: () => lastTypeset };
      const code = await smoke.run({ win, fixtures, internals }).catch(err => { console.error(err); return 1; });
      for (const s of wins.values()) if (!s.win.isDestroyed()) s.win.destroy();
      // Quit normally, empty the profile and set the exit code. Whatever Chromium writes after this is removed
      // by the next run (see smokeDir above).
      app.once('quit', () => {
        for (const name of fs.readdirSync(smokeDir)) {
          if (name !== '.morax-smoke') fs.rmSync(path.join(smokeDir, name), { recursive: true, force: true });
        }
        app.exit(code);
      });
      app.quit();
    }
  });
}
