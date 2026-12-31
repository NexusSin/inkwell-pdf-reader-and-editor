'use strict';
// The desktop bridge, window.inkwellNative (docs/ARCHITECTURE.md). The page parses untrusted PDFs, so it gets
// this object and nothing else: no Node, no ipcRenderer, no file paths. Files are named by opaque fileIds that
// the main process hands out. This file runs sandboxed, so it can't require anything but 'electron'.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const arg = process.argv.find(a => a.startsWith('--inkwell-version='));
const version = arg ? arg.slice('--inkwell-version='.length) : '';

// ipcRenderer.invoke wraps a main-process error as "Error invoking remote method '…': Error: <message>".
// The page only needs the message.
function call(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args).catch(err => {
    const m = /Error invoking remote method '[^']*': (?:\w*Error: )?([\s\S]*)$/.exec(String(err?.message ?? err));
    throw new Error(m ? m[1] : String(err?.message ?? err));
  });
}

// Only the two codes travel: anything else the page put on the object stays behind.
const pairOf = p => ({ from: String(p?.from ?? ''), to: String(p?.to ?? '') });

function listen(channel, cb) {
  if (typeof cb !== 'function') throw new TypeError('Expected a function');
  const handler = (_event, payload) => { cb(payload); };
  ipcRenderer.on(channel, handler);
  let on = true;
  return () => { if (on) { on = false; ipcRenderer.removeListener(channel, handler); } };
}

const api = {
  platform: process.platform,
  version,

  ready: () => call('inkwell:ready'),
  onOpenFiles: cb => listen('inkwell:open-files', cb),
  openDialog: () => call('inkwell:open-dialog'),
  openInNewWindow: fileId => { ipcRenderer.send('inkwell:open-in-new-window', fileId); },
  setHasDocument: has => { ipcRenderer.send('inkwell:set-has-document', !!has); },
  fileIdForDrop: file => {
    let p = '';
    try { p = webUtils.getPathForFile(file); } catch { return null; }
    if (!p) return null;   // not a file from disk (made in the page, or pasted)
    const id = ipcRenderer.sendSync('inkwell:file-id-for-drop', p);
    return typeof id === 'string' ? id : null;
  },
  save: req => call('inkwell:save', req),
  exportFile: req => call('inkwell:export-file', req),
  recent: {
    list: () => call('inkwell:recent-list'),
    open: fileId => call('inkwell:recent-open', fileId),
    clear: () => call('inkwell:recent-clear'),
  },

  setDirty: dirty => { ipcRenderer.send('inkwell:set-dirty', !!dirty); },
  onCloseRequested: cb => listen('inkwell:close-requested', () => cb()),
  close: () => { ipcRenderer.send('inkwell:close'); },
  print: () => call('inkwell:print'),
  printers: () => call('inkwell:printers'),
  notices: () => call('inkwell:notices'),   // THIRD_PARTY_NOTICES.md, as installed
  migrated: () => call('inkwell:migrated'),   // the message to show once after Inkwell PDF's settings moved, or null
  // the page's menu bar: the native menu's items, running one, and the title bar's colours (Linux, Windows)
  menuModel: () => call('inkwell:menu-model'),
  menuPick: at => call('inkwell:menu-pick', String(at)),
  titleBar: c => call('inkwell:title-bar', { color: String(c?.color ?? ''), symbolColor: String(c?.symbolColor ?? '') }),
  printTo: req => call('inkwell:print-to', { deviceName: String(req?.deviceName ?? ''), copies: Number(req?.copies) || 1 }),

  onMenu: cb => listen('inkwell:menu', command => cb(command)),

  // updates from GitHub Releases (main.js and updater.js do the network and the installing)
  checkUpdate: opts => call('inkwell:update-check', opts?.startup === true ? { startup: true } : {}),
  downloadUpdate: () => call('inkwell:update-download'),
  cancelUpdate: () => { ipcRenderer.send('inkwell:update-cancel'); },
  installUpdate: () => call('inkwell:update-install'),
  onUpdateProgress: cb => listen('inkwell:update-progress', p => cb(p)),
  onCloseForUpdate: cb => listen('inkwell:close-for-update', () => cb()),
  keepOpenForUpdate: () => { ipcRenderer.send('inkwell:update-keep-open'); },

  // translation models, downloaded by the main process (translation.js); a pair is { from, to }, as language codes
  translation: {
    list: () => call('inkwell:translation-list'),
    download: (pairs, dict) => call('inkwell:translation-download', Array.isArray(pairs) ? pairs.slice(0, 3).map(pairOf) : null, typeof dict === 'string' ? dict : null),
    dictionary: lang => call('inkwell:translation-dictionary', String(lang ?? '')),
    cancel: () => { ipcRenderer.send('inkwell:translation-cancel'); },
    onProgress: cb => listen('inkwell:translation-progress', p => cb(p)),
    model: pair => call('inkwell:translation-model', pairOf(pair)),
    remove: lang => call('inkwell:translation-remove', String(lang ?? '')),
    // an installed font by PostScript name ({ name, bytes } or null), and a translated copy's pages, as data (where each
    // line goes, its size, font and words), which main prints to PDF
    font: (name, opts) => call('inkwell:translation-font', String(name ?? ''), { truetype: opts?.truetype === true }),
    typeset: req => call('inkwell:translation-typeset', req && typeof req === 'object' ? { lang: req.lang, pages: req.pages, fonts: req.fonts } : null),
  },
};

// Only the app's own page gets the bridge (navigation away from it is blocked anyway).
if (location.protocol === 'app:' && location.host === 'inkwell') {
  contextBridge.exposeInMainWorld('inkwellNative', api);
}
