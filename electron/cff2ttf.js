'use strict';
// OpenType fonts with CFF outlines (.otf, such as Latin Modern) rewritten with TrueType outlines, in memory, for
// translated copies (docs/ARCHITECTURE.md, "Translated copies"). Chromium's printToPDF embeds a CFF font as a Type 3
// font, a set of drawings that other PDF editors cannot edit text in; a TrueType font it embeds as a real font program
// (CIDFontType2), under the same PostScript name. Every other table (names, metrics, character map, the layout tables
// that join Arabic letters or place accents) is kept as it is, with the same glyph numbers, so text is laid out and
// measured exactly as with the original file. A font that is not to be embedded (its OS/2 licence bits), that is too
// large, or that this reader cannot follow is left as it was.
//
// The font comes from the page (the PDF's own font) or from this computer, so nothing in it is trusted: every offset
// and length is checked against the data, subroutine calls are bounded, and the work per glyph is capped.

const MAX_GLYPHS = 20000;
const MAX_OPS = 50000;   // charstring operators and operands read for one glyph, subroutines included
const MAX_FONT_OPS = 3000000;   // ...and for the whole font
const MAX_POINTS = 65535;   // in one glyph
const MAX_OUT = 32 * 1048576;   // the new font's size
const MAX_MS = 2000;   // the time one font may take

class Unsupported extends Error {}
const fail = what => { throw new Unsupported(what); };

function tablesOf(buf) {
  if (buf.length < 12) fail('short');
  const n = buf.readUInt16BE(4), out = new Map();
  if (n > 100 || 12 + 16 * n > buf.length) fail('directory');
  for (let k = 0; k < n; k++) {
    const o = 12 + 16 * k, tag = buf.toString('latin1', o, o + 4), off = buf.readUInt32BE(o + 8), len = buf.readUInt32BE(o + 12);
    if (off + len > buf.length) fail('table outside the file');
    out.set(tag, buf.subarray(off, off + len));
  }
  return out;
}

// ---- CFF

function readIndex(d, at) {
  if (at + 2 > d.length) fail('index');
  const count = d.readUInt16BE(at);
  if (!count) return { items: [], end: at + 2 };
  const size = d[at + 2];
  if (size < 1 || size > 4) fail('offset size');
  const offs = [], base = at + 3 + (count + 1) * size - 1;
  if (at + 3 + (count + 1) * size > d.length) fail('index offsets');
  for (let k = 0; k <= count; k++) { let v = 0; for (let j = 0; j < size; j++) v = v * 256 + d[at + 3 + k * size + j]; offs.push(v); }
  const items = [];
  for (let k = 0; k < count; k++) {
    const s = base + offs[k], e = base + offs[k + 1];
    if (offs[k + 1] < offs[k] || e > d.length) fail('index item');
    items.push(d.subarray(s, e));
  }
  return { items, end: base + offs[count] };
}

function readDict(d) {
  const out = new Map(), ops = [];
  for (let i = 0; i < d.length;) {
    const b = d[i];
    if (b <= 21) { const op = b === 12 ? 1200 + d[i + 1] : b; i += b === 12 ? 2 : 1; out.set(op, ops.splice(0)); continue; }
    if (b === 28) { ops.push(d.readInt16BE(i + 1)); i += 3; } else if (b === 29) { ops.push(d.readInt32BE(i + 1)); i += 5; }
    else if (b === 30) {   // a real number, nibble by nibble
      let s = ''; i++;
      for (let done = false; !done && i < d.length; i++) for (const nib of [d[i] >> 4, d[i] & 15]) {
        if (nib === 15) { done = true; break; }
        s += nib < 10 ? nib : ['.', 'E', 'E-', '', '-'][nib - 10];
      }
      ops.push(parseFloat(s) || 0);
    } else if (b >= 32 && b <= 246) { ops.push(b - 139); i++; } else if (b >= 247 && b <= 250) { ops.push((b - 247) * 256 + d[i + 1] + 108); i += 2; }
    else if (b >= 251 && b <= 254) { ops.push(-(b - 251) * 256 - d[i + 1] - 108); i += 2; } else fail('dict');
    if (ops.length > 48) fail('dict operands');
  }
  return out;
}

