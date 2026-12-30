# Architecture

Inkwell is one web app (`src/`) that runs in three hosts:

| Host | How it is detected | Files | Print |
|---|---|---|---|
| Desktop app (Electron, Linux and Windows) | `window.inkwellNative` exists | native open/save dialogs, real Save (overwrite) and Save As, recent files, PDFs opened from the file manager | `inkwellNative.print()` |
| claude.ai artifact | `window.claude.use` exists | file picker; saving through the `downloads` capability | the Claude desktop app's `desktop.window.print()` |
| Plain browser tab | neither | file picker; saving as a browser download | `window.print()` |

```
src/            the app: index.html, styles.css, app.js (one ES module), voice-worker.js (the read-aloud voice),
                vendor/ (generated, not committed)
electron/       main.js (main process) and preload.js (the bridge below)
build/          icons and installer resources used by electron-builder
installer/      install wizards: linux/install.sh, windows/install.ps1
scripts/        vendor.mjs (copies pdf.js, pdf-lib, fonts, the voice and text recognition into src/vendor; the voice
                model comes from kokoro-model.mjs), build-web.mjs (single-file web edition)
test/e2e/       headless-Chrome tests for the app
```

## The desktop bridge: `window.inkwellNative`

`electron/preload.js` exposes this object with `contextBridge`. The page parses untrusted PDFs, so it never sees Node,
the IPC channel, or any file path: files are named by an opaque **fileId** that the main process hands out when it
opens or saves a file, and the main process keeps the id-to-path map. Each window shows one document; opening another
PDF while one is shown opens a new window. The page decides where a file goes (it knows whether it shows a document)
and calls `openInNewWindow`; fileIds are valid in every window of the running app.

```ts
interface OpenedFile { fileId: string; name: string; bytes: Uint8Array }
interface RecentItem { fileId: string; name: string; folder: string }    // folder: for display only
type SaveResult = { status: 'saved'; fileId: string; name: string } | { status: 'canceled' } | { status: 'error'; message: string };

interface InkwellNative {
  platform: 'linux' | 'win32' | 'darwin';
  version: string;                                    // app version from package.json

  // Files
  ready(): Promise<OpenedFile[]>;                     // files this window was opened with (command line, "Open with",
                                                      // second instance); call once, after the page has loaded
  onOpenFiles(cb: (files: OpenedFile[]) => void): () => void;   // later arrivals for this window
  openDialog(): Promise<OpenedFile[]>;                // native picker, PDFs only, several at once; [] when cancelled
  openInNewWindow(fileId: string): void;              // a new window that receives this file from its ready()
  setHasDocument(has: boolean): void;                 // lets main route "Open with" files to a window showing nothing
  fileIdForDrop(file: File): string | null;           // a PDF dropped on the page, so it can be saved in place
                                                      // (preload uses webUtils.getPathForFile; synchronous)
  save(req: {
    bytes: Uint8Array;
    fileId?: string;                                  // the file being saved, if it came from disk
    suggestedName: string;                            // for Save As and for files not from disk
    saveAs: boolean;                                  // true: always show the dialog
  }): Promise<SaveResult>;                            // main writes a temp file and renames it over the target
  exportFile(req: { bytes: Uint8Array; suggestedName: string; filters?: { name: string; extensions: string[] }[] }): Promise<SaveResult>;
                                                      // always asks where: attachments, exported text, flattened copies
  recent: {
    list(): Promise<RecentItem[]>;                    // newest first, at most 20, only files that still exist
    open(fileId: string): Promise<OpenedFile>;        // rejects if the file is gone
    clear(): Promise<void>;
  };

  // Window
  setDirty(dirty: boolean): void;                     // the window title comes from document.title
  onCloseRequested(cb: () => void): () => void;       // fired instead of closing while dirty
  close(): void;                                      // close for real, after the page asked the person
  print(): Promise<boolean>;                          // system print dialog for this page; true if printed
  printers(): Promise<{ name: string; displayName: string; description: string; isDefault: boolean }[]>;
  printTo(req: { deviceName: string; copies: number }): Promise<{ ok: boolean; reason?: string }>;   // no dialog: the
                                                      // page's own printer choice (the system dialog fails on Wayland)
  // Linux and Windows: the page draws the window's title bar (main.js hides the system's, titleBarOverlay keeps its
  // buttons). Its menus are the native menu as data; a pick runs that item through the native menu, by position.
  menuModel(): Promise<{ label: string; items: MenuEntry[] }[]>;   // MenuEntry: { id, label, keys?, disabled?, check?, radio?, on? }
                                                                 // | { sep: true } | { label, items: MenuEntry[] } (a submenu)
  menuPick(id: string): Promise<true>;                             // id like "0.3" or "0.2.1"; refused if not an enabled item
  titleBar(c: { color: string; symbolColor: string }): Promise<boolean>;   // #RRGGBB: the window buttons' colours

  // Menu
  onMenu(cb: (command: string) => void): () => void;  // native menu picks, as command strings (below)
}
```

