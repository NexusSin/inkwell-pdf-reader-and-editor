# Architecture

Inkwell is one web app (`src/`) that runs in three hosts:

| Host | How it is detected | Files | Print |
|---|---|---|---|
| Desktop app (Electron, Linux and Windows) | `window.inkwellNative` exists | native open/save dialogs, real Save (overwrite) and Save As, recent files, PDFs opened from the file manager | `inkwellNative.print()` |
| claude.ai artifact | `window.claude.use` exists | file picker; saving through the `downloads` capability | the Claude desktop app's `desktop.window.print()` |
| Plain browser tab | neither | file picker; saving as a browser download | `window.print()` |

```
src/            the app: index.html, styles.css, app.js (one ES module), voice-worker.js (the read-aloud voice),
                translate-worker.js (translation), vendor/ (generated, not committed)
electron/       main.js (main process), preload.js (the bridge below), updater.js (updates from GitHub Releases),
                translation.js and translation-models.json (the translation models, downloaded when first needed),
                typeset.js (sets a translated copy's pages in a hidden window)
build/          icons and installer resources used by electron-builder
installer/      install wizards: linux/install.sh (with wizard.py, its setup window, and inkwell-pdf.thumbnailer),
                windows/install.ps1
native/         windows-thumbnails: the File Explorer thumbnail handler (a COM DLL, built with MSVC)
scripts/        vendor.mjs (copies pdf.js, pdf-lib, fonts, the voice, text recognition and the translation engine into
                src/vendor; the voice model comes from kokoro-model.mjs, the engine from translation.mjs, which also
                rebuilds electron/translation-models.json), build-web.mjs (single-file web edition)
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
type UpdateInfo = {                                 // what checkUpdate answers; error and skipped come alone
  available: boolean; current: string; latest: string; notes: string;   // notes: plain text, at most 8000 characters
  url: string; publishedAt: string;                 // the release's page on GitHub; an ISO date or ''
  canInstall: boolean; install: 'windows' | 'deb' | 'appimage' | null; manual?: string;   // manual: why it can't, and what to do
  error?: string; skipped?: true;                   // error: a sentence to show; skipped: the startup check already ran
};
type UpdateResult = { ok: true; version?: string; how?: 'windows' | 'deb' | 'appimage' } | { ok: false; canceled?: boolean; reason: string };
type LanguagePair = { from: string; to: string };   // language codes from translation-models.json: 'fr', 'en', 'zh-Hans'
type TranslationModel = { from: string; to: string; size: number; downloaded: boolean; onDisk: number };   // size: the download,
                                                    // in bytes; onDisk: what this pair's folder holds now
type TypesetStyle = { face: number; family: string; generic: 'serif' | 'sans-serif' | 'monospace'; weight: number; italic: boolean; color: string };
                                                    // face: an index into fonts, or -1; family: an installed family,
                                                    // letters, digits and spaces only, or ''; weight 100-900; color #rrggbb
type TypesetBlock = { x: number; y: number; w: number; size: number; line: number;   // points, from the page's top left
  align: 'left' | 'right' | 'center' | 'justify'; dir: 'ltr' | 'rtl'; rot: number; indent: number;   // rot: degrees
  style: TypesetStyle; spans: { text: string; style?: TypesetStyle }[] };            // text is text, never markup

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

  // Updates ("Updates" below). The page asks and shows the steps; it never names a URL or a file.
  checkUpdate(opts?: { startup?: boolean }): Promise<UpdateInfo>;   // startup: the quiet check when Inkwell opens,
                                                      // answered once a session; later windows get { skipped: true }
  downloadUpdate(): Promise<UpdateResult>;            // this install's file from the release the last check found
  cancelUpdate(): void;                               // stops a download
  installUpdate(): Promise<UpdateResult>;             // after the other windows close (each asks about unsaved changes);
                                                      // on ok Inkwell restarts, or quits for the Windows installer
  onUpdateProgress(cb: (p: { phase: 'download' | 'verify' | 'waiting' | 'install'; received: number; total: number }) => void): () => void;
  onCloseForUpdate(cb: () => void): () => void;       // another window installs an update: ask as on closing, then close()
  keepOpenForUpdate(): void;                          // ...or this, when the person chose Cancel

  // Translation models ("Translation" below). The page names language pairs; main knows the files and addresses.
  translation: {
    list(): Promise<TranslationModel[]>;              // every pair the pinned list has, with English on one side
    download(pairs: LanguagePair[]): Promise<{ ok: true } | { ok: false; canceled?: boolean; reason: string }>;
                                                      // one pair, or two for a translation through English; only after
                                                      // the person agreed in the page's dialog. One download at a time
    cancel(): void;                                   // stops this window's download
    onProgress(cb: (p: { received: number; total: number }) => void): () => void;   // bytes of the whole download
    model(pair: LanguagePair): Promise<{ model: Uint8Array; lex: Uint8Array | null; vocab: Uint8Array[]; precision: string }>;
                                                      // a downloaded model's files, checked again; vocab: one, or the
                                                      // source and target vocabularies; rejects if it is not downloaded
    remove(lang: string): Promise<void>;              // every pair to or from this language (not 'en')
    typeset(req: { lang: string; pages: { w: number; h: number; blocks: TypesetBlock[] }[]; fonts: { bytes: Uint8Array }[] }): Promise<Uint8Array>;
                                                      // a translated copy's pages printed to PDF, one for each page, at
                                                      // its size (at most 25 pages and 64 fonts a call)
  };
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
`go-to-page`, `prev-view`, `next-view`, `read-aloud`, `shortcuts`, `about`, `check-updates`.
The Tools menu (the page's All tools panel runs the same ones): `combine`, `split`, `crop`, `header-footer`, `bates`,
`watermark`, `link`, `protect`, `redact`, `prepare-form`, `autofill`, `make-searchable`, `export-word`, `compress`,
`compare`, `accessibility`, `reflow`, `translate`.

`recent:<fileId>` reopens a recent file (the File > Open Recent submenu); `clear-recent` empties the list.

### Content Security Policy

Sent by the `app://` protocol handler on every response (the page and its workers):

