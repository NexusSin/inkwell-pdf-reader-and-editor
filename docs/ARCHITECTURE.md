# Architecture

Morax is one web app (`src/`) that runs in three hosts:

| Host | How it is detected | Files | Print |
|---|---|---|---|
| Desktop app (Electron, Linux and Windows) | `window.inkwellNative` exists | native open/save dialogs, real Save (overwrite) and Save As, recent files, PDFs opened from the file manager | `inkwellNative.print()` |
| claude.ai artifact | `window.claude.use` exists | file picker; saving through the `downloads` capability | the Claude desktop app's `desktop.window.print()` |
| Plain browser tab | neither | file picker; saving as a browser download | `window.print()` |

```
src/            the app: index.html, styles.css, app.js (one ES module), translate-worker.js (translation),
                spell-worker.js (spelling), vendor/ (generated, not committed)
electron/       main.js (main process), preload.js (the bridge below), updater.js (updates from GitHub Releases),
                translation.js and translation-models.json (the translation models, downloaded when first needed),
                typeset.js (sets a translated copy's pages in a hidden window), fonts.js (installed fonts by
                PostScript name, for translated copies), cff2ttf.js (CFF outlines rewritten as TrueType for them)
build/          icons and installer resources used by electron-builder
installer/      install wizards: linux/install.sh (with wizard.py, its setup window, and morax.thumbnailer),
                windows/install.ps1
native/         windows-thumbnails: the File Explorer thumbnail handler (a COM DLL, built with MSVC)
scripts/        vendor.mjs (copies pdf.js, pdf-lib, fonts, text recognition, nspell and the translation engine into
                src/vendor, next to their licenses; the engine comes from translation.mjs, which also rebuilds
                electron/translation-models.json), build-web.mjs (single-file web edition), license-page.mjs (the
                installers' license page)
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
  align: 'left' | 'right' | 'center' | 'justify' | 'fill'; dir: 'ltr' | 'rtl'; rot: number; indent: number;
                                                      // rot: degrees; fill: justified to both edges, its last line too
  nowrap?: boolean;                                   // one line, never broken
  style: TypesetStyle; spans: { text: string; style?: TypesetStyle; w?: number }[] };
                                                      // text is text, never markup; w: a box of that width (points)
                                                      // that holds its text unbroken (a label, a formula's place)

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
  checkUpdate(opts?: { startup?: boolean }): Promise<UpdateInfo>;   // startup: the quiet check when Morax opens,
                                                      // answered once a session; later windows get { skipped: true }
  downloadUpdate(): Promise<UpdateResult>;            // this install's file from the release the last check found
  cancelUpdate(): void;                               // stops a download
  installUpdate(): Promise<UpdateResult>;             // after the other windows close (each asks about unsaved changes);
                                                      // on ok Morax restarts, or quits for the Windows installer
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
    font(name: string): Promise<{ name: string; bytes: Uint8Array } | null>;
                                                      // the installed font with this PostScript name ("LMRoman10-Regular"),
                                                      // or the same family and style by a looser name; one face of a
                                                      // collection; TrueType or OpenType only, at most 32 MB; null if none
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
`go-to-page`, `prev-view`, `next-view`, `shortcuts`, `about`, `check-updates`.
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

Text recognition, spelling and translation need nothing more: their workers are plain `app://` scripts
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

so the page and its workers are cross-origin isolated (`crossOriginIsolated`, `SharedArrayBuffer` for WebAssembly
that uses threads). Everything the page loads is same-origin, `data:` or
`blob:`, so `require-corp` blocks nothing; links to the web open in the system browser, never in a window of the
app. The e2e tests send the same two headers, and the smoke test checks `crossOriginIsolated`.

## Updates

A GitHub release whose tag is a higher version than the app (`v1.4.0` over 1.3.0, compared as semantic versions) is
an update. `electron/updater.js` does the work; the page (the "updates" section of `src/app.js`) shows a card for each
step and never touches the network itself, so the CSP stays as it is.