const biasOf = n => (n < 1240 ? 107 : n < 33900 ? 1131 : 32768);

function privateOf(cff, dict, seen = new Map()) {
  const p = dict.get(18);
  if (!p || p.length < 2) return { subrs: [] };
  const [size, off] = p;
  if (off < 0 || size < 0 || off + size > cff.length) fail('private');
  if (seen.has(off)) return seen.get(off);   // (font dictionaries sharing one private dictionary read it once)
  const priv = readDict(cff.subarray(off, off + size)), s = priv.get(19);
  const out = { subrs: s ? readIndex(cff, off + s[0]).items : [] };
  seen.set(off, out);
  return out;
}

// Each glyph's charstring, with the local subroutines it may call.
function readCff(cff, numGlyphs) {
  if (cff.length < 4 || cff[0] !== 1) fail('CFF version');
  const names = readIndex(cff, cff[2]), top = readIndex(cff, names.end), strings = readIndex(cff, top.end), gsubrs = readIndex(cff, strings.end).items;
  if (top.items.length !== 1) fail('one font');
  const dict = readDict(top.items[0]);
  if ((dict.get(1206)?.[0] ?? 2) !== 2) fail('charstring type');
  const cs = dict.get(17);
  if (!cs) fail('no charstrings');
  const glyphs = readIndex(cff, cs[0]).items;
  if (glyphs.length !== numGlyphs) fail('glyph count');
  let local = () => privateOf(cff, dict).subrs;
  if (dict.has(1230)) {   // CID-keyed: each glyph's private dictionary comes from FDSelect
    const fdIndex = readIndex(cff, dict.get(1236)?.[0] ?? fail('FDArray')).items, seen = new Map();
    if (fdIndex.length > 256) fail('FDArray');
    const fds = fdIndex.map(fd => privateOf(cff, readDict(fd), seen).subrs);
    const at = dict.get(1237)?.[0] ?? fail('FDSelect'), sel = new Uint16Array(numGlyphs), fmt = cff[at];
    if (fmt === 0) { if (at + 1 + numGlyphs > cff.length) fail('FDSelect'); for (let g = 0; g < numGlyphs; g++) sel[g] = cff[at + 1 + g]; }
    else if (fmt === 3) {
      const n = cff.readUInt16BE(at + 1);
      if (n > numGlyphs || at + 3 + n * 3 + 2 > cff.length) fail('FDSelect');
      let last = 0;
      for (let r = 0; r < n; r++) {   // (ranges in order, each starting where the last one ended)
        const first = cff.readUInt16BE(at + 3 + r * 3), fd = cff[at + 5 + r * 3], next = cff.readUInt16BE(at + 6 + r * 3);
        if (first < last || next < first) fail('FDSelect order');
        for (let g = first; g < Math.min(next, numGlyphs); g++) sel[g] = fd;
        last = next;
      }
    } else fail('FDSelect format');
    local = g => fds[sel[g]] ?? fail('FD');
    return { glyphs, gsubrs, localOf: local };
  }
  const subrs = local();
  return { glyphs, gsubrs, localOf: () => subrs };
}