```
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:;
font-src 'self' data:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'
```

`src/` therefore has no inline `<style>` or `style="..."` markup; scripts set styles through the CSSOM. The e2e tests
serve `src/` with the same header.

The read-aloud voice, text recognition and translation need nothing more: their workers are plain `app://` scripts
(worker-src 'self'; tesseract.js is told not to use `blob:` workers), their WebAssembly is compiled under
`'wasm-unsafe-eval'` (the only thing WebAssembly needs; there is no `'unsafe-eval'`, and the translation engine is a
build without `eval` or `new Function`), and their files are fetched from `app://` (connect-src 'self'). Translation's
models are not fetched by the page at all: the main process downloads them and hands them over through the bridge, so
connect-src stays `'self'`.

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

## Updates

A GitHub release whose tag is a higher version than the app (`v1.4.0` over 1.3.0, compared as semantic versions) is
an update. `electron/updater.js` does the work; the page (the "updates" section of `src/app.js`) shows a card for each
step and never touches the network itself, so the CSP stays as it is.

- **Asking.** A few seconds after a window opens, if Preferences > "Check for updates when Inkwell opens" is on (it is
  by default; the setting is `inkwell.checkUpdates` in the page's storage), the page calls `checkUpdate({ startup:
  true })`. Only the first window of a session gets an answer. A newer version shows the pop-up; errors and "up to
  date" show nothing. File > Check for Updates asks at any time and shows every outcome. With the setting off, nothing
  reaches the network unless the person picks Check for Updates. The web edition has no bridge, so none of this.
- **The network.** `GET https://api.github.com/repos/NexusSin/inkwell-pdf-reader-and-editor/releases/latest` through
  Electron's `net` in a session of its own (`inkwell-updates`, in memory, no cookies or cache, permissions refused, a
  fixed user agent and language). The windows' session still refuses everything but `app://`. Requests go to
  `api.github.com`, release files only from that release's own downloads
  (`github.com/NexusSin/inkwell-pdf-reader-and-editor/releases/download/<tag>/<name>`), and redirects only to GitHub's
  file hosts (`objects.githubusercontent.com`, `release-assets.githubusercontent.com`), all over HTTPS. The release
  answer is capped at 2 MB and 20 seconds; a download stops when no data comes for 60 seconds or when it is larger
  than the release says. A check's answer is reused for a minute, so a page cannot make Inkwell ask GitHub over and
  over.
