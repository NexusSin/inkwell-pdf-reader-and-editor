// Offline translation: the engine that ships with the app, and the list of language models it may download.
//
// The engine is Bergamot, Mozilla's port of the Marian translation engine to WebAssembly, exactly as Firefox runs it:
// the JavaScript glue from Firefox's source tree and the .wasm that Firefox downloads from Mozilla's Remote Settings,
// both at a fixed version and checked against the SHA-256 below. vendor.mjs copies them into src/vendor/bergamot.
// Downloads are kept in a cache outside src/ (node_modules/.cache/morax, or MORAX_MODEL_CACHE), named by their
// hash, so a second `npm run vendor` reads them from there.
//
// The language models are never bundled. The desktop app downloads one the first time a language is needed
// (electron/translation.js), and only the files listed in electron/translation-models.json, with their hashes. That
// list is the one Firefox itself reads: the records of the translations-models-v2 collection that a desktop release
// of Firefox accepts. To refresh it from Mozilla:
//
//   node scripts/translation.mjs --update
//
// fetchModelPair() puts one model into the cache for the tests (test/e2e/suites/87-translate.mjs, electron/smoke.js).
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A file's SHA-256, and a download checked against its size and SHA-256 (retried on network errors, never on a
// mismatch: a pinned file should never come back different), written whole or not at all.
export async function sha256Of(file) {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

export async function download(url, to, size, sha) {
  const part = `${to}.${process.pid}.part`;
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20 * 60 * 1000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const h = createHash('sha256');
      let got = 0;
      const body = Readable.fromWeb(res.body);
      body.on('data', chunk => { h.update(chunk); got += chunk.length; });
      await pipeline(body, createWriteStream(part));
      const digest = h.digest('hex');
      if (got !== size || digest !== sha) {
        rmSync(part, { force: true });
        // A wrong file is not retried: the pinned revision should never serve different bytes.
        throw Object.assign(new Error(`${url}: expected ${size} bytes with SHA-256 ${sha}, got ${got} bytes with SHA-256 ${digest}`), { fatal: true });
      }
      renameSync(part, to);
      return;
    } catch (err) {
      rmSync(part, { force: true });
      if (err.fatal) throw err;
      last = err;
      if (attempt < 3) await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
  throw new Error(`Could not download ${url}: ${last?.message ?? last}`);
}

// (INKWELL_MODEL_CACHE, its name before the app was called Morax, still counts, so a cache set up then is kept)
export const MODEL_CACHE = process.env.MORAX_MODEL_CACHE || process.env.INKWELL_MODEL_CACHE || join(root, 'node_modules', '.cache', 'morax');
export const MODELS_FILE = join(root, 'electron', 'translation-models.json');

// Firefox's mozilla-firefox/firefox commit of 29 January 2026: the glue for bergamot-translator v0.6.0
// (toolkit/components/translations/bergamot-translator). A commit hash, so the file cannot change under us.
export const FIREFOX_REVISION = '48d55cf7ec80093903e2ef7f58b61a84a22ef716';
// The engine's record in Remote Settings (main/translations-wasm, "bergamot-translator" 3.0, for Firefox 141 and later),
// built from mozilla/translations at 1de4a085d3a7afb625c51a60aabb5ad298e4059f.
export const BERGAMOT_VERSION = 'v0.6.0';
export const BERGAMOT_FILES = {
  'bergamot-translator.js': [100187, 'faff1ef6285b0d26f01787776fd49299dfb756ecb9688aa990c250e66797b47d',
    `https://raw.githubusercontent.com/mozilla-firefox/firefox/${FIREFOX_REVISION}/toolkit/components/translations/bergamot-translator/bergamot-translator.js`],
  'bergamot-translator.wasm': [4960506, 'a3a89d9ad0a4ed8f27bf3e403701b23f5709816f6376438503f2fa5b0182c2dc',
    'https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-wasm/05082c31-aee8-4249-9e01-c1865afd7520.wasm'],
};

// Puts a file into the cache (named by its SHA-256) unless it is there already, and returns its path.
async function cached(cacheDir, url, size, sha, log, label) {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, sha);
  if (existsSync(file) && statSync(file).size === size && await sha256Of(file) === sha) return { file, fetched: false };
  rmSync(file, { force: true });
  if (size > 1e6) log(`${label}: downloading ${url.split('/').pop()} (${(size / 1048576).toFixed(1)} MB) from ${new URL(url).host}`);
  await download(url, file, size, sha);
  return { file, fetched: true };
}

// Copies the engine into outDir (src/vendor/bergamot), downloading what the cache does not hold yet.
export async function fetchBergamot(outDir, cacheDir = MODEL_CACHE, log = console.log) {
  mkdirSync(outDir, { recursive: true });
  let fetched = 0;
  for (const [name, [size, sha, url]] of Object.entries(BERGAMOT_FILES)) {
    const r = await cached(cacheDir, url, size, sha, log, 'vendor');
    copyFileSync(r.file, join(outDir, name));
    if (r.fetched) fetched++;
  }
  return { files: Object.keys(BERGAMOT_FILES).length, fetched };
}

export function readManifest() {
  return JSON.parse(readFileSync(MODELS_FILE, 'utf8'));
}

// Mozilla serves the models compressed with Zstandard, which Node.js reads from version 22.15 on.
export function unzstd(bytes) {
  if (typeof zlib.zstdDecompressSync !== 'function') throw new Error(`translation: Node.js ${process.version} cannot unpack Zstandard files; use Node.js 22.15 or later`);
  return zlib.zstdDecompressSync(bytes);
}

