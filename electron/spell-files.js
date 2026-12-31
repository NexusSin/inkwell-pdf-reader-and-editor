'use strict';
// The spelling dictionaries a translated copy is checked with (src/app.js, "spelling"): Hunspell files from wooorm's
// dictionary packages, as the npm registry serves them (electron/spell-dictionaries.json pins each one by size and
// hash). A package is a gzip'd tar; only its .aff, .dic and licence come out of it, each within the size the list has.
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const text = (h, at, n) => { const s = h.subarray(at, at + n), z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString('latin1'); };

// The regular files named in `want` (paths inside the archive, or a test of a path), from a gzip'd tar of at most
// `maxTar` bytes unpacked.
// Throws on anything malformed: a bad header checksum, a size that runs past the end, a file named twice.
function untar(tgz, want, maxTar) {
  let tar;
  try { tar = zlib.gunzipSync(tgz, { maxOutputLength: maxTar }); } catch { throw new Error('The dictionary package could not be unpacked.'); }
  const out = new Map();
  for (let at = 0; at + 512 <= tar.length;) {
    const h = tar.subarray(at, at + 512);
    if (h.every(b => b === 0)) break;
    // (the header's checksum: its bytes summed with the checksum field read as spaces)
    let sum = 0;
    for (let k = 0; k < 512; k++) sum += k >= 148 && k < 156 ? 32 : h[k];
    if (parseInt(text(h, 148, 8).trim(), 8) !== sum) throw new Error('The dictionary package is damaged.');
    const size = parseInt(text(h, 124, 12).trim() || '0', 8), type = h[156] === 0 ? '0' : String.fromCharCode(h[156]);
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length) throw new Error('The dictionary package is damaged.');
    const prefix = text(h, 345, 155), name = (prefix ? `${prefix}/` : '') + text(h, 0, 100);
    if (type === '0' && (typeof want === 'function' ? want(name) : want.includes(name))) {
      if (out.has(name)) throw new Error('The dictionary package is damaged.');
      out.set(name, Buffer.from(tar.subarray(at + 512, at + 512 + size)));
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

// A dictionary package's files, checked against its entry in the list: { aff, dic, license } (the licence is null
// where the package has none). Throws when the .aff or .dic is not the one pinned.
function dictionaryFiles(tgz, d) {
  const names = { aff: `package/${d.aff.name}`, dic: `package/${d.dic.name}`, ...(d.licenseFile ? { license: `package/${d.licenseFile.name}` } : {}) };
  const got = untar(tgz, Object.values(names), d.aff.size + d.dic.size + (d.licenseFile?.size || 0) + 4 * 1048576);
  const out = { license: null };
  for (const k of ['aff', 'dic']) {
    const b = got.get(names[k]);
    if (!b || b.length !== d[k].size || sha256(b) !== d[k].sha256) throw new Error('The dictionary does not match its checksum.');
    out[k] = b;
  }
  // (its licence, pinned like the rest; kept with it)
  const lic = names.license && got.get(names.license);
  if (lic && lic.length === d.licenseFile.size && sha256(lic) === d.licenseFile.sha256) out.license = lic;
  return out;
}

module.exports = { untar, dictionaryFiles, sha256 };