- **Which file.** By how this copy was installed: Windows with the NSIS uninstaller next to the program,
  `Inkwell-PDF-Setup.exe`; Linux from the `.deb` (`/opt/Inkwell PDF`, listed by dpkg), `inkwell-pdf_<version>_amd64.deb`;
  a mounted AppImage (`APPIMAGE`, trusted only while the program runs inside `APPDIR`), `Inkwell-PDF-x86_64.AppImage`.
  Anything else (a source folder, the installer's unpacked AppImage, a copy unpacked by hand) gets "download it from
  the Releases page" instead.
- **Checking.** The file is streamed into a new folder in the temp folder (mode 0700) and hashed on the way; it is kept
  only if its SHA-256 matches the line for it in the release's `SHA256SUMS`, and hashed again right before it is
  installed, after the other windows have closed. A release without `SHA256SUMS` is not downloaded. The checksum and
  the file come from the same release, so this protects against damaged or swapped downloads, not against a
  compromised GitHub account; the installers are not signed yet.
- **Unsaved changes.** Before installing, the page asks about its own document as it does on closing (Save, Don't save,
  Cancel). Main then closes the other windows one by one: a clean one closes, one with unsaved changes gets
  `onCloseForUpdate` and asks the same question. Cancel anywhere means nothing is installed.
- **Installing.** Windows: the installer runs with `--updated` (electron-builder skips its licence and folder pages and
  keeps the install folder) plus `/currentuser` or `/allusers`, read from where Inkwell runs; it is not silent, because
  it is not code-signed, an install for everyone needs the person to approve the admin prompt, and a silent failure
  would leave no message. Inkwell quits and the installer's finish page starts the new version. The `.deb`:
  `pkexec apt-get install -y --no-remove <file>`; polkit asks for the person's own password in the system's dialog,
  and Inkwell never sees it. Then Inkwell restarts. After an install that failed at that point, the next try waits a
  few seconds. The AppImage: the new file is copied next to the old one, checked again, made executable and renamed
  over it (not in a folder other people can write to), then Inkwell restarts from it.
- **Tests.** `INKWELL_UPDATE_URL` replaces the releases URL in a development copy only (a packaged app ignores it);
  its origin is then allowed for every request. The smoke test serves a release on 127.0.0.1 with it and installs an
  AppImage over a file in its own folder; the e2e tests use the mock bridge in `test/e2e/mocks.mjs`.

## Read aloud and text recognition

Both run on the computer, from files `scripts/vendor.mjs` puts in `src/vendor`, with no network access at run time
(the windows' session refuses everything that is not `app://`, `data:` or `blob:` anyway).
`vendor/models.json` says what a build carries; the page reads it to decide what to offer. The web edition
(`build-web.mjs`) carries neither and never asks. Translation, below, also runs on the computer but downloads its
models when they are first needed.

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

## Translation

Translate (the All tools tile, Tools > Translate, or Translate on the selection pop-up) opens a panel on the right that
shows the current page's text in another language and follows the page being read. It shares that side with the
comments list and All tools, one at a time. The PDF is never changed.

- **The engine** is Bergamot, Mozilla's port of the Marian translation engine to WebAssembly, as Firefox Translations
  runs it: the JavaScript glue from Firefox's source tree (`mozilla-firefox/firefox` at a fixed commit) and the `.wasm`
  Firefox downloads from Mozilla's Remote Settings (bergamot-translator v0.6.0), both checked against SHA-256 by
  `scripts/translation.mjs` and copied into `src/vendor/bergamot` (about 5 MB). It runs in a classic worker,
  `src/translate-worker.js`, with Firefox's settings; a pair without English (French to Japanese) goes through English
  with two models. `vendor/models.json` says the build has it; the web edition does not, and shows no Translate.
- **The models** are the Firefox Translations models (MPL-2.0): 57 languages to and from English, 13 to 46 MB to
  download each way. They are never bundled. `electron/translation-models.json` pins every file Inkwell may download, with its size
  and SHA-256 as downloaded and as unpacked. It is the list Firefox reads (Remote Settings, `translations-models-v2`,
  the records a desktop release of Firefox accepts) and is rebuilt with `node scripts/translation.mjs --update`.
- **Downloading.** The first time a language is needed, the page asks ("French translation needs a one-time download
  of about 24 MB. Download?") and shows a progress bar with Cancel. `electron/translation.js` downloads the files from
  `https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-models-v2/` only, the addresses in
  the pinned list, through Electron's `net` in a session of its own (`inkwell-translation`, in memory, no cookies or
  cache, permissions refused, a fixed user agent and language, redirects refused). A file must have the listed size and
  SHA-256; it is unpacked (Zstandard) and checked again. A pair is written into a new folder and renamed into place, so
  `userData/translation-models/<from>_<to>` always holds a whole model, with `pair.json` written last. A download stops
  when no data comes for 60 seconds. The windows' session still refuses everything but `app://`.
- **Using them.** `translation.model()` reads a pair's files, checks their SHA-256 again (a damaged pair is removed)
  and hands them to the page, which passes them to the worker. Nothing else is fetched, so translation works offline,
  and the text being translated never leaves the computer.
- **Preferences** lists the downloaded languages with the room they take, and Remove for each.
- **The page.** "translate" in `src/app.js`: language detection (scripts, then frequent short words), the pickers
  (the To language is kept in `inkwell.translateTo`), the paragraphs from `pageParagraphs()`, a cache of translated
  paragraphs, Translate all pages with Stop, Copy, and Save as text. A page without text offers Make searchable.
- **Tests.** `INKWELL_TRANSLATION_URL` replaces Mozilla's address in a development copy only. The smoke test serves the
  French to English model on 127.0.0.1 from the model cache, downloads it through the bridge and translates a sentence
  with it, then checks a damaged file, a redirect and Cancel. The e2e tests (`87-translate`) use the mock bridge, with
  the real model from the same cache, so their translations come from the real engine. `scripts/translation.mjs`
  fetches that model into the cache (`node_modules/.cache/inkwell`, or `INKWELL_MODEL_CACHE`) the first time.

## Translated copies

Save translated copy, in the Translate panel, writes a new PDF in the panel's To language (from its From language, or
the one detected in the document) and leaves the open document as it was. It uses the same models, and asks the same
question before a download. "translated copy" in `src/app.js` does the reading and the layout; the desktop app sets
the text. The web edition cannot set pages, so it shows no button (it has no Translate at all).

- **The pages.** The document as it stands (`buildPdf()`) is read twice: by pdf.js for its text, and by pdf-lib for
  its content. The text-showing operations (the content-stream reader of Edit text, `textRuns`, which also reports
  the rules, boxes and pictures a page paints) are matched with pdf.js's text by place. Pages whose only text is
  invisible (rendering mode 3, the layer recognition lays over a scan) and pages with no text are kept as they are;
  so is text that clips a picture (modes 4 to 7), which would otherwise change what is drawn. The summary lists them.
- **Blocks.** Lines split into chunks at wide gaps and at rules or cell edges; chunks stack into blocks when they
  continue one another (`trBlocks`): never across a column gap, a table cell or a rule, not after a line that ended
  early or before a new list item, and not between table rows. Each block has its box, size, line spacing, alignment,
  first-line indent, colour, font and turn. A block is translated whole; words in another font or colour go to
  Bergamot as `<span class="sN">` in its HTML mode, which puts each tag around the words they became (`trTidy` joins
  a phrase split around a small word and drops stray tags). A block of numbers only is not translated.
- **Fonts** (`trFontFor`), for each block and each styled run in it: the PDF's own embedded font when it is TrueType
  or OpenType with a Unicode character map and has a glyph, with an outline, for every character of the
  translation (subset fonts rarely do); missing name, OS/2 or post tables are added, and the browser's font sanitiser
  must accept it. Otherwise the family the PDF font names ("ABCDEF+Calibri-Bold" is Calibri, bold), or a font that
  stands in for it (Carlito, Liberation, Arimo, Tinos), if one installed draws every character: measured against a
  generated font that has every code point as an empty glyph, so a missing character measures nothing. Otherwise a
  generic serif, sans-serif or monospace in the same weight and slant, where Chromium picks a font for each script.
- **Layout** (`trFit`, `trRoom`). Each block is measured in the page, in a box whose inherited styles are reset, with
  the same CSS the hidden window prints. It keeps its size if it fits its box; else it is made smaller, down to 65%;
  then it may take free room directly below it (down to the next text, rule, box or picture, or the foot of the
  frame it is in); else smaller again. A one-line block (a heading, a label, a cell) may first use the room to its
  side, within its cell or column. Pages where text ended up under 80% of its size are listed. A paragraph set from
  the start of its lines is set from the start in a right-to-left translation, with the headings and list items
  beside it; other single lines keep their side of the page.
- **The old words** leave the page's content as in Edit text (`rewriteStreams`: forms drawn by the page are copied
  for that use), then the file is purged of what nothing uses any more. Pictures, drawings, backgrounds,
  annotations, links and form fields are not touched. The structure tree is removed, since it describes text that is
  no longer drawn. The title (document information and XMP), the bookmarks and `/Lang` are translated or set.
