// Renders build/icon.svg into the app icons with headless Chrome (over the DevTools protocol):
//   build/icon.png      1024 x 1024 (Linux packages, the window icon)
//   build/icon.ico      16-256 for Windows: 32-bit BMP entries up to 128, PNG at 256 (the classic layout,
//                       which every Windows tool and NSIS accept)
//   build/icons/NxN.png 16-512, the hicolor sizes for the Linux packages (hicolor has no 1024x1024 folder)
// and the installer art, drawn from the same artwork in the app's own fonts:
//   build/installerSidebar.bmp  164 x 314, the Windows installer's welcome and finish pages (and the uninstaller's)
//   build/installerHeader.bmp   150 x 57, the top right corner of the Windows installer's other pages
//   build/installer-sidebar.png 492 x 942, the Linux setup wizard's side panel (three times the size, for HiDPI)
// The outputs are committed, so CI never needs Chrome. Run after changing icon.svg:  node build/make-icons.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(here, 'icon.svg'), 'utf8');
// The artwork without its rounded tile, to stand on the installer's own blue.
const tileRect = /<rect\b[^>]*fill="url\(#tile\)"[^>]*\/>/;
if (!tileRect.test(svg)) throw new Error('icon.svg: no <rect fill="url(#tile)"> to leave out of the installer art');
const artworkSvg = svg.replace(tileRect, '');
const fontFile = (pkg, file) => readFileSync(join(here, '..', 'node_modules', '@fontsource', pkg, 'files', file)).toString('base64');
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

// The installer art, drawn on canvases in 164 x 314 and 150 x 57 units and scaled; returns { name: { w, h, png, rgba } }.
async function renderInstallerArt(send) {
  const fonts = {
    serif: fontFile('instrument-serif', 'instrument-serif-latin-400-italic.woff2'),
    sans: fontFile('instrument-sans', 'instrument-sans-latin-600-normal.woff2'),
  };
  const expr = `(async () => {
    const font = (family, b64, style, weight) => new FontFace(family, 'url(data:font/woff2;base64,' + b64 + ')', { style, weight });
    for (const f of [font('Instrument Serif', ${JSON.stringify(fonts.serif)}, 'italic', '400'),
                     font('Instrument Sans', ${JSON.stringify(fonts.sans)}, 'normal', '600')]) document.fonts.add(await f.load());
    const image = async src => { const i = new Image(); i.src = 'data:image/svg+xml;base64,' + src; await i.decode(); return i; };
    const art = await image(${JSON.stringify(Buffer.from(artworkSvg).toString('base64'))});
    const icon = await image(${JSON.stringify(Buffer.from(svg).toString('base64'))});

    const sidebar = s => {
      const c = document.createElement('canvas'); c.width = 164 * s; c.height = 314 * s;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.scale(s, s);
      const bg = g.createLinearGradient(0, 0, 164, 314);
      bg.addColorStop(0, '#2B4BD2'); bg.addColorStop(1, '#132270');
      g.fillStyle = bg; g.fillRect(0, 0, 164, 314);
      const glow = g.createRadialGradient(82, 96, 0, 82, 96, 96);
      glow.addColorStop(0, 'rgb(255 255 255 / .17)'); glow.addColorStop(1, 'rgb(255 255 255 / 0)');
      g.fillStyle = glow; g.fillRect(0, 0, 164, 220);
      // The artwork's middle is at (512, 462) of its 1024 units; it is drawn 170 px across, centred on (82, 96).
      const k = 170 / 1024;
      g.drawImage(art, 82 - 512 * k, 96 - 462 * k, 1024 * k, 1024 * k);
      g.textAlign = 'center'; g.fillStyle = '#FFFFFF';
      g.font = 'italic 400 40px "Instrument Serif"'; g.fillText('Inkwell', 82, 206);
      // letterSpacing also follows the last letter, so the line is moved back by half of it to stay centred.
      g.font = '600 10.5px "Instrument Sans"'; g.letterSpacing = '3.5px'; g.fillStyle = '#FFD873';
      g.fillText('PDF', 82 + 1.75, 225); g.letterSpacing = '0px';
      // Ink along the bottom, the wave from the icon's pot: a light one behind a deeper one.
      const wave = (y, amp, fill) => {
        g.beginPath(); g.moveTo(0, y);
        g.bezierCurveTo(30, y - amp, 60, y + amp, 82, y); g.bezierCurveTo(104, y - amp, 134, y + amp, 164, y);
        g.lineTo(164, 314); g.lineTo(0, 314); g.closePath(); g.fillStyle = fill; g.fill();
      };
      wave(268, 12, 'rgb(61 99 240 / .45)');
      const ink = g.createLinearGradient(0, 280, 0, 314);
      ink.addColorStop(0, '#2A4BD8'); ink.addColorStop(1, '#0E1A5C');
      wave(282, 10, ink);
      return c;
    };
    const header = () => {
      const c = document.createElement('canvas'); c.width = 150; c.height = 57;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, 150, 57);
      g.drawImage(icon, 150 - 46 - 8, (57 - 46) / 2, 46, 46);
      return c;
    };
    const out = {};
    for (const [name, c] of [['sidebar', sidebar(1)], ['sidebarPng', sidebar(3)], ['header', header()]]) {
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let bin = ''; for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
      out[name] = { w: c.width, h: c.height, png: c.toDataURL('image/png').split(',')[1], rgba: btoa(bin) };
    }
    return out;
  })()`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  const out = {};
  for (const [k, v] of Object.entries(r.result.value)) out[k] = { ...v, png: Buffer.from(v.png, 'base64'), rgba: Buffer.from(v.rgba, 'base64') };
  return out;
}

