'use strict';
// The native menu. Items show their shortcuts but don't register them (registerAccelerator: false): the page
// handles every key itself, so a key press never runs twice. A pick is sent to the page as a command string
// (docs/ARCHITECTURE.md, "Menu commands"). The shortcuts shown are the ones the page handles (its SHORTCUTS list).
const { Menu } = require('electron');

// Every command the page understands. The smoke test checks that the menu offers each one.
const COMMANDS = [
  'open', 'save', 'save-as', 'save-flattened', 'print', 'close', 'properties', 'export-text', 'export-images', 'preferences',
  'find', 'undo', 'redo', 'zoom-in', 'zoom-out', 'actual-size', 'fit-page', 'fit-width', 'rotate-view-cw',
  'rotate-view-ccw', 'layout-single', 'layout-continuous', 'layout-two', 'layout-two-continuous', 'cover-page',
  'full-screen', 'read-mode', 'toggle-sidebar', 'comments-panel', 'first-page', 'prev-page', 'next-page', 'last-page',
  'go-to-page', 'prev-view', 'next-view', 'read-aloud', 'shortcuts', 'about', 'check-updates',
];

// The Tools menu's commands (the page's All tools panel has the same ones).
const TOOL_COMMANDS = ['combine', 'split', 'crop', 'header-footer', 'bates', 'watermark', 'link', 'protect', 'redact', 'prepare-form', 'autofill',
  'make-searchable', 'export-word', 'compress', 'compare', 'accessibility', 'reflow', 'translate'];
COMMANDS.push(...TOOL_COMMANDS);

// "&" marks the mnemonic in menu labels on Linux and Windows, so a literal one is doubled.
const escapeLabel = s => String(s).replace(/&/g, '&&');

/**
 * @param {object} o
 * @param {boolean} o.isPackaged       no developer items when true
 * @param {string} o.platform
 * @param {{fileId: string, name: string, folder: string}[]} o.recent
 * @param {{id: number, title: string}[]} o.windows
 * @param {(win: Electron.BrowserWindow | undefined, command: string) => void} o.send
 * @param {(id: number) => void} o.focusWindow
 */