- **Setting the text** (`electron/typeset.js`). The page sends each page's blocks as data, eight pages at a time,
  through `translation.typeset`. Main checks every field (ranges, lists, a family-name pattern, sizes, counts),
  writes the HTML itself, with every piece of text escaped, and prints it in a hidden window: no preload, JavaScript
  off, sandboxed, no permissions, devtools off, its own in-memory session (`inkwell-typeset`) that answers one
  `app://typeset/<random>` address with the HTML and refuses every other request but `data:` (the fonts). The HTML
  carries `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'none'`, in a header and a meta tag.
  Each page is a `<section>` of the page's size with a named `@page` rule; `printToPDF` (no margins, no background)
  gives a PDF with real, selectable text and its fonts embedded. Chromium shapes the text (joined Arabic, Devanagari),
  lays out right-to-left lines and breaks lines by each language's rules. The page draws each printed page over its
  original page, in its crop box, so the page's turn and crop box apply to it as to the rest of the page.
- **Tests.** `88-translate-copy` (mock bridge: its typeset draws with pdf-lib) checks the button, the download
  question, progress and Stop, the save name, the summary, the open document left as it was, and scanned pages. The
  smoke test checks typeset's refusals and escaping, then makes copies of the report in `test/e2e/fixtures.mjs` in
  French and Arabic with the real models and reads them back with poppler-utils (gone and present words, every word
  in its column, cell or caption, embedded fonts, the picture, bookmarks, `/Lang`, right to left). It renders page 1
  of each to `test/e2e/out/translated-fr.png` and `translated-ar.png`.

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