// A Type 2 charstring's outline: contours of [x, y] starts, ['L', x, y] lines and ['C', x1, y1, x2, y2, x, y] curves.
function outline(code, gsubrs, lsubrs, budget = { ops: Infinity }) {
  const contours = [], stack = [];
  let x = 0, y = 0, cur = null, stems = 0, widthDone = false, ops = 0, depth = 0, ended = false;
  const gb = biasOf(gsubrs.length), lb = biasOf(lsubrs.length);
  const width = even => { if (!widthDone) { widthDone = true; if ((stack.length % 2 === 1) === even) stack.shift(); } };
  const moveTo = (dx, dy) => { x += dx; y += dy; cur = [[x, y]]; contours.push(cur); };
  const lineTo = (dx, dy) => { if (!cur) fail('line before move'); x += dx; y += dy; cur.push(['L', x, y]); };
  const curveTo = (a, b, c, d, e, f) => {
    if (!cur) fail('curve before move');
    const x1 = x + a, y1 = y + b, x2 = x1 + c, y2 = y1 + d; x = x2 + e; y = y2 + f;
    cur.push(['C', x1, y1, x2, y2, x, y]);
  };
  const run = code => {
    if (++depth > 64) fail('subroutines too deep');   // (the format's limit is 10; some fonts, Latin Modern among them, nest deeper)
    for (let i = 0; i < code.length && !ended;) {
      if (++ops > MAX_OPS || --budget.ops < 0) fail('too long');
      const b = code[i++];
      if (b >= 32 || b === 28) {
        if (b <= 246 && b !== 28) stack.push(b - 139);
        else if (b <= 250 && b !== 28) stack.push((b - 247) * 256 + code[i++] + 108);
        else if (b <= 254 && b !== 28) stack.push(-(b - 251) * 256 - code[i++] - 108);
        else if (b === 28) { if (i + 2 > code.length) fail('number'); stack.push(code.readInt16BE(i)); i += 2; }
        else { if (i + 4 > code.length) fail('number'); stack.push(code.readInt32BE(i) / 65536); i += 4; }
        if (stack.length > 96) fail('stack');
        continue;
      }
      const s = stack;
      switch (b) {
        case 1: case 3: case 18: case 23: width(true); stems += s.length >> 1; s.length = 0; break;
        case 19: case 20: width(true); stems += s.length >> 1; s.length = 0; i += (stems + 7) >> 3; break;
        case 21: width(true); if (s.length < 2) fail('rmoveto'); moveTo(s[0], s[1]); s.length = 0; break;
        case 22: width(false); if (s.length < 1) fail('hmoveto'); moveTo(s[0], 0); s.length = 0; break;
        case 4: width(false); if (s.length < 1) fail('vmoveto'); moveTo(0, s[0]); s.length = 0; break;
        case 5: for (let k = 0; k + 1 < s.length; k += 2) lineTo(s[k], s[k + 1]); s.length = 0; break;
        case 6: case 7: { let h = b === 6; for (const v of s) { if (h) lineTo(v, 0); else lineTo(0, v); h = !h; } s.length = 0; break; }
        case 8: for (let k = 0; k + 5 < s.length; k += 6) curveTo(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4], s[k + 5]); s.length = 0; break;
        case 24: { let k = 0; for (; k + 7 < s.length; k += 6) curveTo(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4], s[k + 5]); lineTo(s[k], s[k + 1]); s.length = 0; break; }
        case 25: { let k = 0; for (; k + 6 < s.length; k += 2) lineTo(s[k], s[k + 1]); curveTo(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4], s[k + 5]); s.length = 0; break; }
        case 26: { let k = 0, dx1 = 0; if (s.length % 2) dx1 = s[k++]; for (; k + 3 < s.length; k += 4) { curveTo(dx1, s[k], s[k + 1], s[k + 2], 0, s[k + 3]); dx1 = 0; } s.length = 0; break; }
        case 27: { let k = 0, dy1 = 0; if (s.length % 2) dy1 = s[k++]; for (; k + 3 < s.length; k += 4) { curveTo(s[k], dy1, s[k + 1], s[k + 2], s[k + 3], 0); dy1 = 0; } s.length = 0; break; }
        case 30: case 31: {   // vhcurveto, hvcurveto: curves that start vertical and horizontal, in turn
          let k = 0, h = b === 31;
          while (k + 3 < s.length) {
            const last = s.length - k === 5 ? s[k + 4] : 0;
            if (h) curveTo(s[k], 0, s[k + 1], s[k + 2], last, s[k + 3]); else curveTo(0, s[k], s[k + 1], s[k + 2], s[k + 3], last);
            k += s.length - k === 5 ? 5 : 4; h = !h;
          }
          s.length = 0; break;
        }
        case 10: case 29: {
          const subs = b === 10 ? lsubrs : gsubrs, n = (s.pop() ?? fail('subr')) + (b === 10 ? lb : gb);
          if (!Number.isInteger(n) || n < 0 || n >= subs.length) fail('subr index');
          run(subs[n]); break;
        }
        case 11: depth--; return;
        case 14: width(true); if (s.length >= 4) fail('accented glyph (seac)'); ended = true; s.length = 0; break;
        case 12: {
          const e = code[i++], v = s;
          if (e === 35) { if (v.length < 13) fail('flex'); curveTo(v[0], v[1], v[2], v[3], v[4], v[5]); curveTo(v[6], v[7], v[8], v[9], v[10], v[11]); }
          else if (e === 34) { if (v.length < 7) fail('hflex'); curveTo(v[0], 0, v[1], v[2], v[3], 0); curveTo(v[4], 0, v[5], -v[2], v[6], 0); }
          else if (e === 36) { if (v.length < 9) fail('hflex1'); curveTo(v[0], v[1], v[2], v[3], v[4], 0); curveTo(v[5], 0, v[6], v[7], v[8], -(v[1] + v[3] + v[7])); }
          else if (e === 37) {
            if (v.length < 11) fail('flex1');
            const dx = v[0] + v[2] + v[4] + v[6] + v[8], dy = v[1] + v[3] + v[5] + v[7] + v[9];
            curveTo(v[0], v[1], v[2], v[3], v[4], v[5]);
            if (Math.abs(dx) > Math.abs(dy)) curveTo(v[6], v[7], v[8], v[9], v[10], -dy); else curveTo(v[6], v[7], v[8], v[9], -dx, v[10]);
          } else fail('operator 12 ' + e);
          s.length = 0; break;
        }
        default: fail('operator ' + b);
      }
    }
    depth--;
  };
  run(code);
  return contours;
}

