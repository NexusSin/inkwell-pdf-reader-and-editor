# Licence texts of components without one in `node_modules`

The license texts of components that are compiled into the WebAssembly and JavaScript bundles Inkwell ships, or into its
installers, whose npm packages do not carry them. Each is the upstream project's own file, unmodified:

| File | Component | Source |
|---|---|---|
| `adobe-core14-afm-MustRead.html` | Adobe's Core 14 AFM files, whose metrics pdf-lib's standard fonts are made from | chbrown/afm (`vendor/Adobe/Core14`), Adobe's own `MustRead.html` |
| `openjpeg-LICENSE.txt` | OpenJPEG (in pdf.js's worker) | uclouvain/openjpeg |
| `leptonica-LICENSE.txt`, `libjpeg-README.ijg.txt`, `libtiff-LICENSE.txt`, `libwebp-COPYING.txt`, `libwebp-PATENTS.txt`, `libpng-LICENSE.txt`, `zlib-LICENSE.txt` | Leptonica and the image libraries in tesseract.js-core's `.wasm` | DanBloomberg/leptonica; libjpeg-turbo/libjpeg-turbo (`README.ijg`, the Independent JPEG Group's terms); libtiff; webmproject/libwebp; pnggroup/libpng; madler/zlib |
| `protobuf-LICENSE.txt` | protobuf-lite (in Bergamot's `.wasm`) | protocolbuffers/protobuf |
| `squashfuse-LICENSE.txt`, `xz-liblzma-COPYING.txt` | squashfuse and liblzma (in the AppImage runtime) | vasi/squashfuse; tukaani-project/xz 5.2.5 |
| `lucide-LICENSE.txt` | Lucide icons (undo-2, redo-2 in `src/index.html`) | lucide-icons/lucide |

The Apache License 2.0 (abseil, idb-keyval, wasm-feature-detect, tslib as bundled in pdf-lib), the LGPL 2.1 (the NSIS
plug-ins StdUtils and nsis7z) and the MPL 2.0 (Bergamot and the translation models) are in `licenses/` one level up.
