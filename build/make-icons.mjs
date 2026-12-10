// Renders build/icon.svg into the app icons with headless Chrome (over the DevTools protocol):
//   build/icon.png      1024 x 1024 (Linux packages, the window icon)
//   build/icon.ico      16-256 for Windows: 32-bit BMP entries up to 128, PNG at 256 (the classic layout,
//                       which every Windows tool and NSIS accept)
//   build/icons/NxN.png 16-512, the hicolor sizes for the Linux packages (hicolor has no 1024x1024 folder)
// The outputs are committed, so CI never needs Chrome. Run after changing icon.svg:  node build/make-icons.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(here, 'icon.svg'), 'utf8');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
const chromeBin = process.env.CHROME || 'google-chrome';

async function withChrome(fn) {
  const profile = mkdtempSync(join(tmpdir(), 'inkwell-icons-'));
  const chrome = spawn(chromeBin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    const browserWs = await new Promise((resolve, reject) => {
      let err = '';
      const t = setTimeout(() => reject(new Error(`Chrome did not start:\n${err}`)), 20000);
      chrome.stderr.on('data', d => {
        err += d;
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
        if (m) { clearTimeout(t); resolve(m[1]); }
      });
      chrome.on('exit', code => reject(new Error(`Chrome exited (${code}):\n${err}`)));
    });
    const port = new URL(browserWs).port;
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    };
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
    try { return await fn(send); } finally { ws.close(); }
  } finally {
    chrome.kill();
    await new Promise(r => chrome.exitCode !== null ? r() : chrome.once('exit', r));
    rmSync(profile, { recursive: true, force: true });
  }
}

// Draws the SVG onto a canvas at each size; returns { size: { png: Buffer, rgba: Buffer } }.
async function render(send, sizes) {
  const expr = `(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
    await img.decode();
    const out = {};
    for (const n of ${JSON.stringify(sizes)}) {
      const c = document.createElement('canvas'); c.width = c.height = n;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, n, n);
      const px = g.getImageData(0, 0, n, n).data;
      let bin = ''; for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
      out[n] = { png: c.toDataURL('image/png').split(',')[1], rgba: btoa(bin) };
    }
    return out;
  })()`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  const out = {};
  for (const [n, v] of Object.entries(r.result.value)) out[n] = { png: Buffer.from(v.png, 'base64'), rgba: Buffer.from(v.rgba, 'base64') };
  return out;
}

// A 32-bit BMP icon entry: BITMAPINFOHEADER (height doubled), bottom-up BGRA rows, then the 1-bit AND mask.
function bmpEntry(n, rgba) {
  const maskStride = Math.ceil(n / 32) * 4;
  const buf = Buffer.alloc(40 + n * n * 4 + maskStride * n);
  buf.writeUInt32LE(40, 0); buf.writeInt32LE(n, 4); buf.writeInt32LE(n * 2, 8);
  buf.writeUInt16LE(1, 12); buf.writeUInt16LE(32, 14); buf.writeUInt32LE(n * n * 4 + maskStride * n, 20);
  let o = 40;
  for (let y = n - 1; y >= 0; y--) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      buf[o++] = rgba[i + 2]; buf[o++] = rgba[i + 1]; buf[o++] = rgba[i]; buf[o++] = rgba[i + 3];
    }
  }
  for (let y = n - 1; y >= 0; y--, o += maskStride) {
    for (let x = 0; x < n; x++) if (rgba[(y * n + x) * 4 + 3] === 0) buf[o + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return buf;
}

function ico(images) {
  const entries = images.map(({ n, data }) => ({ n, data }));
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(({ n, data }, k) => {
    const e = 6 + 16 * k;
    header[e] = n >= 256 ? 0 : n; header[e + 1] = n >= 256 ? 0 : n;
    header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8); header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...entries.map(e => e.data)]);
}

const images = await withChrome(send => render(send, [...new Set([1024, 512, ...ICO_SIZES, ...LINUX_SIZES])]));
writeFileSync(join(here, 'icon.png'), images[1024].png);
writeFileSync(join(here, 'icon.ico'), ico(ICO_SIZES.map(n => ({ n, data: n >= 256 ? images[n].png : bmpEntry(n, images[n].rgba) }))));
mkdirSync(join(here, 'icons'), { recursive: true });
for (const n of LINUX_SIZES) writeFileSync(join(here, 'icons', `${n}x${n}.png`), images[n].png);
console.log(`icons: icon.png (1024), icon.ico (${ICO_SIZES.join(', ')}), icons/ (${LINUX_SIZES.join(', ')})`);