## Installers and previews of PDFs

### Windows

The NSIS installer comes from electron-builder (`nsis` in `electron-builder.yml`, assisted rather than one-click) plus
`build/installer.nsh`: a welcome page (`customWelcomePage`), the license, just-for-me or everyone, the folder, and a
finish page with **Run** and the Default apps box. The pictures (`installerSidebar.bmp` on the welcome and finish
pages, `installerHeader.bmp` on the others) are drawn by `build/make-icons.mjs`.

File Explorer previews come from `native/windows-thumbnails`, an in-process COM server implementing
`IThumbnailProvider` and `IInitializeWithStream`. Explorer loads it in its isolated COM Surrogate, passes the file as
a stream and asks for a bitmap; the DLL copies at most 256 MB of it, then a worker thread of its own (a
multithreaded apartment) draws page 1 with `Windows.Data.Pdf` and decodes the PNG it gets with
`Windows.Graphics.Imaging`. Explorer's thread waits 15 seconds at most; a worker that runs late finishes alone and
holds a reference to the DLL until it exits. The release workflow builds it with CMake and MSVC (static C runtime)
and stops when it does not build. `installer.nsh` registers it (`CLSID\{47477C1F-…}\InprocServer32`) under the
"PDF Document" ProgID's `ShellEx\{e357fccd-…}` key, so it is used only while Inkwell is the PDF app, and removes it
on uninstall.

### Linux

`installer/linux/install.sh` does the work; `scripts/make-linux-setup.sh` packs it into the `.run` with the AppImage,
the `.deb`, their SHA256SUMS, `wizard.py` and its pictures, the license and the thumbnailer. On a desktop it hands
over to `wizard.py` (PyGObject, GTK 4 or GTK 3), which talks to install.sh in two ways:

- `install.sh --probe` prints `key=value` lines: the version, whether "everyone" means the `.deb` or `/opt`, whether
  a home-folder install can work (AppArmor, user namespaces), whether `pkexec` and `pdftoppm` are there, and the
  current default PDF app. The Options page offers only what works.
- `install.sh --machine-progress` installs with no questions (like `--yes`), with the choices as the usual options
  (`--system` or `--appimage`, `--default-viewer` or `--no-default-viewer`, `--desktop-shortcut`). It prints
  `PROGRESS <percent> <text>` lines for the progress bar, other lines for the log, errors on standard error, and
  `INSTALLED <program>` at the end. Root steps go through `pkexec` only.

If `wizard.py` cannot open a window (no GTK bindings, no display) it exits with 3 and install.sh asks its questions
with zenity, whiptail or plain prompts, as before.

`installer/linux/inkwell-pdf.thumbnailer` is a freedesktop thumbnailer for `application/pdf`: `pdftoppm` renders page
1 at the requested size. GNOME runs thumbnailers under bubblewrap with only `/usr` visible, so the few lines of shell
are inline in the `Exec` line (a script under `/opt` or the home folder would not be found); `TryExec=pdftoppm`
skips it where poppler-utils is missing. The `.deb` ships it in `/usr/share/thumbnailers` (an `fpm` mapping in
`electron-builder.yml`) and recommends `poppler-utils`; install.sh copies it to `~/.local/share/thumbnailers` or
`/usr/local/share/thumbnailers` for AppImage installs and removes it on uninstall.
