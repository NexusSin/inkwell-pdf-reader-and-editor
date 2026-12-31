#!/usr/bin/env bash
# Builds dist/Inkwell-PDF-Setup-x86_64.run: installer/linux/install.sh with the AppImage, the .deb and their
# SHA256SUMS packed behind it as a tar archive, plus the graphical wizard (wizard.py with its side panel, icon and
# the license it shows) and the PDF thumbnailer. Running the .run unpacks them into a temporary folder and starts
# the install wizard on those files, with no download. Runs at the end of `npm run dist:linux`.
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
dist="$root/dist"
version=$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$root/package.json" | head -n 1)
appimage="Inkwell-PDF-x86_64.AppImage"
deb="inkwell-pdf_${version}_amd64.deb"
out="$dist/Inkwell-PDF-Setup-x86_64.run"

[[ -n $version ]] || { echo "make-linux-setup: no version in package.json" >&2; exit 1; }
for f in "$dist/$appimage" "$dist/$deb" "$root/installer/linux/install.sh" "$root/installer/linux/wizard.py" \
  "$root/installer/linux/inkwell-pdf.thumbnailer" "$root/build/installer-sidebar.png" "$root/build/icons/128x128.png" \
  "$root/build/license.txt"; do
  [[ -f $f ]] || { echo "make-linux-setup: missing $f (run electron-builder --linux first)" >&2; exit 1; }
done

stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
(cd -- "$dist" && sha256sum -- "$appimage" "$deb") >"$stage/SHA256SUMS"
install -m 755 -- "$root/installer/linux/install.sh" "$stage/install.sh"
install -m 644 -- "$root/installer/linux/wizard.py" "$stage/wizard.py"
install -m 644 -- "$root/installer/linux/inkwell-pdf.thumbnailer" "$stage/inkwell-pdf.thumbnailer"
install -m 644 -- "$root/build/installer-sidebar.png" "$stage/installer-sidebar.png"
install -m 644 -- "$root/build/icons/128x128.png" "$stage/icon.png"
# (the license page: LICENSE and the note on third-party licenses, scripts/license-page.mjs)
install -m 644 -- "$root/build/license.txt" "$stage/LICENSE"

# The stub is plain sh. Everything after the marker line is the tar archive.
cat >"$stage/stub.sh" <<EOF
#!/bin/sh
# Inkwell PDF ${version} setup for Linux (x86_64).
# Run it with:  sh Inkwell-PDF-Setup-x86_64.run      (add --help to see the installer's options)
# It unpacks the installer and the app into a private temporary folder and starts the install wizard there.
set -eu
skip=\$(awk '/^__INKWELL_PAYLOAD__\$/ { print NR + 1; exit }' "\$0")
# \$TMPDIR only if it is yours and nobody else can write to it; otherwise /var/tmp (sticky, on disk).
base=/var/tmp
if [ -n "\${TMPDIR:-}" ] && [ -d "\$TMPDIR" ] && [ ! -L "\$TMPDIR" ] && [ "\$(stat -c %u "\$TMPDIR" 2>/dev/null)" = "\$(id -u)" ]; then
  case "\$(stat -c %a "\$TMPDIR")" in *[2367]?|*[2367]) ;; *) base=\$TMPDIR ;; esac
fi
tmp=\$(mktemp -d "\$base/inkwell-setup.XXXXXX")
trap 'rm -rf "\$tmp"' EXIT
trap 'rm -rf "\$tmp"; exit 130' INT TERM HUP
echo "Unpacking Inkwell PDF ${version}..."
tail -n +"\$skip" "\$0" | tar -xf - -C "\$tmp"
chmod 700 "\$tmp"
: >"\$tmp/.inkwell-payload"   # install.sh only takes a payload folder that has this marker
status=0
bash "\$tmp/install.sh" --payload-dir "\$tmp" "\$@" || status=\$?
exit "\$status"
__INKWELL_PAYLOAD__
EOF

{
  cat -- "$stage/stub.sh"
  tar -cf - --owner=0 --group=0 --numeric-owner -C "$stage" install.sh wizard.py inkwell-pdf.thumbnailer \
    installer-sidebar.png icon.png LICENSE SHA256SUMS -C "$dist" "$appimage" "$deb"
} >"$out.tmp"
chmod 755 -- "$out.tmp"
mv -f -- "$out.tmp" "$out"
echo "make-linux-setup: wrote $out ($(du -h -- "$out" | cut -f1))"
