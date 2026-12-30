'use strict';
// The app:// protocol. The page and everything it loads come from app://inkwell/, which maps onto src/
// (inside app.asar in packaged builds). One fixed origin matters: localStorage, which holds saved signatures,
// is stored per origin.
const { protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SCHEME = 'app';
const HOST = 'inkwell';
const ORIGIN = `${SCHEME}://${HOST}`;
const SRC_ROOT = path.join(__dirname, '..', 'src');

// docs/ARCHITECTURE.md, "Content Security Policy". Sent on every response, the 404s included. 'wasm-unsafe-eval' lets
// the page and its workers compile WebAssembly (the read-aloud voice, text recognition and the translation engine) and
// nothing else: there is no 'unsafe-eval'. Translation's models reach the page through the bridge, not connect-src.
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

// Chromium will not start a module worker from a response that isn't a JavaScript MIME type,
// so the types are set here rather than guessed.
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

function contentType(file) {
  return TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

// Must run before the app's ready event.
function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);
}

function isInside(root, file) {
  const rel = path.relative(root, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// Maps an app://inkwell/... URL to a file under root, or returns null. Chromium already folds "." and ".."
// segments (and their %2e spellings) out of the path, but an encoded slash or backslash survives parsing and
// would turn into a separator after decoding, so every segment is decoded and checked on its own.
function resolveRequestPath(url, root = SRC_ROOT) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== `${SCHEME}:` || u.host !== HOST || u.username || u.password) return null;
  const raw = u.pathname === '/' ? '/index.html' : u.pathname;
  const parts = raw.split('/').slice(1);
  const segs = [];
  for (const part of parts) {
    let seg;
    try { seg = decodeURIComponent(part); } catch { return null; }
    // empty: "//" or a trailing slash (no directory listings). ":" covers Windows drive letters and NTFS streams.
    if (seg === '' || seg === '.' || seg === '..' || seg.startsWith('.') || /[\\/:\x00-\x1f\x7f]/.test(seg)) return null;
    segs.push(seg);
  }
  const file = path.join(root, ...segs);
  return isInside(root, file) ? file : null;
}

// Cross-origin isolation (docs/ARCHITECTURE.md): with these two headers the page and its workers get
// SharedArrayBuffer, which the read-aloud voice's WebAssembly runtime needs to run on several threads. Everything the
// page loads is same-origin (app://inkwell), data: or blob:, so require-corp blocks nothing it uses.
const ISOLATION = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

function headers(type) {
  return {
    'Content-Type': type,
    'Content-Security-Policy': CSP,
    ...ISOLATION,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-cache',
  };
}

function notFound() {
  return new Response('Not found', { status: 404, headers: headers('text/plain; charset=utf-8') });
}

let realRoot = null;

async function handleRequest(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: headers('text/plain; charset=utf-8') });
  }
  const file = resolveRequestPath(request.url);
  if (!file) return notFound();
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile()) return notFound();
    // A symlink inside src/ must not lead outside it.
    realRoot ??= await fs.promises.realpath(SRC_ROOT);
    if (!isInside(realRoot, await fs.promises.realpath(file))) return notFound();
    const body = request.method === 'HEAD' ? null : await fs.promises.readFile(file);
    return new Response(body, { status: 200, headers: headers(contentType(file)) });
  } catch {
    return notFound();
  }
}

// After ready. The default session serves every window.
function registerHandler() {
  protocol.handle(SCHEME, handleRequest);
}

function isAppUrl(url) {
  return typeof url === 'string' && url.startsWith(`${ORIGIN}/`);
}

module.exports = { SCHEME, HOST, ORIGIN, SRC_ROOT, CSP, ISOLATION, TYPES, contentType, registerSchemes, registerHandler, resolveRequestPath, isAppUrl };
