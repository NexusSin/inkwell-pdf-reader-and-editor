// Stand-ins for the hosts Inkwell can run in, injected before the page's own scripts.

// The Claude desktop app's installed-app window: install state, icon, window options and a print() that stays
// "open" until the test resolves it. window.__printMode = 'busy' makes the next print refuse with EBUSY.
export const claudeDesktopApp = `
window.__log = [];
window.claude = { use: async (n) => {
  if (n !== 'desktop') return null;
  return Object.freeze({
    install: Object.freeze({ state: async () => 'installed', request: async () => 'installed', open: async () => 'opened' }),
    window: Object.freeze({
      setOptions: async (o) => { window.__log.push(['setOptions', o]); return { applied: 'now', reloading: false, options: o }; },
      print: () => new Promise((res, rej) => {
        window.__log.push(['print']);
        if (window.__printMode === 'busy') { window.__printMode = ''; const e = new Error('busy'); e.code = 'EBUSY'; rej(e); return; }
        window.__printReady = true; window.__resolvePrint = (v) => { window.__printReady = false; res(v); };
      }),
    }),
    app: Object.freeze({ dock: Object.freeze({ setIcon: async (u) => { window.__log.push(['setIcon', u.length]); return { written: true }; } }) }),
  });
} };`;

// The desktop app's bridge (window.inkwellNative, docs/ARCHITECTURE.md), backed by the test fixtures.
// Every call is logged in window.__native.calls; window.__native.fire(event, ...args) plays the main process.
export function desktopBridge({ ready = [], recent = ['basic', 'second'], pick = ['second'] } = {}) {
  return `
(() => {
  const N = window.__native = { calls: [], saves: [], handlers: { open: [], menu: [], close: [] }, dirty: null, hasDoc: null };
  const read = async id => ({ fileId: 'id-' + id, name: id + '.pdf', bytes: new Uint8Array(await (await fetch('/fixtures/' + id + '.pdf')).arrayBuffer()) });
  const idName = fileId => String(fileId).replace(/^id-/, '');
  N.fire = (ev, ...args) => N.handlers[ev].forEach(cb => cb(...args));
  N.saveResult = null;   // set by a test to force { status: 'canceled' } or an error
  const on = ev => cb => { N.handlers[ev].push(cb); return () => { N.handlers[ev] = N.handlers[ev].filter(x => x !== cb); }; };
  window.inkwellNative = Object.freeze({
    platform: 'linux', version: '1.0.0-test',
    ready: async () => { N.calls.push(['ready']); return Promise.all(${JSON.stringify(ready)}.map(read)); },
    onOpenFiles: on('open'),
    openDialog: async () => { N.calls.push(['openDialog']); return Promise.all(${JSON.stringify(pick)}.map(read)); },
    openInNewWindow: fileId => { N.calls.push(['openInNewWindow', fileId]); },
    setHasDocument: has => { N.hasDoc = has; },
    fileIdForDrop: file => { N.calls.push(['fileIdForDrop', file.name]); return 'id-dropped'; },
    save: async req => {
      N.calls.push(['save', { fileId: req.fileId, suggestedName: req.suggestedName, saveAs: req.saveAs, size: req.bytes.length }]);
      N.saves.push(req.bytes);
      if (N.saveResult) return N.saveResult;
      return { status: 'saved', fileId: req.saveAs || !req.fileId ? 'id-saved-as' : req.fileId, name: req.saveAs || !req.fileId ? 'saved-copy.pdf' : idName(req.fileId) + '.pdf' };
    },
    exportFile: async req => { N.calls.push(['exportFile', { suggestedName: req.suggestedName, size: req.bytes.length }]); N.exported = req.bytes; return { status: 'saved', fileId: 'id-export', name: req.suggestedName }; },
    recent: Object.freeze({
      list: async () => ${JSON.stringify(recent)}.map(id => ({ fileId: 'id-' + id, name: id + '.pdf', folder: '/home/test/Documents' })),
      open: async fileId => { N.calls.push(['recent.open', fileId]); if (fileId === 'id-gone') throw new Error('gone'); return read(idName(fileId)); },
      clear: async () => { N.calls.push(['recent.clear']); },
    }),
    setDirty: d => { N.dirty = d; },
    onCloseRequested: on('close'),
    close: () => { N.calls.push(['close']); },
    print: async () => { N.calls.push(['print']); return true; },
    printers: async () => [{ name: 'office-laser', displayName: 'Office Laser', description: '', isDefault: true }, { name: 'pdf-writer', displayName: 'PDF Writer', description: '', isDefault: false }],
    printTo: async req => { N.calls.push(['printTo', req]); return N.printResult || { ok: true }; },
    // the title bar's menus: a small File and View menu, as main.js would send them
    menuModel: async () => [
      { label: 'File', items: [{ id: '0.0', label: 'Open…', keys: 'Ctrl+O' }, { sep: true }, { label: 'Open Recent', items: [{ id: '0.2.0', label: 'basic.pdf' }] }, { sep: true }, { id: '0.4', label: 'Print…', keys: 'Ctrl+P' }] },
      { label: 'Edit', items: [{ id: '1.0', label: 'Undo', keys: 'Ctrl+Z' }, { id: '1.1', label: 'Redo', keys: 'Ctrl+Shift+Z' }] },
      { label: 'View', items: [{ id: '2.0', label: 'Zoom In', keys: 'Ctrl+=' }, { id: '2.1', label: 'Show Sidebar', check: true, on: true }] },
      { label: 'Document', items: [{ id: '3.0', label: 'Document Properties…', keys: 'Ctrl+D' }] },
      { label: 'Window', items: [{ id: '4.0', label: 'Minimize' }] },
      { label: 'Help', items: [{ id: '5.0', label: 'Keyboard Shortcuts' }, { id: '5.1', label: 'About Inkwell PDF' }] },
    ],
    menuPick: async at => { N.calls.push(['menuPick', at]); return true; },
    titleBar: async c => { N.calls.push(['titleBar', c]); return true; },
    onMenu: on('menu'),
  });
})();`;
}
