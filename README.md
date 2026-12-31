# Inkwell PDF

Inkwell PDF is a free desktop app for Linux and Windows that reads, fills in, marks up and signs PDF files. It is
modelled on the free tools of traditional PDF readers. Everything runs on your computer.

![Inkwell PDF: a loan agreement filled in, signed, stamped and commented, with the comments list open](docs/images/overview.png)

## What it does

- **Comments as standard PDF annotations.** Notes, highlights, shapes, text boxes, drawings and stamps are saved
  with their author, dates and replies, so Reader and other PDF apps can show and answer them.
- **Edit text.** Change a paragraph of the document's own text as in a word processor: the old words are removed from
  the page and the new ones are set again the way the paragraph was, centred, set to the right, justified or from its
  indents, at the same size and colour, in the document's own fonts (or the same font installed on the computer).
  Longer text wraps within the paragraph and is never made smaller unless you choose Shrink to fit. This works
  on pages pulled in from another PDF too, such as a LaTeX cover page. Scanned pages can be edited too, after their
  text is recognised on your computer.

  ![Edit text: every editable line is outlined, and the invoice total is being changed in place](docs/images/edit-text.png)

- **Fill & Sign.** Fill in form fields, add text anywhere, tick and cross marks, initials and dates. Draw, type (in
  thirteen handwriting styles) or import a signature; Sign offers the ones you kept straight away. Make your own
  stamps, pick any colour, and size anything you place with its handles.
- **Page tools.** Rotate, delete, reorder and insert pages, or insert pages from another PDF. Whiteout covers
  content, and a flattened copy turns comments and form fields into part of the pages.
- **Viewing.** Single page, scrolling, two-up and cover-page layouts, zoom and fit modes, full screen, a read mode,
  bookmarks, attachments, layers, find, and a dark theme. A high-contrast option replaces page colours.
- **Read aloud.** Reads the current page or the rest of the document. English is read in a natural voice that
  comes with the app; other languages use the voices your system provides.
- **Translate.** A panel beside the pages shows the current page in another language and follows you through the
  document; it can also translate the whole document, a selection, or save the translation as a text file. It works
  offline, on your computer, with the Firefox Translations models from Mozilla: 57 languages to and from English
  (Spanish, French, German, Chinese, Japanese, Arabic, Hindi and many more), and between any two of them through
  English. Each language is a one-time download of about 13 to 46 MB for each direction, made only when you first need
  it and only if you agree. The PDF itself is not changed.
- **Translated copies.** Save translated copy writes a new PDF in the chosen language whose text keeps the original's
  fonts, sizes, colours, bold and italic words, alignment, indents and line spacing. Longer text flows on to new pages
  of the same size rather than being made smaller. Formulas, code, tables, figures, footnotes, links and bookmarks
  come along, names stay as written, and the summary names any font that had to be replaced, by what (a font of the
  same design or the same metrics), and which package would add a closer one. The fonts are embedded
  as real fonts, so the copy can be edited afterwards. Its spelling is checked against a dictionary of its language,
  downloaded with the language: plain misspellings the offline model makes are fixed, and the summary lists any word
  left to check (the Translate panel can also highlight them in the copy). A PDF that opens without a password but is marked “no changes”
  (as some exports to PDF do) can be edited and translated once you confirm it is yours; saving it keeps its
  protection as it was. Scanned pages are kept as they are and listed.
  Right-to-left languages and other scripts are set properly, and the text stays selectable and searchable.
- **Measuring.** Distance, perimeter and area, in mm, cm, in or pt, with a scale ratio you set.
- **Printing.** Print all pages, the current page or a range, with or without comments. The desktop app lists your
  printers and sends the job straight to the one you pick.
- **Pages as images.** Export pages as PNG or JPEG at 96, 150 or 300 dpi; several pages come as one ZIP.

The full comparison with a traditional PDF reader, including what is not included, is in [docs/FEATURES.md](docs/FEATURES.md).

## Install