// A 24-bit BMP file (the kind NSIS's Modern UI loads): bottom-up BGR rows, each padded to 4 bytes. The art is opaque.
function bmp24(w, h, rgba) {
  const stride = Math.ceil((w * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + stride * h);
  buf.write('BM', 0, 'latin1'); buf.writeUInt32LE(buf.length, 2); buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14); buf.writeInt32LE(w, 18); buf.writeInt32LE(h, 22); buf.writeUInt16LE(1, 26); buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(stride * h, 34); buf.writeInt32LE(2835, 38); buf.writeInt32LE(2835, 42);   // 72 dpi
  for (let y = 0; y < h; y++) {
    let o = 54 + (h - 1 - y) * stride;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      buf[o++] = rgba[i + 2]; buf[o++] = rgba[i + 1]; buf[o++] = rgba[i];
    }
  }
  return buf;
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

const [images, art] = await withChrome(async send => [
  await render(send, [...new Set([1024, 512, ...ICO_SIZES, ...LINUX_SIZES])]),
  await renderInstallerArt(send),
]);
writeFileSync(join(here, 'icon.png'), images[1024].png);
writeFileSync(join(here, 'icon.ico'), ico(ICO_SIZES.map(n => ({ n, data: n >= 256 ? images[n].png : bmpEntry(n, images[n].rgba) }))));
mkdirSync(join(here, 'icons'), { recursive: true });
for (const n of LINUX_SIZES) writeFileSync(join(here, 'icons', `${n}x${n}.png`), images[n].png);
writeFileSync(join(here, 'installerSidebar.bmp'), bmp24(art.sidebar.w, art.sidebar.h, art.sidebar.rgba));
writeFileSync(join(here, 'installerHeader.bmp'), bmp24(art.header.w, art.header.h, art.header.rgba));
writeFileSync(join(here, 'installer-sidebar.png'), art.sidebarPng.png);
console.log(`icons: icon.png (1024), icon.ico (${ICO_SIZES.join(', ')}), icons/ (${LINUX_SIZES.join(', ')}); ` +
  'installer art: installerSidebar.bmp, installerHeader.bmp, installer-sidebar.png');