function buildTemplate({ isPackaged, platform, recent, windows, send, focusWindow }) {
  const mac = platform === 'darwin';
  const cmd = (label, command, accelerator) => ({
    label, accelerator, registerAccelerator: false, click: (_item, win) => send(win, command),
  });
  // On macOS the menu is the only path for Cmd+C and friends, so roles keep their shortcuts there.
  const role = (r) => ({ role: r, registerAccelerator: mac });

  // Two recent files with the same name are told apart by their folder.
  const names = recent.map(r => r.name);
  const recentItems = recent.map(r => ({
    label: escapeLabel(names.filter(n => n === r.name).length > 1 ? `${r.name} (${r.folder})` : r.name),
    click: (_item, win) => send(win, `recent:${r.fileId}`),
  }));

  const template = [
    {
      label: '&File',
      submenu: [
        cmd('&Open…', 'open', 'CmdOrCtrl+O'),
        {
          label: 'Open &Recent',
          submenu: recentItems.length
            ? [...recentItems, { type: 'separator' }, cmd('&Clear Recent', 'clear-recent')]
            : [{ label: 'No recent files', enabled: false }],
        },
        { type: 'separator' },
        cmd('&Save', 'save', 'CmdOrCtrl+S'),
        cmd('Save &As…', 'save-as', 'CmdOrCtrl+Shift+S'),
        cmd('Save &Flattened Copy…', 'save-flattened'),
        cmd('&Export Text…', 'export-text'),
        cmd('Export Pages as &Images…', 'export-images'),
        { type: 'separator' },
        cmd('&Print…', 'print', 'CmdOrCtrl+P'),
        { type: 'separator' },
        cmd('Check for &Updates…', 'check-updates'),
        { type: 'separator' },
        cmd('&Close Window', 'close', 'CmdOrCtrl+W'),
        { role: 'quit', label: mac ? undefined : '&Quit' },
      ],
    },
    {
      label: '&Edit',
      submenu: [
        cmd('&Undo', 'undo', 'CmdOrCtrl+Z'),
        cmd('&Redo', 'redo', 'CmdOrCtrl+Shift+Z'),
        { type: 'separator' },
        role('cut'),
        role('copy'),
        role('paste'),
        role('selectAll'),
        { type: 'separator' },
        cmd('&Find…', 'find', 'CmdOrCtrl+F'),
        { type: 'separator' },
        cmd('Prefere&nces…', 'preferences', 'CmdOrCtrl+K'),
      ],
    },
    {
      label: '&View',
      submenu: [
        cmd('Zoom &In', 'zoom-in', 'CmdOrCtrl+Plus'),
        cmd('Zoom &Out', 'zoom-out', 'CmdOrCtrl+-'),
        cmd('&Actual Size', 'actual-size', 'CmdOrCtrl+1'),
        cmd('Fit &Page', 'fit-page', 'CmdOrCtrl+0'),
        cmd('Fit &Width', 'fit-width', 'CmdOrCtrl+2'),
        { type: 'separator' },
        cmd('Rotate View &Clockwise', 'rotate-view-cw', 'CmdOrCtrl+Shift+Plus'),
        cmd('Rotate View Counterclock&wise', 'rotate-view-ccw', 'CmdOrCtrl+Shift+-'),
        { type: 'separator' },
        {
          label: 'Page &Layout',
          submenu: [
            cmd('&Single Page', 'layout-single'),
            cmd('Single Page &Continuous', 'layout-continuous'),
            cmd('&Two Pages', 'layout-two'),
            cmd('Two Pages C&ontinuous', 'layout-two-continuous'),
            { type: 'separator' },
            cmd('Show Co&ver Page Separately', 'cover-page'),
          ],
        },
        { type: 'separator' },
        cmd('&Sidebar', 'toggle-sidebar', 'F4'),
        cmd('Co&mments Panel', 'comments-panel', 'CmdOrCtrl+Shift+C'),
        { type: 'separator' },
        cmd('&Read Mode', 'read-mode', 'CmdOrCtrl+H'),
        cmd('&Full Screen', 'full-screen', 'CmdOrCtrl+L'),
        ...(isPackaged ? [] : [
          { type: 'separator' },
          { label: 'Toggle &Developer Tools', accelerator: 'CmdOrCtrl+Shift+I', click: (_item, win) => win?.webContents.toggleDevTools() },
        ]),
      ],
    },
    {
      label: '&Document',
      submenu: [
        cmd('&First Page', 'first-page', 'Home'),
        cmd('&Previous Page', 'prev-page', 'PageUp'),
        cmd('&Next Page', 'next-page', 'PageDown'),
        cmd('&Last Page', 'last-page', 'End'),
        cmd('&Go to Page…', 'go-to-page', 'CmdOrCtrl+Shift+N'),
        { type: 'separator' },
        cmd('&Back', 'prev-view', 'Alt+Left'),
        cmd('F&orward', 'next-view', 'Alt+Right'),
        { type: 'separator' },
        cmd('Read &Aloud', 'read-aloud', 'CmdOrCtrl+Shift+V'),
        { type: 'separator' },
        cmd('P&roperties…', 'properties', 'CmdOrCtrl+D'),
      ],
    },
    {
      label: '&Tools',
      submenu: [
        cmd('&Combine Files…', 'combine'),
        cmd('&Split or Extract Pages…', 'split'),
        cmd('C&rop Pages', 'crop'),
        { type: 'separator' },
        cmd('&Header, Footer and Page Numbers…', 'header-footer'),
        cmd('&Bates Numbering…', 'bates'),
        cmd('&Watermark…', 'watermark'),
        cmd('Add a &Link', 'link'),
        { type: 'separator' },
        cmd('&Protect with a Password…', 'protect'),
        cmd('Re&dact', 'redact'),
        { type: 'separator' },
        cmd('Prepare a &Form', 'prepare-form'),
        cmd('Your &Details (Autofill)…', 'autofill'),
        { type: 'separator' },
        cmd('Make &Searchable', 'make-searchable'),
        cmd('&Export to Word…', 'export-word'),
        cmd('Reduce File Si&ze…', 'compress'),
        { type: 'separator' },
        cmd('Co&mpare Files…', 'compare'),
        cmd('&Accessibility Check…', 'accessibility'),
        cmd('Re&flow View', 'reflow'),
        cmd('&Translate', 'translate'),
      ],
    },
    {
      label: '&Window',
      submenu: [
        { role: 'minimize' },
        ...(windows.length ? [{ type: 'separator' }] : []),
        ...windows.map(w => ({ label: escapeLabel(w.title || 'Inkwell PDF'), click: () => focusWindow(w.id) })),
      ],
    },
    {
      label: '&Help',
      submenu: [
        cmd('&Keyboard Shortcuts', 'shortcuts', '?'),
        { type: 'separator' },
        cmd('&About Inkwell PDF', 'about'),
      ],
    },
  ];
  return template;
}

// The command strings a template sends, found by clicking every item with a recording send().
function commandsIn(opts) {
  const found = new Set();
  const template = buildTemplate({ ...opts, send: (_win, command) => found.add(command), focusWindow: () => {} });
  const walk = items => {
    for (const it of items) {
      if (Array.isArray(it.submenu)) walk(it.submenu);
      if (typeof it.click === 'function' && !it.label?.includes('Developer')) it.click(it, undefined);
    }
  };
  walk(template);
  return found;
}

function buildMenu(opts) {
  return Menu.buildFromTemplate(buildTemplate(opts));
}

module.exports = { COMMANDS, TOOL_COMMANDS, buildTemplate, buildMenu, commandsIn, escapeLabel };
