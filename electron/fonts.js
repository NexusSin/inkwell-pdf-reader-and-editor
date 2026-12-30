'use strict';
// Installed fonts, found by PostScript name, for translated copies (docs/ARCHITECTURE.md, "Translated copies"). A PDF
// names each font it uses ("ABCDEF+LMRoman10-Regular"); when its own copy of the font cannot draw the translation (a
// subset holds only the letters the original needed), the copy uses the same font from this computer, so the
// translated text keeps the original's typeface exactly. Linux asks fontconfig for the list; Windows reads the name
// table of each file in its font folders. The page only ever names a font; it never sees a path.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,126}$/;
const MAX_BYTES = 32 * 1048576;
const FILE = /\.(ttf|otf|ttc|otc)$/i;   // what Chromium can load (Type 1 files cannot be)
const norm = n => String(n).toLowerCase().replace(/[^a-z0-9]/g, '');

// PostScript name -> [{ file, index }] (index: the face in a collection). Kept once built; an index that came back
// empty (fontconfig missing or too slow) is built again next time.
let indexP = null;
function index() {
  indexP ??= (process.platform === 'win32' ? windowsIndex() : process.platform === 'linux' ? linuxIndex() : Promise.resolve(new Map())).catch(err => {
    console.error('fonts:', err.message);
    return new Map();
  }).then(map => { if (!map.size) indexP = null; return map; });
  return indexP;
}
function add(map, ps, file, i) {
  if (!ps || !FILE.test(file)) return;
  for (const key of [ps, `~${norm(ps)}`]) { if (!map.has(key)) map.set(key, []); map.get(key).push({ file, index: i, ps }); }
}

function linuxIndex() {
  return new Promise(resolve => {
    execFile('fc-list', ['--format', '%{postscriptname}\\t%{index}\\t%{file}\\n'], { maxBuffer: 32 * 1048576, timeout: 20000 }, (err, out) => {
      const map = new Map();
      if (!err) for (const line of String(out).split('\n')) { const [ps, i, file] = line.split('\t'); if (file && path.isAbsolute(file)) add(map, ps, file, Number(i) || 0); }
      resolve(map);
    });
  });
}

// The PostScript name (name ID 6) of each face in a font file, read from its name table without loading the file.
async function psNames(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const read = async (at, n) => { const b = Buffer.alloc(n); const { bytesRead } = await fh.read(b, 0, n, at); return b.subarray(0, bytesRead); };
    const head = await read(0, 12);
    if (head.length < 12) return [];
    // a collection lists where each face's table directory starts; a single font has one, at 0
    let tableStarts = [0];
    if (head.toString('latin1', 0, 4) === 'ttcf') {
      const b = await read(12, 4 * Math.min(head.readUInt32BE(8), 64));
      tableStarts = Array.from({ length: b.length >> 2 }, (_, k) => b.readUInt32BE(k * 4));
    }
    const faces = [];
    for (const [i, at] of tableStarts.entries()) {
      const dir = await read(at, 12); if (dir.length < 12) continue;
      const n = Math.min(dir.readUInt16BE(4), 200), recs = await read(at + 12, n * 16);
      let name = null;
      for (let k = 0; k + 16 <= recs.length; k += 16) if (recs.toString('latin1', k, k + 4) === 'name') name = { off: recs.readUInt32BE(k + 8), len: Math.min(recs.readUInt32BE(k + 12), 1048576) };
      if (!name) continue;
      const t = await read(name.off, name.len); if (t.length < 6) continue;
      const count = t.readUInt16BE(2), strings = t.readUInt16BE(4);
      let ps = '';
      for (let k = 0; k < count && 6 + k * 12 + 12 <= t.length; k++) {
        const o = 6 + k * 12, pid = t.readUInt16BE(o), id = t.readUInt16BE(o + 6), len = t.readUInt16BE(o + 8), off = strings + t.readUInt16BE(o + 10);
        if (id !== 6 || off + len > t.length) continue;
        const raw = t.subarray(off, off + len);
        ps = pid === 3 || pid === 0 ? Buffer.from(raw).swap16().toString('utf16le') : raw.toString('latin1');
        if (pid === 3) break;
      }
      faces.push([ps.replace(/\0/g, ''), i]);
    }
    return faces;
  } finally {
    await fh.close();
  }
}

async function windowsIndex() {
  const map = new Map(), dirs = [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts')];
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
  for (const dir of dirs) {
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      if (!FILE.test(name)) continue;
      const file = path.join(dir, name);
      for (const [ps, i] of await psNames(file).catch(() => [])) add(map, ps, file, i);
    }
  }
  return map;
}

// One face of a collection (.ttc) as a font file of its own: its tables, copied behind a table directory of their own.
// The file's own counts and lengths are not trusted: every table must lie inside the file, and the face can be no
// larger than the file.
function faceOf(buf, i) {
  if (buf.toString('latin1', 0, 4) !== 'ttcf') return i === 0 ? buf : null;
  if (i >= Math.min(buf.readUInt32BE(8), 64)) return null;
  const at = buf.readUInt32BE(12 + 4 * i), n = buf.readUInt16BE(at + 4), tables = [];
  if (n > 200 || at + 12 + n * 16 > buf.length) return null;
  for (let k = 0; k < n; k++) {
    const o = at + 12 + k * 16, off = buf.readUInt32BE(o + 8), len = buf.readUInt32BE(o + 12);
    if (off + len > buf.length) return null;
    tables.push({ rec: buf.subarray(o, o + 16), off, len });
  }
  let size = 12 + n * 16;
  for (const t of tables) { t.at = size; size += Math.ceil(t.len / 4) * 4; }
  if (size > Math.min(MAX_BYTES, buf.length + 20 * n + 12)) return null;
  const out = Buffer.alloc(size);
  buf.copy(out, 0, at, at + 12);
  tables.forEach((t, k) => { t.rec.copy(out, 12 + k * 16); out.writeUInt32BE(t.at, 12 + k * 16 + 8); buf.copy(out, t.at, t.off, t.off + t.len); });
  return out;
}

// An installed font by PostScript name: exactly, else ignoring case, spaces and punctuation ("LMRoman10-Regular" and
// "lmroman10regular"). { name, bytes } or null. The last few answers are kept, since a document asks for the same
// fonts page after page.
const recent = new Map();
async function find(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error('Bad font request.');
  if (!recent.has(name)) {
    recent.set(name, lookUp(name).catch(() => null));
    if (recent.size > 16) recent.delete(recent.keys().next().value);
  }
  return recent.get(name);
}
async function lookUp(name) {
  const idx = await index(), hits = idx.get(name) || idx.get(`~${norm(name)}`);
  for (const { file, index: i, ps } of hits || []) {
    try {
      const st = await fsp.stat(file);
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      const bytes = faceOf(await fsp.readFile(file), i);
      const tag = bytes?.toString('latin1', 0, 4);
      if (bytes && (tag === 'OTTO' || tag === 'true' || bytes.readUInt32BE(0) === 0x00010000)) return { name: ps, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) };
    } catch { /* gone, or unreadable: the next one */ }
  }
  return null;
}

module.exports = { find, faceOf, psNames };