Every release is on the [Releases page](https://github.com/NexusSin/inkwell-pdf-reader-and-editor/releases/latest).
All builds are 64-bit (x86_64).

**Windows 10 and 11.** Run `Inkwell-PDF-Setup.exe` and follow the setup wizard: Welcome, the license, just for you
or for everyone on the computer, the folder, and Finish. Once Inkwell is your PDF app, File Explorer shows each PDF
with a picture of its first page.

The installer is not code-signed yet, so SmartScreen may show "Windows protected your PC". Choose **More info**,
then **Run anyway**.

**Linux.** Use one of these:

- `Inkwell-PDF-Setup-x86_64.run`: the setup wizard with the app inside. Run it with `sh`:

  ```sh
  sh Inkwell-PDF-Setup-x86_64.run
  ```

  On a desktop it opens a setup window (Welcome, License, Options, Installing, Finished) where you choose just for
  you or everyone, whether Inkwell becomes your default PDF app, and a desktop shortcut. Without Python's GTK
  bindings it asks the same questions with dialog boxes or in the terminal.

- `inkwell-pdf_<version>_amd64.deb`: for Debian, Ubuntu, Linux Mint and Pop!_OS. Install it with apt:

  ```sh
  sudo apt install ./inkwell-pdf_<version>_amd64.deb
  ```

- `Inkwell-PDF-x86_64.AppImage`: for other distributions. Make it executable and start it:

  ```sh
  chmod +x Inkwell-PDF-x86_64.AppImage
  ```

File managers that use freedesktop thumbnailers (GNOME Files and its desktop, Nemo, Caja, Thunar) show each PDF with
a picture of its first page. The `.deb` and the wizard add a small thumbnailer for this; it uses `pdftoppm` from
`poppler-utils`, which the `.deb` recommends.

On Ubuntu 24.04 and later the app's sandbox needs an AppArmor profile. The `.deb` adds one, and so does the wizard
when it installs for everyone (`--system`); a directly started AppImage has none, so on these systems use the `.deb`
or the wizard. The wizard also explains how to install without `libfuse2`.

Check a download against `SHA256SUMS`, which is published with every release. The installers in this repository
check it for you. See [docs/INSTALL.md](docs/INSTALL.md) for every option, the PowerShell installer, uninstalling, and
the Ubuntu details.

## Updates

When a new version is out, Inkwell shows it a few seconds after it opens: the new version number, what changed, and
**Update now** or **Later**. **File > Check for Updates** asks at any time. Update now downloads the new version,
checks it against the release's `SHA256SUMS`, and installs it the way this copy was installed:

- Windows: the installer opens with its questions already answered, and starts the new version when it finishes.
- The `.deb`: your system asks for your own password, then apt installs the package. Inkwell never sees the password.
- The AppImage: the file is replaced, if you can change the folder it is in.

Inkwell then starts again. Documents with unsaved changes ask first, as when you close them; Cancel stops the update.
Other installs, such as the AppImage the wizard unpacks, link to the download page instead.

## Build from source

You need Node.js 22 and npm.

```sh
npm ci                  # installs the tools and fills src/vendor: pdf.js, pdf-lib, fonts, text recognition, the
                        # read-aloud voice model (107 MB from Hugging Face) and the translation engine (5 MB from
                        # Mozilla); INKWELL_MODEL_CACHE=dir keeps them across runs
npm start               # runs the app from the source folder
npm test                # end-to-end tests in headless Chrome (they also need qpdf: sudo apt install qpdf, and the
                        # French to English and English to French translation models from Mozilla, about 24 MB
                        # each, which they keep in the same cache)
npm run smoke           # starts the app hidden and checks the app:// protocol, CSP, bridge and save path; it also
                        # makes translated copies in French and Arabic (English to French and English to Arabic
                        # models, about 40 MB, into the same cache), and of the LaTeX papers in test/e2e/latex, and
                        # checks them with poppler-utils
npm run dist:linux      # writes the AppImage, the .deb and the .run file to dist/
npm run dist:win        # writes dist/Inkwell-PDF-Setup.exe (on Windows; Linux needs Wine for this)
npm run build:web       # writes dist-web/inkwell.html, a single-file web edition
```

`npm run dist` builds for the system you are on. On Ubuntu 24.04 and later, the development copy of Electron may
fail to start its sandbox from a normal terminal. In that case run the smoke test with
`npm run smoke -- --no-sandbox`.

The packaging settings are in [electron-builder.yml](electron-builder.yml). The release workflow is described in
[docs/INSTALL.md](docs/INSTALL.md#building-the-packages) and in `.github/workflows/release.yml`.

## Privacy and security

- Documents never leave the computer.
- When it opens, the desktop app asks GitHub whether there is a newer version of Inkwell. That request reads the
  public list of releases; nothing about you or your documents is sent. GitHub sees it like any visit to a website
  (your network address), and the request carries no cookies or account. To turn it off, clear **Preferences >
  Updates > Check for updates when Inkwell opens**; then Inkwell only asks when you choose **File > Check for
  Updates**. Updates are downloaded from GitHub only, over HTTPS, and are installed only if their checksum matches.
- Translation runs on your computer: the text you translate is never sent anywhere. The first time a language is
  needed, Inkwell asks before it downloads that language's model from Mozilla's server
  (`firefox-settings-attachments.cdn.mozilla.net`, the files Firefox uses). The request carries no cookies or account,
  and only the files Inkwell lists, with their checksums, are accepted. Downloaded languages are listed in
  **Preferences > Translation**, where each can be removed.
- Apart from that, the desktop app blocks all network access except opening `https:` links. Before any link opens in
  your browser, the app asks you first.
- The app runs its page in Chromium's renderer sandbox, with no Node.js access. A Content Security Policy blocks
  scripts and styles that do not come from the app itself. The page never sees file paths: it works with opaque
  file IDs that the main process hands out. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Publishing an update

Every installed copy offers a new version on its next start, as soon as its release is on GitHub:

1. Raise `version` in `package.json` (and `package-lock.json`, for example with `npm version 1.4.0 --no-git-tag-version`)
   and commit it.
2. Tag the commit with the same version and push the tag:

   ```sh
   git tag v1.4.0
   git push origin v1.4.0
   ```

3. The release workflow (`.github/workflows/release.yml`) checks that the tag matches `package.json`, builds the
   installers, writes `SHA256SUMS` and publishes the release, with notes listing the changes since the last one.

Inkwell compares version numbers, so a release only counts as an update when its tag is higher than the installed
version. Releases marked as drafts or pre-releases are not offered.

## Project layout

```
src/            the app: index.html, styles.css, app.js (one module), the voice and translation workers; vendor/ is
                generated by npm ci
electron/       main.js (main process), preload.js (desktop bridge), menu.js, protocol.js, updater.js, translation.js
                (translation models) with translation-models.json, typeset.js (translated copies' pages), fonts.js
                (installed fonts by name), smoke.js
build/          icons, installer pictures and the Windows installer script used by electron-builder
installer/      install wizards: linux/install.sh with its GTK window wizard.py and the PDF thumbnailer, and
                windows/install.ps1
native/         windows-thumbnails: the File Explorer thumbnail handler (C++/WinRT, built by the release workflow)
scripts/        vendor.mjs, kokoro-model.mjs, translation.mjs, build-web.mjs and make-linux-setup.sh
test/e2e/       headless-Chrome tests
docs/           FEATURES.md, INSTALL.md, ARCHITECTURE.md and screenshots
```

The architecture, including the three hosts the same web app runs in and the desktop bridge, is described in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

Inkwell PDF is released under the [MIT License](LICENSE). Copyright (c) 2026 NexusSin.

It includes PDF.js, pdf-lib and several fonts, each under its own license, plus Electron and Chromium in the desktop
app. The desktop app also includes the Kokoro voice and Tesseract text recognition (Apache-2.0), eSpeak NG, which
the voice uses to turn words into sounds, and Mozilla's Bergamot translation engine (Mozilla Public License 2.0). The
translation models it downloads are Mozilla's Firefox Translations models (Mozilla Public License 2.0). eSpeak NG is
licensed under the GNU General Public License, version 3; its license and where to get its source code are given in
the notices. Inkwell's own code stays under the MIT License.
The licenses and versions are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