// One model (say { from: 'fr', to: 'en' }) in the cache, compressed as Mozilla serves it. Each file is checked against
// the list, unpacked once and checked again. Returns the cached files by type.
export async function fetchModelPair({ from, to }, cacheDir = MODEL_CACHE, log = console.log) {
  const m = readManifest(), pair = m.pairs[`${from}_${to}`];
  if (!pair) throw new Error(`translation: no ${from} to ${to} model in ${MODELS_FILE}`);
  const out = {};
  for (const f of pair.files) {
    const r = await cached(cacheDir, m.base + f.path, f.size, f.sha256, log, 'translation');
    if (r.fetched) {
      const raw = unzstd(readFileSync(r.file));
      if (raw.length !== f.rawSize || createHash('sha256').update(raw).digest('hex') !== f.rawSha256) {
        rmSync(r.file, { force: true });
        throw new Error(`translation: ${f.path} does not unpack to the file the list names`);
      }
    }
    out[f.type] = r.file;
  }
  return out;
}

// A language's spelling dictionary package (electron/spell-dictionaries.json), into the cache like the models: the
// tests serve it to the app as the npm registry would. Returns the cached tarball's path.
export async function fetchDictionary(lang, cacheDir = MODEL_CACHE, log = console.log) {
  const m = JSON.parse(readFileSync(join(root, 'electron', 'spell-dictionaries.json'), 'utf8')), d = m.langs[lang];
  if (!d) throw new Error(`spelling: no ${lang} dictionary in electron/spell-dictionaries.json`);
  return (await cached(cacheDir, m.base + d.path, d.size, d.sha256, log, 'spelling')).file;
}

// ---------- node scripts/translation.mjs --update ----------

const SETTINGS = 'https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models-v2/changeset?_expected=0';
// The filters a desktop release of Firefox passes. Others hold a record back for Nightly, Beta or Android.
const DESKTOP_RELEASE = new Set(['', "env.appinfo.OS != 'Android'"]);
// Model versions this engine reads. A new major version would come with a new engine.
// (Checked on 31 December 2026 against Mozilla's training registry, db/models.json in the
// moz-fx-translations-data--303e-prod-translations-data bucket: 113 of the 114 pinned model files are there with the
// same SHA-256. The one that is not is az_en 3.1's model.azen.intgemm.alphas.bin (raw SHA-256 21d16602...f50c); the
// registry's az-en entry has a file of the same size with another hash (defaed6e...ef7a). It is kept: it is the record
// Remote Settings serves to Firefox, and Mozilla distributes it under the MPL 2.0 like the others.)
const MODEL_MAJOR = 3;

const versionKey = v => { const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(v); return m ? [+m[1], +m[2], +(m[3] || 0)] : null; };
const newer = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

async function update() {
  const res = await fetch(SETTINGS, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`Remote Settings answered ${res.status}`);
  const records = (await res.json()).changes;
  const best = new Map();
  for (const r of records) {
    const v = versionKey(String(r.version));
    if (!DESKTOP_RELEASE.has(r.filter_expression ?? '') || !v || v[0] !== MODEL_MAJOR) continue;
    const key = `${r.sourceLanguage}_${r.targetLanguage}`, have = best.get(key);
    if (!have || newer(v, have.v) > 0) best.set(key, { v, records: [r] });
    else if (newer(v, have.v) === 0) have.records.push(r);
  }
  const pairs = {};
  for (const [key, { records: rs }] of [...best].sort(([a], [b]) => a.localeCompare(b))) {
    const by = Object.fromEntries(rs.map(r => [r.fileType, r]));
    if (!by.model || !(by.vocab || (by.srcvocab && by.trgvocab))) { console.warn(`translation: ${key} is incomplete, left out`); continue; }
    const order = ['model', 'lex', 'vocab', 'srcvocab', 'trgvocab'].filter(t => by[t]);
    pairs[key] = {
      version: rs[0].version, architecture: rs[0].architecture,
      // Firefox picks the integer multiplication by the model's name (translations-engine.worker.js)
      precision: by.model.name.endsWith('intgemm8.bin') ? 'int8shiftAll' : 'int8shiftAlphaAll',
      files: order.map(t => { const r = by[t]; return { type: t, name: r.name, path: r.attachment.location, size: r.attachment.size, sha256: r.attachment.hash, rawSize: r.decompressedSize, rawSha256: r.decompressedHash }; }),
    };
  }
  const manifest = {
    about: 'Firefox Translations models (MPL-2.0) that Morax may download, pinned with their SHA-256. Written by scripts/translation.mjs --update; read by electron/translation.js.',
    source: SETTINGS.replace(/\/changeset.*$/, ''),
    updated: new Date().toISOString().slice(0, 10),
    engine: BERGAMOT_VERSION,
    base: 'https://firefox-settings-attachments.cdn.mozilla.net/',
    pairs,
  };
  // one line a file keeps the list readable in a diff
  const text = JSON.stringify(manifest, null, 2).replace(/\{\n\s+"type": [^}]+\}/g, s => s.replace(/\n\s+/g, ' ').replace(/\s+\}$/, ' }'));
  writeFileSync(MODELS_FILE, text + '\n');
  console.log(`translation: wrote ${Object.keys(pairs).length} models to ${MODELS_FILE}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--update')) await update();
  else console.log('Usage: node scripts/translation.mjs --update   (rebuilds electron/translation-models.json from Mozilla Remote Settings)');
}
