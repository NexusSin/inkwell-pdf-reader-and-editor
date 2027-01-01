# Morax

**A free PDF reader and editor for Linux and Windows.** Read, comment, fill in, sign, edit and translate PDF files.
Everything happens on your own computer, and your documents never leave it.

Morax is an independent app created and maintained by Fabio Dollaku.

![Morax with a document open, its comments listed on the right](docs/images/overview.png)

## What you can do

- **Read:**
  - page thumbnails, bookmarks, find, and several page layouts;
  - full screen, a read mode, and a dark theme.
- **Comment and mark up:** sticky notes, highlights, drawings, shapes, text boxes and stamps. They're saved as
  standard PDF comments, so other PDF apps can show them.
- **Fill in and sign:**
  - fill in forms, and add text, ticks, initials and dates;
  - draw, type or import your signature.
- **Edit the document's own text** as in a word processor. The new words keep the paragraph's font, size, colour and
  alignment.
- **Translate** documents into 57 languages, offline:
  - read a translation next to the page;
  - or save a translated copy of the whole PDF, with its original layout and fonts.
- **Page tools:**
  - combine, split, crop, rotate and reorder pages;
  - add page numbers, watermarks and headers;
  - redact, protect with a password, reduce the file size, and recognise the text of scanned pages.

Every feature is listed in [docs/FEATURES.md](docs/FEATURES.md).

## Download

Get the latest version from the **[Releases page](../../releases/latest)**. Pick the file for your system:

| Your system | File |
|---|---|
| Windows 10 or 11 | `Morax-Setup.exe` |
| Ubuntu, Debian, Linux Mint, Pop!_OS | `morax_<version>_amd64.deb`, or the setup file below |
| Any Linux | `Morax-Setup-x86_64.run` (a setup wizard with the app inside) |
| Any Linux, without installing | `Morax-x86_64.AppImage` |

All files are for 64-bit computers (x86_64).

## Install

### Windows

Double-click `Morax-Setup.exe` and follow the steps: choose whether to install just for you or for everyone, pick the
folder, and finish.

The installer isn't code-signed yet, so Windows may show **"Windows protected your PC"**. Click **More info**, then
**Run anyway**.

### Linux

**The setup wizard (easiest).** Open a terminal in your Downloads folder and run:

```sh
sh Morax-Setup-x86_64.run
```

A setup window asks:
- whether to install just for you or for everyone;
- whether Morax should become your default PDF app;
- whether to add a desktop shortcut.

**The .deb package** (Debian, Ubuntu, Mint, Pop!_OS):

```sh
sudo apt install ./morax_<version>_amd64.deb
```

**The AppImage** runs without installing: make it executable and start it.

```sh
chmod +x Morax-x86_64.AppImage
./Morax-x86_64.AppImage
```

On Ubuntu 24.04 and later, use the setup wizard or the .deb rather than the AppImage, because they set up the
security profile the app needs there.

More options, including installing without a window and the Ubuntu details, are in
[docs/INSTALL.md](docs/INSTALL.md).

### Checking your download

Each release has a `SHA256SUMS` file. To check that a download arrived complete, run this in the download folder
on Linux:

```sh
sha256sum --ignore-missing -c SHA256SUMS
```

On Windows, in PowerShell, compare the result of `(Get-FileHash .\Morax-Setup.exe).Hash` with the matching line in
`SHA256SUMS`.

## Getting started

1. **Open a PDF:** double-click it (if Morax is your PDF app), drag it onto the window, or use **File > Open**.
   Recent files are on the home screen.
2. **Use the toolbar** at the top for the everyday tools: Select, Hand, Note, Highlight, Draw, Shapes, Text box,
   Stamp, Edit text, Sign and more.
3. **Open All tools** (the button at the end of the toolbar) for the page tools, password protection, redaction,
   translation and the rest.
4. **Save** with Ctrl+S, or use **File > Save As** to keep the original untouched.

Press **?** in the app for the list of keyboard shortcuts.

### Signing a document

Click **Sign**, then draw your signature, type it (thirteen handwriting styles) or import an image of it. Click where
it should go, then drag its handles to size it. Morax can keep your signature on this computer, so it's ready next
time.

