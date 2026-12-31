#!/usr/bin/env bash
# The bridge for Inkwell PDF 1.4.0's updater on a .deb install. That updater downloads inkwell-pdf_<version>_amd64.deb
# and installs it with apt-get --no-remove, which may not remove a package, so it cannot install the morax package
# (which replaces inkwell-pdf). The release therefore also carries Morax's package rebuilt under the old name: the
# same files, Package: inkwell-pdf, an upgrade of the installed one. Written next to the morax package in dist/.
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")/.." && pwd)
dist="$root/dist"
version=$(node -p "require(process.argv[1]).version" "$root/package.json")
src="$dist/morax_${version}_amd64.deb"
out="$dist/inkwell-pdf_${version}_amd64.deb"
[[ -f $src ]] || { echo "make-compat-deb: missing $src (run electron-builder --linux first)" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
dpkg-deb -R "$src" "$work/pkg"
control="$work/pkg/DEBIAN/control"
# (its own name, and none of the lines that name inkwell-pdf as another package)
sed -i -e 's/^Package: morax$/Package: inkwell-pdf/' -e '/^Conflicts: /d' -e '/^Replaces: /d' -e '/^Provides: /d' -- "$control"
grep -qx 'Package: inkwell-pdf' "$control" || { echo "make-compat-deb: no Package line to rename" >&2; exit 1; }
dpkg-deb --root-owner-group -Zxz -b "$work/pkg" "$out" >/dev/null
echo "make-compat-deb: wrote $out"
