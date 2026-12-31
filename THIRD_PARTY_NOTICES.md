# Third-party notices

Inkwell PDF is released under the MIT License (see `LICENSE`). It includes the software and fonts below, each
under its own license. In the desktop app this file, `LICENSE` and the `licenses/` folder are installed next to the
program, and the app shows this file under About Inkwell PDF, Open-source licences. The license texts of the
components also travel inside `resources/app.asar` (under `src/vendor/`, next to the files they cover), and
Electron's and Chromium's licenses sit next to the program file. License texts that no npm package carries are in
`licenses/third-party/` (see its `README.md`).

## In every edition (the page in `src/`)

| Component | Version | License | Copyright | License text |
|---|---|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | 4.10.38 | Apache-2.0 | Mozilla Foundation and contributors | `src/vendor/pdfjs/LICENSE` |
| PDF.js CMaps | (with PDF.js) | BSD-3-Clause | 1990-2009 Adobe Systems Incorporated | `src/vendor/pdfjs/cmaps/LICENSE` |
| PDF.js standard fonts: Foxit fonts | (with PDF.js) | BSD-3-Clause | 2014 PDFium Authors | `src/vendor/pdfjs/standard_fonts/LICENSE_FOXIT` |
| PDF.js standard fonts: Liberation Sans | (with PDF.js) | SIL Open Font License 1.1 | 2010 Google Corporation; 2012 Red Hat, Inc. | `src/vendor/pdfjs/standard_fonts/LICENSE_LIBERATION` |
| [OpenJPEG](https://github.com/uclouvain/openjpeg) (compiled into `pdf.worker.min.mjs`, for JPEG 2000 images) | as built into PDF.js 4.10.38 | BSD-2-Clause | Université catholique de Louvain (UCL), Belgium, and the OpenJPEG contributors | `src/vendor/pdfjs/LICENSE.openjpeg` |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | 1.17.1 | MIT | 2019 Andrew Dillon | `src/vendor/pdf-lib/LICENSE.md` |
| [pako](https://github.com/nodeca/pako) (bundled in pdf-lib) | 1.0.11 | MIT and Zlib | 2014-2017 Vitaly Puzrin and Andrei Tuputcyn; zlib by Jean-loup Gailly and Mark Adler | `src/vendor/pdf-lib/LICENSE.pako` |
| [@pdf-lib/upng](https://github.com/Hopding/upng) (bundled in pdf-lib) | 1.0.1 | MIT | 2017 Photopea | `src/vendor/pdf-lib/LICENSE.upng` |
| [@pdf-lib/standard-fonts](https://github.com/Hopding/standard-fonts) (bundled in pdf-lib), a fork of [chbrown/afm](https://github.com/chbrown/afm) (MIT, Christopher Brown) | 1.0.0 | MIT | 2018 Andrew Dillon; 2015-2018 Christopher Brown | `src/vendor/pdf-lib/LICENSE.standard-fonts.md` |
| Adobe Core 14 AFM font metrics (the data in @pdf-lib/standard-fonts) | Core 14 AFM files | Adobe's AFM terms (use, copy and distribute for any purpose, notices kept) | 1985-1997 Adobe Systems Incorporated | `src/vendor/pdf-lib/MustRead.adobe-afm.html` (also `licenses/third-party/adobe-core14-afm-MustRead.html`) |
| [tslib](https://github.com/microsoft/tslib) (its helpers, bundled in pdf-lib, under the banner that gives them the Apache License) | as bundled in pdf-lib 1.17.1 | Apache-2.0 | Microsoft Corporation | `src/vendor/pdf-lib/LICENSE.tslib` (also `licenses/Apache-2.0.txt`) |
| Instrument Sans (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2022 The Instrument Sans Project Authors | `src/vendor/fonts/instrument-sans/LICENSE` |
| Instrument Serif (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2022 The Instrument Serif Project Authors | `src/vendor/fonts/instrument-serif/LICENSE` |
| Caveat (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2014 The Caveat Project Authors | `src/vendor/fonts/caveat/LICENSE` |
| Homemade Apple (font, via @fontsource) | 5.3.1 | Apache-2.0 | 2010 Font Diner, Inc. | `src/vendor/fonts/homemade-apple/LICENSE` |
| Mrs Saint Delafield (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2004 Alejandro Paul | `src/vendor/fonts/mrs-saint-delafield/LICENSE` |
| Great Vibes (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2010 The Great Vibes Pro Project Authors | `src/vendor/fonts/great-vibes/LICENSE` |
| Sacramento (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 (Reserved Font Name "Sacramento") | 2012 Brian J. Bonislawsky DBA Astigmatic (AOETI) | `src/vendor/fonts/sacramento/LICENSE` |
| Allura (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2010 The Allura Project Authors | `src/vendor/fonts/allura/LICENSE` |
| Pinyon Script (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2022 The PinyonScript Project Authors | `src/vendor/fonts/pinyon-script/LICENSE` |
| Alex Brush (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2011 The Alex Brush Project Authors | `src/vendor/fonts/alex-brush/LICENSE` |
| Herr Von Muellerhoff (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 (Reserved Font Name "Herr Von Mullerhoff") | 2004 Alejandro Paul | `src/vendor/fonts/herr-von-muellerhoff/LICENSE` |
| La Belle Aurore (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2010 Kimberly Geswein | `src/vendor/fonts/la-belle-aurore/LICENSE` |
| Dancing Script (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 (Reserved Font Name "Dancing Script") | 2016 The Dancing Script Project Authors | `src/vendor/fonts/dancing-script/LICENSE` |
| Cedarville Cursive (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 | 2010 Kimberly Geswein | `src/vendor/fonts/cedarville-cursive/LICENSE` |
| Monsieur La Doulaise (font, via @fontsource) | 5.3.1 | SIL Open Font License 1.1 (Reserved Font Name "MonsieurLaDoulaise") | 2006 Alejandro Paul | `src/vendor/fonts/monsieur-la-doulaise/LICENSE` |
| [Lucide](https://lucide.dev) icons `undo-2` and `redo-2` (their paths, copied into `src/index.html`) | as published by lucide-icons/lucide | ISC | Lucide Icons and Contributors | `licenses/third-party/lucide-LICENSE.txt` |

`src/vendor/` is generated by `scripts/vendor.mjs` from these packages in `node_modules`, so the license files
are the ones each package ships, and, where a package ships none, the copies in `licenses/`.

## Text recognition (the desktop app; not in the web edition)

These are copied into `src/vendor/tesseract` by `scripts/vendor.mjs`, next to their license texts and a `NOTICE` file.

| Component | Version | License | Copyright | License text |
|---|---|---|---|---|
| [tesseract.js](https://github.com/naptha/tesseract.js) | 7.0.0 | Apache-2.0 | the tesseract.js authors (naptha, jeromewu) | `src/vendor/tesseract/LICENSE.tesseract.js` |
| buffer, ieee754, regenerator-runtime, zlib.js, bmp-js, idb-keyval, wasm-feature-detect (bundled in tesseract.js's `worker.min.js` and `tesseract.esm.min.js`) | as bundled in tesseract.js 7.0.0 | MIT (buffer, Feross Aboukhadijeh); BSD-3-Clause (ieee754, Feross Aboukhadijeh); MIT (regenerator-runtime, Facebook, Inc.); MIT (zlib.js, imaya); MIT (bmp-js, shaozilee); Apache-2.0 (idb-keyval, Jake Archibald); Apache-2.0 (wasm-feature-detect, Google) | their authors | `src/vendor/tesseract/worker.min.js.LICENSE.txt`, `src/vendor/tesseract/tesseract.min.js.LICENSE.txt` (the bundles' own notices); `licenses/Apache-2.0.txt` |
| [tesseract.js-core](https://github.com/naptha/tesseract.js-core) (Tesseract OCR in WebAssembly) | 7.0.0 | Apache-2.0 | antimatter15, jeromewu; Tesseract: Google and the Tesseract contributors | `src/vendor/tesseract/LICENSE.tesseract.js-core` |
| [Leptonica](http://www.leptonica.org/) (compiled into the core's `.wasm`) | as built into tesseract.js-core 7.0.0 | BSD-2-Clause | 2001-2020 Leptonica | `src/vendor/tesseract/LICENSE.leptonica` |
| libjpeg, the Independent JPEG Group's JPEG software (compiled into the core's `.wasm`) | as built into tesseract.js-core 7.0.0 | IJG License | 1991-2020 Thomas G. Lane, Guido Vollbeding | `src/vendor/tesseract/README.ijg` |
| [libtiff](https://libtiff.gitlab.io/libtiff/) (compiled into the core's `.wasm`) | as built into tesseract.js-core 7.0.0 | libtiff License | 1988-1997 Sam Leffler; 1991-1997 Silicon Graphics, Inc. | `src/vendor/tesseract/LICENSE.libtiff` |
| [libwebp](https://chromium.googlesource.com/webm/libwebp) (compiled into the core's `.wasm`) | as built into tesseract.js-core 7.0.0 | BSD-3-Clause, with Google's patent grant | 2010 Google Inc. | `src/vendor/tesseract/COPYING.libwebp`, `src/vendor/tesseract/PATENTS.libwebp` |
| [libpng](http://www.libpng.org/pub/png/libpng.html) (compiled into the core's `.wasm`) | as built into tesseract.js-core 7.0.0 | libpng License (PNG Reference Library License version 2) | 1995-2024 the libpng authors and contributors | `src/vendor/tesseract/LICENSE.libpng` |
| [zlib](https://zlib.net/) (compiled into the core's `.wasm`) | as built into tesseract.js-core 7.0.0 | Zlib | 1995-2024 Jean-loup Gailly and Mark Adler | `src/vendor/tesseract/LICENSE.zlib` |
| Tesseract language data, [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) integer models (eng, fra, deu, spa, ita, chi_sim, rus) via [@tesseract.js-data](https://github.com/naptha/tessdata) | 1.0.0 (tessdata 4.0.0) | Apache-2.0 (the data); MIT (the packaging) | Google and the Tesseract contributors | `src/vendor/tesseract/NOTICE` |

**This software is based in part on the work of the Independent JPEG Group.**

## Translation (the desktop app; not in the web edition)

The engine is copied into `src/vendor/bergamot` by `scripts/vendor.mjs`, next to its license and a `NOTICE` file. The
language models are not part of Inkwell: the desktop app downloads each one from Mozilla the first time it is needed,
if the person agrees, and keeps it in its own folder (`translation-models` in the app's user data).

| Component | Version | License | Copyright | License text |
|---|---|---|---|---|
| [bergamot-translator](https://github.com/mozilla/translations) (`bergamot-translator.js` and `bergamot-translator.wasm`, the engine of Firefox Translations, as Firefox ships it) | v0.6.0 (Firefox's copy at commit `48d55cf7ec80093903e2ef7f58b61a84a22ef716`; the `.wasm` built from mozilla/translations `1de4a085d3a7afb625c51a60aabb5ad298e4059f`) | MPL-2.0 | Mozilla Foundation and contributors | `src/vendor/bergamot/LICENSE` (also `licenses/MPL-2.0.txt`) |
| [Marian NMT](https://github.com/marian-nmt/marian-dev) (compiled into the `.wasm`) | as built into bergamot-translator v0.6.0 | MIT | 2016 Marcin Junczys-Dowmunt, the University of Edinburgh, Adam Mickiewicz University | `src/vendor/bergamot/NOTICE` |
| [SentencePiece](https://github.com/google/sentencepiece), [ssplit-cpp](https://github.com/browsermt/ssplit-cpp) (compiled into the `.wasm`) | as built into bergamot-translator v0.6.0 | Apache-2.0 | Google; the Bergamot project | `src/vendor/bergamot/NOTICE` |
| [protobuf-lite](https://github.com/protocolbuffers/protobuf) (compiled into the `.wasm`) | as built into bergamot-translator v0.6.0 | BSD-3-Clause | 2008 Google Inc. | `src/vendor/bergamot/LICENSE.protobuf` (also `licenses/third-party/protobuf-LICENSE.txt`) |
| [abseil](https://github.com/abseil/abseil-cpp) (compiled into the `.wasm`) | as built into bergamot-translator v0.6.0 | Apache-2.0 | The Abseil Authors (Google) | `src/vendor/bergamot/LICENSE.apache-2.0` (also `licenses/Apache-2.0.txt`) |
| intgemm, yaml-cpp, spdlog, CLI11, zlib, the Emscripten runtime (compiled into the `.wasm`) | as built into bergamot-translator v0.6.0 | MIT; MIT; MIT; BSD-3-Clause; zlib; MIT | their authors | `src/vendor/bergamot/NOTICE` |
| [Firefox Translations models](https://github.com/mozilla/firefox-translations-models) (downloaded when first needed, never bundled; listed in `electron/translation-models.json`) | Remote Settings `translations-models-v2`, versions 3.0 and 3.1 | MPL-2.0 | Mozilla Foundation and contributors | `licenses/MPL-2.0.txt` |

The engine and the models are covered by the Mozilla Public License 2.0, a file-level copyleft license. Inkwell uses
them unmodified, and Inkwell's own code stays under the MIT License. Their source code: the engine's `.wasm` at
<https://github.com/mozilla/translations/tree/1de4a085d3a7afb625c51a60aabb5ad298e4059f>, its JavaScript at
<https://github.com/mozilla-firefox/firefox/tree/48d55cf7ec80093903e2ef7f58b61a84a22ef716>
(`toolkit/components/translations/bergamot-translator`), the models at <https://github.com/mozilla/firefox-translations-models>.

## Spelling check of translated copies (the desktop app)

A translated copy's words are checked against a Hunspell dictionary of its language by
[nspell](https://github.com/wooorm/nspell), which `scripts/vendor.mjs` puts together into `src/vendor/nspell/nspell.js`
next to its license.

| Component | Version | License | Copyright | License text |
|---|---|---|---|---|
| [nspell](https://github.com/wooorm/nspell) | 2.1.5 | MIT | Titus Wormer | `src/vendor/nspell/LICENSE` |

The dictionaries are not part of Inkwell: the desktop app downloads a language's dictionary from the npm registry with
that language's translation model (or on its own, when the model is already there), if the person agrees, and keeps it
with the models (`translation-models/dict-<language>` in the app's user data), together with its own license file
(`license.txt`, where the package has one). They are the Hunspell dictionaries collected by Titus Wormer in
<https://github.com/wooorm/dictionaries>, each pinned by version and SHA-256 in `electron/spell-dictionaries.json`, used
unmodified as data. Each keeps its own license; those under the GPL or AGPL are never bundled with Inkwell, whose own
code stays under the MIT License.

| Dictionary (npm package) | Version | License | Download | On disk |
|---|---|---|---|---|
| Belarusian (`dictionary-be`) | 1.0.0 | CC-BY-SA-3.0 | 0.35 MB | 1.7 MB |
| Bulgarian (`dictionary-bg`) | 2.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 0.29 MB | 1.5 MB |
| Bosnian (`dictionary-bs`) | 1.0.2 | LGPL-3.0 | 0.34 MB | 1.5 MB |
| Catalan (`dictionary-ca`) | 3.0.0 | GPL-2.0 OR LGPL-2.1 | 0.71 MB | 2.8 MB |
| Czech (`dictionary-cs`) | 4.0.0 | GPL-2.0 | 0.89 MB | 3.6 MB |
| Danish (`dictionary-da`) | 6.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 0.84 MB | 3.6 MB |
| German (`dictionary-de`) | 3.0.0 | GPL-2.0 OR GPL-3.0 | 0.33 MB | 1.1 MB |
| Greek (`dictionary-el`) | 4.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 2.45 MB | 18.5 MB |
| English (`dictionary-en`) | 4.0.0 | MIT AND BSD | 0.19 MB | 0.5 MB |
| Spanish (`dictionary-es`) | 4.0.0 | GPL-3.0 OR LGPL-3.0 OR MPL-1.1 | 0.23 MB | 0.8 MB |
| Estonian (`dictionary-et`) | 2.0.0 | LGPL-2.1 | 0.83 MB | 4.5 MB |
| Basque (`dictionary-eu`) | 4.0.0 | GPL-2.0 | 0.81 MB | 4.8 MB |
| Persian (`dictionary-fa`) | 2.0.0 | Apache-2.0 | 0.35 MB | 2.5 MB |
| French (`dictionary-fr`) | 3.0.0 | MPL-2.0 | 0.33 MB | 1.4 MB |
| Galician (`dictionary-gl`) | 3.0.0 | GPL-3.0 | 1.67 MB | 9.3 MB |
| Hebrew (`dictionary-he`) | 2.0.0 | AGPL-3.0 | 0.88 MB | 5.5 MB |
| Croatian (`dictionary-hr`) | 2.0.0 | LGPL-2.1 OR SISSL | 0.22 MB | 0.8 MB |
| Hungarian (`dictionary-hu`) | 3.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 0.60 MB | 3.7 MB |
| Icelandic (`dictionary-is`) | 2.0.0 | CC-BY-SA-3.0 | 0.67 MB | 2.6 MB |
| Italian (`dictionary-it`) | 2.0.0 | GPL-3.0 | 0.36 MB | 1.3 MB |
| Korean (`dictionary-ko`) | 2.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 0.81 MB | 13.3 MB |
| Lithuanian (`dictionary-lt`) | 2.0.0 | BSD-3-Clause | 0.32 MB | 1.2 MB |
| Latvian (`dictionary-lv`) | 2.0.0 | LGPL-2.1 | 0.34 MB | 1.9 MB |
| Norwegian Bokmål (`dictionary-nb`) | 3.0.0 | GPL-2.0 | 1.33 MB | 5.1 MB |
| Dutch (`dictionary-nl`) | 2.0.0 | BSD-3-Clause OR CC-BY-3.0 | 0.80 MB | 2.4 MB |
| Polish (`dictionary-pl`) | 2.0.0 | GPL-3.0 OR LGPL-3.0 OR MPL-2.0 | 1.10 MB | 4.7 MB |
| Portuguese (`dictionary-pt`) | 4.0.0 | LGPL-3.0 OR MPL-2.0 | 1.32 MB | 5.2 MB |
| Romanian (`dictionary-ro`) | 3.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 0.57 MB | 2.2 MB |
| Russian (`dictionary-ru`) | 3.0.0 | BSD-3-Clause | 0.58 MB | 3.4 MB |
| Slovak (`dictionary-sk`) | 2.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 | 0.84 MB | 3.4 MB |
| Slovenian (`dictionary-sl`) | 3.0.0 | GPL-3.0 OR LGPL-2.1 | 1.13 MB | 3.0 MB |
| Serbian (`dictionary-sr`) | 4.0.0 | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 OR CC-BY-SA-3.0 | 0.75 MB | 4.2 MB |
| Swedish (`dictionary-sv`) | 4.0.0 | LGPL-3.0 | 0.71 MB | 2.3 MB |
| Turkish (`dictionary-tr`) | 2.0.0 | MIT | 2.18 MB | 8.9 MB |
| Ukrainian (`dictionary-uk`) | 4.0.0 | GPL-3.0 | 1.43 MB | 8.3 MB |
| Vietnamese (`dictionary-vi`) | 3.0.0 | GPL-2.0 | 0.02 MB | 0.0 MB |

## In the desktop app (Linux and Windows)

| Component | Version | License | License text |
|---|---|---|---|
| [Electron](https://www.electronjs.org/) | 45.5.0 | MIT | `LICENSE.electron.txt`, next to the program file |
| Chromium (part of Electron) | as shipped with Electron 45.5.0 | BSD-3-Clause and the licenses of its components | `LICENSES.chromium.html`, next to the program file |
| Node.js (part of Electron) | as shipped with Electron 45.5.0 | MIT and the licenses of its components | included in `LICENSES.chromium.html` |

## In the installers

| Component | Used in | License |
|---|---|---|
| [electron-builder](https://www.electron.build/) 26.18.0, including its AppImage `AppRun` script and NSIS templates | the AppImage, the .deb, the Windows installer | MIT |
| AppImage type 2 runtime ([AppImageKit](https://github.com/AppImage/AppImageKit)), with [squashfuse](https://github.com/vasi/squashfuse) and liblzma ([XZ Utils](https://tukaani.org/xz/)) compiled in | the AppImage | MIT (the runtime); BSD-2-Clause (squashfuse, `licenses/third-party/squashfuse-LICENSE.txt`); public domain (liblzma, `licenses/third-party/xz-liblzma-COPYING.txt`) |
| [NSIS](https://nsis.sourceforge.io/) 3 | the Windows installer | zlib/libpng license, with the exceptions NSIS's own `COPYING` lists |
| NSIS plug-ins: UAC | the Windows installer | zlib/libpng license |
| NSIS plug-ins: [StdUtils](https://github.com/lordmulder/stdutils), [nsis7z](https://nsis.sourceforge.io/Nsis7z_plug-in) (7-Zip's extraction) | the Windows installer | LGPL-2.1 (`licenses/LGPL-2.1.txt`); nsis7z is built on 7-Zip's LGPL code |

The build tools themselves (electron-builder and the e2e test harness) are not part of what gets installed.