- **Asking.** A few seconds after a window opens, if Preferences > "Check for updates when Morax opens" is on (it is
  by default; the setting is `inkwell.checkUpdates` in the page's storage), the page calls `checkUpdate({ startup:
  true })`. Only the first window of a session gets an answer. A newer version shows the pop-up; errors and "up to
  date" show nothing. File > Check for Updates asks at any time and shows every outcome. With the setting off, nothing
  reaches the network unless the person picks Check for Updates. The web edition has no bridge, so none of this.
- **The network.** `GET https://api.github.com/repos/NexusSin/inkwell-pdf-reader-and-editor/releases/latest` through
  Electron's `net` in a session of its own (`morax-updates`, in memory, no cookies or cache, permissions refused, a
  fixed user agent and language). The windows' session still refuses everything but `app://`. Requests go to
  `api.github.com`, release files only from that release's own downloads
  (`github.com/NexusSin/inkwell-pdf-reader-and-editor/releases/download/<tag>/<name>`), and redirects only to GitHub's
  file hosts (`objects.githubusercontent.com`, `release-assets.githubusercontent.com`), all over HTTPS. The release
  answer is capped at 2 MB and 20 seconds; a download stops when no data comes for 60 seconds or when it is larger
  than the release says. A check's answer is reused for a minute, so a page cannot make Morax ask GitHub over and
  over.
- **Which file.** By how this copy was installed: Windows with the NSIS uninstaller next to the program,
  `Morax-Setup.exe`; Linux from the `.deb` (`/opt/Morax`, listed by dpkg), `morax_<version>_amd64.deb`;
  a mounted AppImage (`APPIMAGE`, trusted only while the program runs inside `APPDIR`), `Morax-x86_64.AppImage`.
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
  keeps the install folder) plus `/currentuser` or `/allusers`, read from where Morax runs; it is not silent, because
  it is not code-signed, an install for everyone needs the person to approve the admin prompt, and a silent failure
  would leave no message. Morax quits and the installer's finish page starts the new version. The `.deb`:
  `pkexec apt-get install -y --no-remove <file>`; polkit asks for the person's own password in the system's dialog,
  and Morax never sees it. Then Morax restarts. After an install that failed at that point, the next try waits a
  few seconds. The AppImage: the new file is copied next to the old one, checked again, made executable and renamed
  over it (not in a folder other people can write to), then Morax restarts from it.
- **From Inkwell PDF.** Morax was Inkwell PDF up to 1.4.0, whose updater asks for `Inkwell-PDF-Setup.exe`,
  `inkwell-pdf_<version>_amd64.deb` and `Inkwell-PDF-x86_64.AppImage`. `release.yml` uploads the Morax installers
  under those names too, with their `SHA256SUMS` lines; the `.deb` of that name is the morax package rebuilt as
  `inkwell-pdf` (`scripts/make-compat-deb.sh`), since that updater installs with `--no-remove` and so cannot replace
  a package. It keeps `/opt/Inkwell PDF/inkwell-pdf` as a script that starts `/opt/Morax/morax`, which that updater
  restarts. Morax's own next update of such an install fetches the `morax` package and names `inkwell-pdf-` for
  removal. On first start `electron/migrate.js` moves the old userData folder's data and, on Linux, the default PDF
  app and an old `~/.local` install's leftovers. Electron makes Morax's userData folder (with `Crashpad`) before
  `main.js` runs, so the move treats it as empty while it holds none of Morax's own files (Local Storage, IndexedDB,
  `recent.json`, `window-state.json`, `translation-models`), moves entry by entry and writes
  `.moved-from-inkwell-pdf`. It runs before the single-instance lock and the first session, so nothing has the
  folder's databases open. Morax 1.5.0 took that folder for data of its own and moved nothing; where both folders
  have data, the first window offers to bring Inkwell's over (Morax's own goes to "Morax (before Inkwell settings)"
  at the next start, before anything opens the folder). The smoke test checks all of this on real starts of the
  build, with a throwaway `XDG_CONFIG_HOME` (`MORAX_MIGRATION_CHECK`). Updates accept both `NexusSin/inkwell-pdf-reader-and-editor` and
  `NexusSin/morax` in the API answer's file addresses and GitHub's redirects, so the repository can be renamed.
- **Tests.** `MORAX_UPDATE_URL` replaces the releases URL in a development copy only (a packaged app ignores it);
  its origin is then allowed for every request. The smoke test serves a release on 127.0.0.1 with it and installs an
  AppImage over a file in its own folder; the e2e tests use the mock bridge in `test/e2e/mocks.mjs`.

## Text recognition