Links in documents open through `window.open(url)`; the main process's `setWindowOpenHandler` denies the new window
and, for `https:` URLs only, asks the person before passing the link to the system browser.

### Menu commands

The native menu shows keyboard shortcuts but does not register them (`registerAccelerator: false`); the page
handles every shortcut itself, so a key press never runs twice. Copy, cut, paste and select-all use Electron's roles.
Packaged builds have no Reload or Developer Tools items.

`open`, `save`, `save-as`, `save-flattened`, `print`, `close`, `properties`, `export-text`, `export-images`, `preferences`,
`find`, `undo`, `redo`, `zoom-in`, `zoom-out`, `actual-size`, `fit-page`, `fit-width`, `rotate-view-cw`,
`rotate-view-ccw`, `layout-single`, `layout-continuous`, `layout-two`, `layout-two-continuous`, `cover-page`,
`full-screen`, `read-mode`, `toggle-sidebar`, `comments-panel`, `first-page`, `prev-page`, `next-page`, `last-page`,
`go-to-page`, `prev-view`, `next-view`, `read-aloud`, `shortcuts`, `about`.

`recent:<fileId>` reopens a recent file (the File > Open Recent submenu); `clear-recent` empties the list.

### Content Security Policy

Sent by the `app://` protocol handler on every response (the page and its workers):

```
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:;
font-src 'self' data:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'
```

`src/` therefore has no inline `<style>` or `style="..."` markup; scripts set styles through the CSSOM. The e2e tests
serve `src/` with the same header.

The read-aloud voice and text recognition need nothing more: their workers are plain `app://` scripts (worker-src
'self'; tesseract.js is told not to use `blob:` workers), their WebAssembly is compiled under `'wasm-unsafe-eval'`,
and their models are fetched from `app://` (connect-src 'self').

### Cross-origin isolation

Every `app://` response also carries

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

so the page and its workers are cross-origin isolated (`crossOriginIsolated`, `SharedArrayBuffer`), which the
voice's WebAssembly runtime needs to use several threads. Everything the page loads is same-origin, `data:` or
`blob:`, so `require-corp` blocks nothing; links to the web open in the system browser, never in a window of the
app. The e2e tests send the same two headers, and the smoke test checks `crossOriginIsolated`.

## Read aloud and text recognition

Both run on the computer, from files `scripts/vendor.mjs` puts in `src/vendor`, with no network access at run time
(the desktop app's session refuses everything that is not `app://`, `data:` or `blob:` anyway).
`vendor/models.json` says what a build carries; the page reads it to decide what to offer. The web edition
(`build-web.mjs`) carries neither and never asks.

- **The natural voice** is [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (8-bit ONNX
  model, the 28 English voices) through kokoro-js and transformers.js, in module workers (`src/voice-worker.js`;
  transformers.js with `allowRemoteModels = false` and every path in `./vendor`). The page splits a page's text into
  sentences and sends them to one worker, or two on machines with six or more cores, keeping the next sentences
  generating while one plays. Each is played through the Web Audio API, queued to start as the one before ends;
  Pause suspends the AudioContext. Pages that are not in English, and builds without the model, use the system's
  `speechSynthesis` voices. The model files are downloaded from Hugging Face at a fixed commit by
  `scripts/kokoro-model.mjs`, checked against SHA-256 hashes and cached in `node_modules/.cache/inkwell` (or
  `INKWELL_MODEL_CACHE`).
- **Text recognition** is tesseract.js (Tesseract's LSTM engine in WebAssembly) in its own worker, with the
  language data of `@tesseract.js-data`. Edit text offers it on pages that are pictures of text; see
  "editing the document's own text" and "text recognition" in `src/app.js`.

In the desktop app the model files sit inside `app.asar` and the protocol handler reads them from there; nothing
needs to be unpacked.

## Saved annotations

Comments and markup (notes, highlights, underline, strikethrough, squiggly, shapes, ink, text boxes, callouts,
stamps) are written as real PDF annotations with appearance streams, author and date, so other PDF readers can show,
edit and reply to them. Fill & Sign content (typed text, signatures, initials, check marks, dates, images, whiteout)
is drawn into the page content, the way a filled-in paper form would be.

Edit text changes the document's own text: the text-showing operations that draw the line are taken out of the page's
content stream (each leaves an empty `TJ` with its advance, so the rest of the line stays put) and the new text is
drawn in their place. The content-stream reader is the "editing the document's own text" section of `src/app.js`.
On a scanned page, whose text is part of a picture, a recognised line is painted over in the colour of the paper
around it and the new text is drawn on top (`{ type: 'textedit', source: 'ocr' }`, with no content-stream runs).