### Editing text

Click **Edit text** (or press E). Every line you can change gets an outline. Click a paragraph and type:
- the old words are removed from the page, and the new ones follow the paragraph's layout;
- longer text wraps inside the paragraph instead of shrinking;
- Ctrl+Z undoes an edit exactly.

### Translating

1. Open **All tools > Translate**, then choose the language you're translating from and the one you want.
2. The panel shows the current page translated and follows you as you read.
3. **Save translated copy…** writes a new PDF in that language with the original's look: the same fonts, sizes,
   alignment, figures, tables and links. Longer text flows onto extra pages instead of shrinking. When it's done, a
   summary lists anything worth checking, such as a font it had to replace or a word it couldn't spell-check.

The first time you use a language, Morax asks before downloading it: 13–46 MB per direction, plus a small
spelling dictionary. After that, translation works offline. Your downloaded languages are listed in
**Preferences > Translation**, where you can remove them.

If a PDF opens without a password but is marked "no changes" (some exports from word processors are), Morax asks
you to confirm the document is yours before it edits or translates it. Saving keeps the original's protection.

## Updates

A few seconds after it opens, Morax checks whether a newer version is out. If one is, it shows what changed and
offers **Update now** or **Later**. **File > Check for Updates** checks at any time.

Updates come only from this project's GitHub Releases. They are checked against the release's `SHA256SUMS` before
they're installed. To stop the automatic check, turn off **Preferences > Updates > Check for updates when Morax
opens**.

### Coming from Inkwell PDF

Morax was called Inkwell PDF up to version 1.4. If you have Inkwell PDF installed, its update notice installs Morax,
and your settings, saved signatures, stamps, recent files and translation languages come along. If Inkwell was your
default PDF app, Morax takes its place. On Linux, if the app doesn't start again by itself after the update, open
Morax from your applications menu. More details are in [docs/INSTALL.md](docs/INSTALL.md#coming-from-inkwell-pdf).

## Privacy

- **Your documents never leave your computer.** There's no account, no tracking and no data collection.
- **Morax connects to the internet in only three cases:**
  1. **The update check** asks GitHub for the list of releases.
  2. **A translation language** is downloaded from Mozilla's server, only after you agree.
  3. **Its spelling dictionary** is downloaded from the npm registry, also only after you agree.

  These requests carry no cookies and nothing about you or your documents. Like any download, the server can see
  your computer's IP address.
- **Web links** in a PDF ask before they open in your browser.

## Uninstall

- **Windows:** Settings > Apps > Installed apps > Morax > Uninstall.
- **Installed with the setup wizard:** run it again with `--uninstall`. It also restores your previous default PDF
  app.

  ```sh
  sh Morax-Setup-x86_64.run --uninstall
  ```

- **Installed as a .deb:**

  ```sh
  sudo apt remove morax
  ```

- **AppImage:** delete the file.

Your settings and saved signatures stay in `~/.config/Morax` (Linux) or `%APPDATA%\Morax` (Windows). Delete that
folder too if you want them gone.

## Problems and suggestions

Report bugs and ideas on the **[Issues page](../../issues)**. Please include the version, which **About
Morax** shows, and your system (for example, Ubuntu 24.04 or Windows 11).

Want to build Morax yourself or help develop it? See [docs/DEVELOPING.md](docs/DEVELOPING.md).

## License

Morax is free software, released under the [MIT License](LICENSE). © 2026 Fabio Dollaku.

It includes open-source components under their own licenses, such as PDF.js, pdf-lib, Tesseract and Electron, and
uses Mozilla's Bergamot translation engine and Firefox Translations models (Mozilla Public License 2.0), unmodified.
Every component, with its license, is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In the app,
**About Morax > Open-source licences** shows the same list.

Morax is an independent project. It is not affiliated with, endorsed by or sponsored by any other PDF software
maker, or by Mozilla. Mozilla and Firefox are trademarks of Mozilla.org in the U.S. and other countries. All other
trademarks belong to their owners. PDF is an open standard (ISO 32000).

The software is provided "as is", without warranty of any kind; see the [license](LICENSE).