It runs on the computer, from files `scripts/vendor.mjs` puts in `src/vendor`, with no network access at run time
(the windows' session refuses everything that is not `app://`, `data:` or `blob:` anyway).
`vendor/models.json` says what a build carries; the page reads it to decide what to offer. The web edition
(`build-web.mjs`) carries none and never asks. (Read aloud, with its Kokoro voice and eSpeak NG, was removed in 1.4.0.) Translation, below, also runs on the computer but downloads its
models when they are first needed.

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
  download each way. They are never bundled. `electron/translation-models.json` pins every file Morax may download, with its size
  and SHA-256 as downloaded and as unpacked. It is the list Firefox reads (Remote Settings, `translations-models-v2`,
  the records a desktop release of Firefox accepts) and is rebuilt with `node scripts/translation.mjs --update`.
- **Downloading.** The first time a language is needed, the page asks ("French translation needs a one-time download
  of about 24 MB. Download?") and shows a progress bar with Cancel. `electron/translation.js` downloads the files from
  `https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-models-v2/` only, the addresses in
  the pinned list, through Electron's `net` in a session of its own (`morax-translation`, in memory, no cookies or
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
- **Tests.** `MORAX_TRANSLATION_URL` replaces Mozilla's address in a development copy only. The smoke test serves the
  French to English model on 127.0.0.1 from the model cache, downloads it through the bridge and translates a sentence
  with it, then checks a damaged file, a redirect and Cancel. The e2e tests (`87-translate`) use the mock bridge, with
  the real model from the same cache, so their translations come from the real engine. `scripts/translation.mjs`
  fetches that model into the cache (`node_modules/.cache/morax`, or `MORAX_MODEL_CACHE`) the first time.

## Translated copies

Save translated copy, in the Translate panel, writes a new PDF in the panel's To language (from its From language, or
the one detected in the document) and leaves the open document as it was. It uses the same models, and asks the same
question before a download. "translated copy" in `src/app.js` does the reading and the layout; the desktop app sets
the text. The web edition cannot set pages, so it shows no button (it has no Translate at all). The aim is a copy
whose text has every property of the original's (font, size, colour, alignment, indents, line pitch, the space
between paragraphs) in the new language; the copy may have more or fewer pages for it.

- **The pages.** The document as it stands (`buildPdf()`) is read twice: by pdf.js for its text, and by pdf-lib for
  its content. The text-showing operations (the content-stream reader of Edit text, `textRuns`, which also reports
  the rules, boxes and pictures a page paints) are matched with pdf.js's text by place, which gives each piece its
  exact size, colour, font program and PostScript name. Each page is then one of: **flowing** (running text in one or
  two columns: the usual document), **fixed** (forms, slides, posters, free-placed boxes: text that does not run in
  columns), a **scan** (its only text is invisible, rendering mode 3) or **empty**, which are kept as they are. Text
  that clips a picture (modes 4 to 7) stays as it is. The summary lists what was kept.
- **Reading a flowing document** (`trStructure`, `trElements`). The body size and line pitch are the document's most
  common ones. Running heads and footers repeat at the same place on most pages (`trFurniture`); page numbers in
  them are noticed. Two columns are found from the gap between them (`trGutter`, `trColumns`); a page whose columns
  cannot be told apart is read with the document's gutter. The frame (top, bottom, columns) is the pages' usual one;
  a page whose text lies inside it (a table of contents, all of whose lines are set in) is read with it, so its text
  keeps its place, while a page whose text block is moved across keeps its own.
  On each page, **bands** are what moves whole: tables (ruled, or a grid of boxes with cells), figures (pictures and
  drawings, with their labels), display mathematics (lines mostly in math fonts, set in, or set in and ending in an
  equation number at the margin), code (lines in a typewriter face, not the rest of an address broken off the line
  above) and rules on their own. The rest is **paragraphs** (`trParagraphs`, `trParaShape`): their alignment
  (justified, with a last line that may stop short; left, right or centred), first-line indent, hanging indent with
  its label ("[12]", "1.", "RQ1." when set apart), line pitch, headings (kept with what follows) and captions. A
  paragraph that runs on past the foot of a column or page joins the one that carries it on (`trContinues`), so the
  translation sees whole sentences.