// ---- cubic to quadratic

// A cubic curve as quadratic ones, each within tol of it: the cubic is cut into n equal pieces, n from the bound on
// how far one quadratic can stray from a cubic (√3/36 of its third difference, divided by n³ for n pieces).
function quads(p0, c1, c2, p3, tol) {
  const dx = p3[0] - 3 * c2[0] + 3 * c1[0] - p0[0], dy = p3[1] - 3 * c2[1] + 3 * c1[1] - p0[1];
  const err = Math.sqrt(3) / 36 * Math.hypot(dx, dy), n = Math.min(32, Math.max(1, Math.ceil(Math.cbrt(err / tol))));
  const at = t => { const u = 1 - t; return [0, 1].map(j => u * u * u * p0[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * p3[j]); };
  const slope = t => { const u = 1 - t; return [0, 1].map(j => 3 * (u * u * (c1[j] - p0[j]) + 2 * u * t * (c2[j] - c1[j]) + t * t * (p3[j] - c2[j]))); };
  const out = [];
  for (let k = 0; k < n; k++) {
    const t0 = k / n, t1 = (k + 1) / n, h = (t1 - t0) / 3, a = at(t0), b = at(t1), da = slope(t0), db = slope(t1);
    const q1 = [a[0] + h * da[0], a[1] + h * da[1]], q2 = [b[0] - h * db[0], b[1] - h * db[1]];   // the piece's own cubic
    out.push([[(3 * (q1[0] + q2[0]) - a[0] - b[0]) / 4, (3 * (q1[1] + q2[1]) - a[1] - b[1]) / 4], b]);
  }
  return out;
}

// One glyph's TrueType contours: points [x, y, on-curve], clockwise (CFF draws outer contours the other way round).
function ttContours(contours, tol) {
  const out = [];
  let total = 0;
  for (const c of contours) {
    const start = c[0], pts = [[start[0], start[1], true]];
    let px = start[0], py = start[1];
    for (const s of c.slice(1)) {
      if (s[0] === 'L') pts.push([s[1], s[2], true]);
      else for (const [q, e] of quads([px, py], [s[1], s[2]], [s[3], s[4]], [s[5], s[6]], tol)) pts.push([q[0], q[1], false], [e[0], e[1], true]);
      px = s.at(-2); py = s.at(-1);
      if (total + pts.length > MAX_POINTS) fail('too many points');   // (checked as they are made)
    }
    total += pts.length;
    const r = pts.map(([x, y, on]) => [Math.round(x), Math.round(y), on]);
    const last = r.at(-1);
    if (r.length > 1 && last[2] && last[0] === r[0][0] && last[1] === r[0][1]) r.pop();   // the closing point is the start
    const clean = r.filter((p, k) => { const q = r[(k + r.length - 1) % r.length]; return !(p[2] && q[2] && p[0] === q[0] && p[1] === q[1] && r.length > 1); });
    if (clean.length < 2) continue;
    out.push([clean[0], ...clean.slice(1).reverse()]);
  }
  return out;
}

function glyfEntry(contours) {
  if (!contours.length) return { bytes: Buffer.alloc(0), points: 0, box: null };
  const pts = contours.flat(), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (box.some(v => v < -32768 || v > 32767) || pts.length > 65535 || contours.length > 32767) fail('coordinates');
  const flags = [], xb = [], yb = [];
  let lx = 0, ly = 0;
  for (const [x, y, on] of pts) {
    let f = on ? 1 : 0;
    const dx = x - lx, dy = y - ly;
    if (dx === 0) f |= 0x10; else if (Math.abs(dx) < 256) { f |= 0x02 | (dx > 0 ? 0x10 : 0); xb.push(Math.abs(dx)); } else xb.push((dx >> 8) & 255, dx & 255);
    if (dy === 0) f |= 0x20; else if (Math.abs(dy) < 256) { f |= 0x04 | (dy > 0 ? 0x20 : 0); yb.push(Math.abs(dy)); } else yb.push((dy >> 8) & 255, dy & 255);
    flags.push(f); lx = x; ly = y;
  }
  const head = Buffer.alloc(10 + 2 * contours.length + 2);
  head.writeInt16BE(contours.length, 0);
  box.forEach((v, k) => head.writeInt16BE(v, 2 + 2 * k));
  let end = -1;
  contours.forEach((c, k) => { end += c.length; head.writeUInt16BE(end, 10 + 2 * k); });
  head.writeUInt16BE(0, 10 + 2 * contours.length);   // no instructions
  let bytes = Buffer.concat([head, Buffer.from(flags), Buffer.from(xb), Buffer.from(yb)]);
  if (bytes.length % 4) bytes = Buffer.concat([bytes, Buffer.alloc(4 - (bytes.length % 4))]);
  return { bytes, points: pts.length, box };
}

// ---- the font file

function checksum(b) {
  let sum = 0;
  const padded = b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b;
  for (let k = 0; k < padded.length; k += 4) sum = (sum + padded.readUInt32BE(k)) >>> 0;
  return sum;
}

function build(tables) {
  const tags = [...tables.keys()].sort(), n = tags.length;
  let off = 12 + 16 * n;
  const dir = Buffer.alloc(off), parts = [dir];
  dir.writeUInt32BE(0x00010000, 0); dir.writeUInt16BE(n, 4);
  const p2 = 2 ** Math.floor(Math.log2(n)); dir.writeUInt16BE(p2 * 16, 6); dir.writeUInt16BE(Math.log2(p2), 8); dir.writeUInt16BE(n * 16 - p2 * 16, 10);
  let headAt = 0;
  tags.forEach((tag, k) => {
    const t = tables.get(tag), o = 12 + 16 * k;
    dir.write(tag, o, 4, 'latin1'); dir.writeUInt32BE(checksum(t), o + 4); dir.writeUInt32BE(off, o + 8); dir.writeUInt32BE(t.length, o + 12);
    if (tag === 'head') headAt = off;
    parts.push(t, Buffer.alloc((4 - (t.length % 4)) % 4)); off += t.length + ((4 - (t.length % 4)) % 4);
  });
  const font = Buffer.concat(parts);
  font.writeUInt32BE((0xB1B0AFBA - checksum(font)) >>> 0, headAt + 8);
  return font;
}

// The font with TrueType outlines, or null when it is to be left as it is (already TrueType, not to be embedded, too
// large, or not readable here).
function toTrueType(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'OTTO') return null;
  try {
    const t = tablesOf(buf);
    // tables that overlap (all pointing at the same bytes) would be copied many times over
    if ([...t.values()].reduce((n, d) => n + d.length, 0) > buf.length) return null;
    const cff = t.get('CFF '), maxp = t.get('maxp'), head = t.get('head'), os2 = t.get('OS/2'), hhea = t.get('hhea'), hmtx = t.get('hmtx');
    if (!cff || !maxp || !head || !hhea || !hmtx || head.length < 54 || maxp.length < 6 || hhea.length < 36) return null;
    // the licence bits: a font restricted from embedding, or to be embedded as bitmaps only, is not passed on as a program
    if (os2 && os2.length >= 10) { const fs = os2.readUInt16BE(8); if ((fs & 0x000F) === 0x0002 || fs & 0x0200) return null; }
    const numGlyphs = maxp.readUInt16BE(4), upem = head.readUInt16BE(18), nh = hhea.readUInt16BE(34);
    if (!numGlyphs || numGlyphs > MAX_GLYPHS || upem < 16 || !nh || nh > numGlyphs || hmtx.length < 4 * nh + 2 * (numGlyphs - nh)) return null;
    const { glyphs, gsubrs, localOf } = readCff(cff, numGlyphs), tol = upem / 4000;
    const entries = [], loca = Buffer.alloc(4 * (numGlyphs + 1));
    let at = 0, maxPoints = 0, maxContours = 0;
    const box = [32767, 32767, -32768, -32768], boxes = [], budget = { ops: MAX_FONT_OPS }, until = Date.now() + MAX_MS;
    for (let g = 0; g < numGlyphs; g++) {
      if (Date.now() > until) fail('too slow');
      const contours = ttContours(outline(glyphs[g], gsubrs, localOf(g), budget), tol), e = glyfEntry(contours);
      loca.writeUInt32BE(at, 4 * g); entries.push(e.bytes); at += e.bytes.length;
      if (at > MAX_OUT) fail('too big');
      maxPoints = Math.max(maxPoints, e.points); maxContours = Math.max(maxContours, contours.length); boxes.push(e.box);
      if (e.box) { box[0] = Math.min(box[0], e.box[0]); box[1] = Math.min(box[1], e.box[1]); box[2] = Math.max(box[2], e.box[2]); box[3] = Math.max(box[3], e.box[3]); }
    }
    loca.writeUInt32BE(at, 4 * numGlyphs);
    const newHead = Buffer.from(head);
    newHead.writeUInt32BE(0, 8);   // checksum adjustment, set once the file is whole
    if (box[0] <= box[2]) box.forEach((v, k) => newHead.writeInt16BE(v, 36 + 2 * k));
    newHead.writeInt16BE(1, 50);   // long loca offsets
    newHead.writeInt16BE(0, 52);
    const newMaxp = Buffer.alloc(32);
    newMaxp.writeUInt32BE(0x00010000, 0); newMaxp.writeUInt16BE(numGlyphs, 4); newMaxp.writeUInt16BE(maxPoints, 6); newMaxp.writeUInt16BE(maxContours, 8);
    newMaxp.writeUInt16BE(2, 14);   // maxZones
    // A TrueType glyph's left side bearing is its box's left edge, off-curve points included (a rasteriser moves the
    // outline to make them agree), so the bearings and the extents they give are set from the new outlines.
    const newHmtx = Buffer.from(hmtx), newHhea = Buffer.from(hhea);
    let minL = 32767, minR = 32767, maxX = -32768;
    for (let g = 0; g < numGlyphs; g++) {
      const lsbAt = g < nh ? 4 * g + 2 : 4 * nh + 2 * (g - nh), adv = hmtx.readUInt16BE(4 * Math.min(g, nh - 1)), b = boxes[g];
      if (!b) continue;
      newHmtx.writeInt16BE(b[0], lsbAt);
      minL = Math.min(minL, b[0]); minR = Math.min(minR, adv - b[2]); maxX = Math.max(maxX, b[2]);
    }
    if (maxX > -32768) { newHhea.writeInt16BE(minL, 12); newHhea.writeInt16BE(minR, 14); newHhea.writeInt16BE(maxX, 16); }
    const out = new Map();
    for (const [tag, data] of t) if (!['CFF ', 'CFF2', 'VORG', 'DSIG', 'head', 'maxp', 'hmtx', 'hhea'].includes(tag)) out.set(tag, data);
    out.set('head', newHead); out.set('maxp', newMaxp); out.set('hmtx', newHmtx); out.set('hhea', newHhea); out.set('loca', loca); out.set('glyf', Buffer.concat(entries));
    if ([...out.values()].reduce((n, d) => n + d.length, 0) > MAX_OUT) return null;
    const font = build(out);
    return new Uint8Array(font.buffer, font.byteOffset, font.length);
  } catch {
    return null;   // whatever went wrong, the font as it came prints as before (as Type 3)
  }
}

module.exports = { toTrueType, outline, quads };