- **Formulas and code stay as drawn.** In a paragraph, a run in a math or typewriter font, with its sub- and
  superscripts, digits and operators and a bracket it opened, is an **atom**: Bergamot gets an `<img class="aN">`
  placeholder (HTML mode), the layout a box of the atom's width, and the copy the original glyphs (below).
  Citations and references to numbered things ("[1, 2]", "(3)", "Table 1"'s "1": links with no letters) go to the
  model as plain text, which it keeps in place, and get their links back after (`trRelink`); a code in a look of its
  own ("RQ2." in italics) travels as a placeholder. A line of a formula whose only letters are names like "min" is
  not translated. **Names** are found by `trProtectNames`: identifiers and words in camel case or with digits or
  pluses (DistributedBag, P3D-DFS, N-Queens, MPI+OpenMP, UPC++), addresses (web, DOI, e-mail), a reference's authors
  (what comes before its title; their last "and" is translated), organisations (capitalised words ending in
  Laboratory, Project, Forum...), and capitalised words the document never writes in lower case, counted where they
  follow a lower-case word among words mostly in lower case (not at a sentence's start, not in a title), and not
  before a number ("Table 2" and "Section 4" are translated) (`trDocNames`). Acronyms (HPC, MPI, PhD, GPUs:
  `trAcronym`) and a title's capitalised compound ("Work-Stealing") are not names. Names next to each other or joined
  by "du", "of" and the like are one. Authors and addresses always go as placeholders; the other names go as words
  first, so the model builds the sentence around them as the language wants ("Hyrje në High Performance Computing"
  becomes "Introduction to High Performance Computing", "sistemet HPC" "HPC systems"). Each must come back written
  as it was, as many times (`trLostNames`); a paragraph that lost or translated one ("chapelle" for Chapel, "UPC ++")
  is translated again with only that name as a placeholder, then those lost in that go, and at the fourth go every
  name (`trTranslateFlow`, `trFlowView`). Short words between two placeholders that the model dropped ("r = q − 1
  for q ∈ {1, 2}") are put back between them, translated on their own (`trKeepBetween`). Other words in another
  font, colour or link are `<span class="sN">`; `trTidy` joins a phrase split around a small word and drops stray
  tags. A paragraph whose placeholders do not all come back once is translated piece by piece between its atoms. A
  word split by a hyphen at a line's end is joined again unless the document's other words show it is a hyphenated
  pair; a compound of capitals or digits ("P3D-" and "DFS") goes on as one word, its hyphen kept.
- **Fonts** (`trFontFor`), for each look: the PDF's own embedded font when it is TrueType or OpenType, has a Unicode
  character map and draws every character of the translation; otherwise the font installed on this computer with
  the same PostScript name or full name (subset prefix dropped; "TimesNewRomanPSMT", Word's "TimesNewRoman,Bold" as
  "Times New Roman Bold": `translation.font`, `electron/fonts.js`: `fc-list` on Linux, the name tables of the Windows
  font folders on Windows; the list is read again when a name is missing and it is more than two minutes old);
  otherwise a known stand-in of the same design or the same metrics, best first, in the same weight and slant
  (`TR_FAM`, `trStandIns`): Latin Modern for Computer Modern; TeX Gyre Pagella, P052 or URW Palladio for Book
  Antiqua and Palatino; Liberation Serif, Tinos, TeX Gyre Termes or Nimbus Roman for Times; Liberation Sans, Arimo,
  TeX Gyre Heros or Nimbus Sans for Arial and Helvetica (Liberation Sans Narrow or Nimbus Sans Narrow for their narrow
  widths; other widths and Cambria Math have none); Liberation Mono, Cousine or Nimbus Mono PS for Courier;
  Carlito for Calibri, Caladea for Cambria, Gelasio for Georgia; TeX Gyre Schola or C059 for Century Schoolbook; TeX
  Gyre Bonum or URW Bookman for Bookman; TeX Gyre Adventor or URW Gothic for Century Gothic and Avant Garde; EB
  Garamond for Garamond; DejaVu Sans for Verdana; OpenSymbol or DejaVu Sans for Symbol; otherwise the family by name
  through the browser; otherwise a generic face in the same weight and slant. A font counts only if it draws every
  character of the text, measured against a generated font that has every code point as an empty glyph. The summary
  names every original font and what its text got ("Fonts as in the original, installed on this computer: …", "…,
  from the PDF itself: …", "Fonts in place of the original's: BookAntiqua → TeX Gyre Pagella (TeXGyrePagella-Regular),
  same design"), and, when the best stand-in is not installed, which one would match better and, on Linux, the
  package that adds it ("Calibri → Carlito, same metrics (on Linux, the fonts-crosextra-carlito package)"). Chromium embeds a font with CFF outlines (Latin Modern's .otf files, many PDFs' own
  fonts) as a Type 3 font, drawings other editors cannot edit text in; so typeset rewrites each such font with
  TrueType outlines before printing (`electron/cff2ttf.js`: the Type 2 charstrings are read, subroutines included,
  each cubic curve becomes quadratic ones within a quarter of a font unit per thousand, and every other table is kept
  with the same glyph numbers, the bearings set from the new outlines), and the PDF embeds it as a CIDFontType2 under
  its PostScript name. A font whose licence bits forbid embedding, one of more than 20,000 glyphs, or one the reader
  cannot follow is left as it was. Text Chromium sets in a system font of its own choosing (Chinese, Japanese or
  Korean, when the document's fonts have no letters for them) is embedded as Chromium does it.
- **Layout: flowing pages** (`trSetLines`, `trPlace`). Every paragraph is set at its exact size, line pitch, width,
  indents and alignment in a box in the page (inherited styles reset, the CSS the hidden window prints), and read
  back line by line: the words of each line with their fonts and links, and where each atom lands. Nothing is made
  smaller. Lines go into the frame one after another, column by column, onto new pages of the original pages' size
  and margins (`trNewPage`): a page may break between any two lines, but not after a paragraph's first line or after
  a heading; space between paragraphs is the original's. Bands move whole; a table's cells are set again in their
  columns (numbers set to the right or centred as they were), wrap inside their cell, and the row grows, its rules
  moving with it. An algorithm (a ruled box with words in it) is set the same way, one line per cell: each line
  keeps its indent and wraps under itself with a hanging indent, the box growing; its keywords (if, then, else: the
  words in bold) are translated once for the whole document, from a list for French, German, Spanish, Italian and
  Portuguese and otherwise by the model, and set in bold (`trKeywords`). **Floats** (a figure, table or algorithm
  with its caption) that do not fit where they would go wait for the top of the next column or page while the text
  after them fills this one, as LaTeX places them (`trFloatEnd`, `trFlushFloats`); they keep their order and never
  come before the text they followed. Footnotes go to the foot of the copy's page where their own page's text begins. Running heads and footers repeat on every
  new page, with page numbers counted again. Links get new boxes over their words; destinations (bookmarks, internal
  links, named destinations) move to where their text went (`trRemapDests`). Each line is sent to be printed alone
  (`nowrap`, `fill` for a justified line other than a paragraph's last), so what was measured is what prints.
- **Kept glyphs.** Each flowing source page becomes a form with no text (`trCleanFlowPage`), and the copy's pages draw
  pieces of it, each clipped to a box and moved: atoms, bands, rules. The glyphs inside those pieces are written
  again, glyph for glyph, as text-showing operations in the original font, matrix, spacing and colour
  (`trEmitRun`), each once, so the copy's text is found once when searched or copied.
- **Layout: fixed pages** (`trCopyPage`). Blocks are translated where they stand, at their size (never smaller); a
  block may take the free room below it and beside it, within its column, cell or frame. Text that still does not fit
  runs past its place at full size, and the summary lists those pages.
- **The old words** leave the page's content as in Edit text (`rewriteStreams`: forms drawn by the page are copied
  for that use), then the file is purged of what nothing uses any more. Pictures, drawings, backgrounds,
  annotations and form fields are not touched. The structure tree is removed, since it describes text that is no
  longer drawn. The title (document information and XMP), the bookmarks and `/Lang` are translated or set.
- **Setting the text** (`electron/typeset.js`). The page sends the pages' lines as data, a few pages at a time,
  through `translation.typeset`. Main checks every field (ranges, lists, a family-name pattern, sizes, counts),
  writes the HTML itself, with every piece of text escaped, and prints it in a hidden window: no preload, JavaScript
  off, sandboxed, no permissions, devtools off, its own in-memory session (`morax-typeset`) that answers one
  `app://typeset/<random>` address with the HTML and refuses every other request but `data:` (the fonts). The HTML
  carries `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'none'`, in a header and a meta tag.
  Each page is a `<section>` of the page's size with a named `@page` rule; `printToPDF` (no margins, no background)
  gives a PDF with real, selectable text and its fonts embedded. Chromium sets a line's baseline on a whole CSS pixel,
  so each block sits on a whole pixel and a translation carries the rest. Chromium shapes the text (joined Arabic,
  Devanagari), lays out right-to-left lines and breaks lines by each language's rules. The page draws each printed
  page over its page of the copy, in its crop box.
- **Tests.** `88-translate-copy` (mock bridge: its typeset draws with pdf-lib) checks the button, the download
  question, progress and Stop, the save name, the summary, the open document left as it was, scanned pages, and the
  LaTeX paper below translated into French with the real model (fonts asked for by PostScript name and named in the
  summary, every line at an original size and on one line, justified lines, the mathematics glyph for glyph, links).
  `test/e2e/latex` holds a paper set with pdflatex (`body.tex` in `paper.tex`, one column, and `paper-twocol.tex`, two
  columns; the PDFs are committed, rebuilt with `pdflatex` twice): justified paragraphs with indents, a two-line
  heading, inline and display mathematics with an equation number, a booktabs table, a figure, an algorithm in a ruled
  box, inline `\texttt`, a footnote, run-in labels, names (a server, a library, a laboratory, cited authors),
  references with hanging labels, a URL and internal links. The
  smoke test checks typeset's refusals and escaping, then makes copies of the report in `test/e2e/fixtures.mjs` in
  French and Arabic and of both LaTeX papers in French with the real models, and reads them back with pdf.js and
  poppler-utils: the original's fonts by PostScript name, every translated line at its original's size (within
  0.01 pt), justified lines ending at the right margin (within 0.5 pt) except paragraphs' last lines, as many indented
  first lines with the same indent, the mathematics glyph for glyph, links that lead to pages, names kept in the text
  and every reference while the words around them are translated, the algorithm's keywords translated in bold, the
  fonts embedded as CID TrueType (not Type 3), no page but the last left short, and for the report its
  words in their columns, cells and captions, the picture, bookmarks, `/Lang` and right to left. It renders the copies
  to `test/e2e/out/` (`translated-fr.png`, `translated-ar.png`, `latex-paper-fr-*.png`, `latex-paper-twocol-fr-*.png`).
- **Tables of contents** are read as tables: lines ending in a page number at a common tab stop (right or left
  edge), set apart by a gap or dot leaders, with the lines among them that have no number (an entry that wraps: its
  words join the next line's). An entry's number and its title are cells of their own when a tab stop parts them,
  even one narrower than a column gap ("2.1.1    Menaxhimi i Memories"), so each level's numbers, titles and page
  numbers start where the original's did; a cell may grow to the next thing on its own line. Each entry is
  translated in its place, the numbers stay in their column, and dot leaders are drawn again to fill from the
  entry's new end to its number (`trTocLeader`). A page number alone at a
  page's foot is furniture even close to the text, as Word sets it; small text raised or lowered off its line (a
  citation set as a superscript) stays as drawn.

- **Abbreviations** (`trAbbreviations`, `trAbbrApply`). Definitions are found in the document's own text, "long form
  (ABBR)" and "ABBR (long form)", where the abbreviation's letters are the long form's initials (function words may
  be passed over or give their letter, hyphenated words give one per part, Albanian digraphs two). Each is written in
  the new language's form everywhere: the document's own when the long form is already the new language's (an
  Albanian thesis that writes "High Performance Computing (HPC)" keeps HPC); else a table of well-known equivalents
  (`TR_ABBR`: IA/AI, BE/EU, OKB/UN, OBSH/WHO, PBB/GDP, TVSH/VAT, NJQP/CPU and the same in French, German, Spanish,
  Italian and Portuguese); else, from a language other than English, the initials of the translated long form; else
  the document's own. A definition's long form is translated as usual. Acronyms in capitals go to the model as words
  but must come back as written (or in their new form), so the model cannot turn NVM into "SMEs"; an ending after
  a hyphen or an apostrophe ("GPU-ve", "GPU'lar") comes out bare, or plural where the ending is one. The summary lists
  the mappings ("Abbreviations: IA → AI (artificial intelligence)").
- **One long form per abbreviation** (`TR_EXPAND`, `trLongFormsIn`, `trLearnLongForms`, `trAcronymText`). Into
  English, each abbreviation the table knows has its table long form wherever it is spelled out, whatever words the
  document or the model use (the document's own only where it means something else by the letters). Before
  translation, a definition's long form in the document's language becomes that long form: the words before "(ABBR)"
  whose initials spell it, or, in a language that orders them otherwise ("efektiviteti i përdorimit të energjisë
  (PUE)"), as many words of substance as the long form has, once their own translation shares its words (so
  "ruajtjes jo të paqëndrueshme (SSD)", an example in brackets, stays). If the model then breaks it, the paragraph
  goes again with the document's words there (`trLongFormKept`). After translation, general rules set the brackets
  right: "(ABBR)" goes right after its long form wherever it is in the sentence, before a comma that came between
  them, inside a long form split around it, or past the words after it where the original ends it there; a bare
  abbreviation does not end up after its sentence's stop, nor in the sentence before the one it opens in the original
  with "It" in its place, nor before a preposition left with nothing after it. A table long form takes the case of
  the words it replaces, and its number ("Graphics Processing Units (GPU)"); long-form words the model swapped
  ("RAM resistant (ReRAM)") are the long form too. A noun the original sets after an abbreviation that names its kind
  ("arkitekturat NUMA") goes before it ("NUMA architectures"). Two abbreviations joined by a preposition ("NUMA në
  HPC") are two names, not one, so the preposition is translated. A word the model writes twice running is written
  once where the original repeats no word of substance (`trNoRepeats`).
- **Contents entries worded as their headings** (`trTitles`, `trTitleOut`). An entry is matched to its heading by its
  words (and, where the original spells a word two ways, by its section number and most of its words); each such title
  is translated once, as the heading with its number and alone (a third time, as a sentence, only to vote on its
  words), and the one with fewer words that neither the other translations nor the document use, then more word
  pairs they use, is set in both places.
- **Spelling** (`trSpellStart`, `trSpellParas`, `trSpellChoice`, `src/spell-worker.js`; `electron/spell-files.js`).
  A copy's words are checked against a Hunspell dictionary of its language: one of wooorm's dictionaries, pinned in
  `electron/spell-dictionaries.json` by its npm tarball's path, size and SHA-256 and by its `.aff`'s and `.dic`'s,
  downloaded by `translation.js` from the npm registry (exact paths only, same session, checks and atomic folder as the
  models) with the language's model and under the same question, or on its own the first time a copy is made in a
  language whose model is already there. The tarball is unpacked in memory (gzip capped at the pinned sizes, a strict
  tar reader) and only the `.aff`, `.dic` and licence are kept in `translation-models/dict-<lang>`, read back and
  checked again on each use. The page hands them to a worker running nspell (bundled by `scripts/vendor.mjs` with no
  eval), which answers per word: known, a known word with a common prefix or ending or in its British spelling
  (left alone), or unknown with its suggestions and the words a letter missing, a letter doubled or two letters
  missing away; each request is ended, worker and all, when its answer is late (a dictionary's patterns, from
  outside, could hang it). Not checked: words the original has anywhere, names, abbreviations, codes, addresses. An
  unknown word is fixed only when the fix is plain (one candidate a letter away, the document's own word where there
  are several, never next to another unknown word) and the document supports it: every page is translated first, and
  the fix, or another form of it, must be a word the translation uses elsewhere or the original has. Otherwise its
  sentence is translated again, alone and clause by clause, and a wording with no unknown word and every name kept
  replaces it; what is left is listed in the summary by page ("Words to check"), with an unsupported fix as a
  suggestion ("Decorement (maybe: Decrement?)"), found again in the saved copy, and highlighted there with a note if the Translate
  panel's "Highlight words to check in the copy" is on. A language with no dictionary, a dictionary not downloaded,
  or one that knows too few of the words (another script) means no check, and the summary says why.
- **Documents set by a word processor.** Figures float as LaTeX places them only in documents TeX made (the producer
  says so); in others a figure keeps its place in the reading order, and moves to the next page with the heading
  above it when it does not fit. A paragraph's alignment is decided for the whole paragraph, across a page or column
  break (`trJoinParas`): lines that all fill the measure are justified, never centred; centred needs a visibly
  shorter line on the axis. The space between paragraphs, after headings, captions and figures is learned from the
  document (`trLearnGaps`) and used where the copy brings two elements together that the original had apart. A
  paragraph or a block already in the new language (an English bibliography in an Albanian thesis) is kept as it
  is drawn, glyphs and fonts; so is a block whose translation comes back as it was (a university's name on a cover).
  Page numbers, arabic or roman, are never translated and are counted again in their own kind. A bullet or other
  sign that labels a list item is drawn with its own glyph. A word, the citation set against it and the stop after
  it are one unbreakable group. A contents entry that wraps is one entry: its title goes on under itself, at the
  rows' pitch, with its page number on its last line, and the rows below move only if it needs an extra line. A name
  the document capitalises only once or twice, or in title-case lines, is no name; a place name the model writes in
  the new language's spelling is kept.

## Edit text, as a word processor

Edit text opens the paragraph that was clicked, read with the translated copy's engine (`tePage`: `trItems`,
`trLines`, `trElements`), or the clicked line when the paragraph has formulas or shares its runs with other words, or
when words stand far apart on a line (`teParagraphAt`). The edit keeps the paragraph's shape: alignment (a line alone
is centred or set right when other lines of the page share its middle or its end), left and right edges, first-line
or hanging indent, tab stops of its first line, pitch, the first baseline, and the room below it (down to the next
text or graphic). Its words keep their looks (font, size, colour, character spacing, horizontal scaling): the editor
holds them as spans, and Ctrl+B/I/U do nothing there. `teLayout2` sets the text again: greedy wrapping at the
paragraph's width (centred: around the same axis, as wide as the column allows; right: to the same right edge;
justified: the spare room in the spaces, the last line ragged), from the first baseline down at the same pitch.
Fonts (`teFaceFor`, `teLoadFaces`): the PDF's own font when every character typed has a code in its ToUnicode map
(or WinAnsi encoding) that the page already draws with it (so the subset has the glyph); else the same font
installed, by PostScript or full name (`translation.font` with `truetype: true`, a CFF font converted by
`cff2ttf.js`); else a stand-in (`trStandIns`); a standard font only when none can draw the text. Saving
(`drawEditedText2`) draws each word at its place: the own font by reference to its dictionary (found again through
the runs taken out), an installed one embedded once per file as a Type 0 font (Identity-H, TrueType outlines with
the unused glyphs emptied, widths and a ToUnicode map: `teEmbedFonts`, `teSubsetGlyphs`). Text is never made
smaller by itself: when it runs past the room below, the editor and the frame show it in red, a question offers
Shrink to fit (`teShrinkFit`: the largest size, in hundredths, that fits) or keeping its size, and the selection bar
offers Shrink to fit until then. Each change is one history step, so Undo restores the exact layout. Recognised lines
of scanned pages keep the line-by-line editing in a standard font.

## Encrypted PDFs that open

A PDF can open without a password and still be encrypted with the standard security handler, with an owner
password and permissions that forbid changes or copying (Word's export can do this). pdf.js reads it; pdf-lib cannot.
`src/app.js` ("PDFs encrypted with the standard security handler") decrypts it in memory for pdf-lib, with the
empty open password or the one typed to open it (`loadPdf` keeps it with the open document, and nowhere else):

- **Reading** (`pdfDecrypt`). pdf-lib parses the file twice, its parser instance patched. The first pass reads the
  trailer and `/Encrypt` and sets the object streams aside; the file key is derived (revisions 2 to 4: MD5 and RC4,
  written here since Web Crypto has neither, with algorithms 2, 6 and 7, the password tried as the open and as the
  permissions password; revisions 5 and 6: SHA-256 and algorithm 2.B with AES-256 from Web Crypto); the object
  streams are decrypted, and the second pass reads them. Then the strings and streams of the objects that stood in
  the file on their own are decrypted in place, with per-object keys (and "sAlT" for AES-128), except the `/Encrypt`
  dictionary, cross-reference streams, streams under an Identity crypt filter, metadata when `/EncryptMetadata` is
  false, and signatures' `/Contents`. AES data whose padding is wrong is read whole rather than refused.
- **Asking** (`mayRewrite`). Before the first change to such a file whose `/P` forbids changes (or copying text,
  for a translated copy), the person is asked once for that open document: "The author of this PDF marked it “no
  changes”. It opens without a password, so Morax can work on it — continue only if it’s yours or you have
  permission to change it." Cancel changes nothing (`Declined`, which no toast reports). Every path that rewrites the
  file goes through it: Edit text (`libDocOf`), saving drawings, signatures and page changes, the tools that build a
  new file from it (`buildPdf({ forLib })`), and translated copies.
- **Saving the original** (`buildPdf({ keepProtection })`, `pdfReencrypt`) encrypts it again with the same file
  key, a copy of the same `/Encrypt` dictionary and the same `/ID`, so its passwords and permissions stand exactly
  as they were; the result is decrypted again as a check before it is written. Unchanged, the file is saved as it
  came. Translated copies and the tools' new files are new documents, not encrypted.
- **Refused**: other security handlers (certificates), unknown versions, and files no password Morax has opens,
  each with its own message.
- **Tests.** `89-encrypted` opens files encrypted by qpdf (`fixtures.mjs`: revision 2 RC4 40-bit, 3 RC4 128-bit,
  4 AES-128 with object streams, 6 AES-256, one with an open password, one with metadata in the clear, one that
  permits everything), and checks the question (once, Cancel changing nothing, none when changes are permitted),
  Edit text and a drawing saved, `qpdf --show-encryption` identical before and after, `qpdf --check`, the edit
  read back by pdftotext, and a translated copy of a French page made without encryption.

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
"PDF Document" ProgID's `ShellEx\{e357fccd-…}` key, so it is used only while Morax is the PDF app, and removes it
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

`installer/linux/morax.thumbnailer` is a freedesktop thumbnailer for `application/pdf`: `pdftoppm` renders page
1 at the requested size. GNOME runs thumbnailers under bubblewrap with only `/usr` visible, so the few lines of shell
are inline in the `Exec` line (a script under `/opt` or the home folder would not be found); `TryExec=pdftoppm`
skips it where poppler-utils is missing. The `.deb` ships it in `/usr/share/thumbnailers` (an `fpm` mapping in
`electron-builder.yml`) and recommends `poppler-utils`; install.sh copies it to `~/.local/share/thumbnailers` or
`/usr/local/share/thumbnailers` for AppImage installs and removes it on uninstall.
