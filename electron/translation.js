'use strict';
// Translation models (docs/ARCHITECTURE.md, "Translation"). The page translates with Bergamot in a worker
// (src/translate-worker.js); the language models it needs are downloaded here, the first time a language is used, once
// the person has agreed in the page's dialog. Only the files listed in translation-models.json are fetched (pinned with
// their SHA-256 by scripts/translation.mjs), from Mozilla's Remote Settings CDN over HTTPS, through a session of their
// own. Each file is checked as it arrives and again once unpacked, and a language pair is written into a new folder
// that one rename moves into place, so the cache never holds half a model. The cache is userData/translation-models,
// a folder a pair ("fr_en"). The page names pairs as { from, to }; it never sees an address or a path.
const { app, net, session } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const zlib = require('node:zlib');
const MANIFEST = require('./translation-models.json');
// The spelling dictionaries a translated copy is checked with, one per language a copy can be made in where wooorm's
// Hunspell dictionaries have one, downloaded with the language's model and under the same question (spell-files.js)
const DICTS = require('./spell-dictionaries.json');
const { dictionaryFiles, sha256 } = require('./spell-files.js');

const HOST = 'firefox-settings-attachments.cdn.mozilla.net';
const FILE_PATH = /^main-workspace\/translations-models-v2\/[0-9A-Za-z-]{1,160}\.zst$/;
const LANG = /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/;
const DICT_HOST = 'registry.npmjs.org';
const DICT_PATHS = new Set(Object.values(DICTS.langs).map(d => d.path));   // (exactly these files, nothing else there)
const DICT_DONE = 'dict.json';
const USER_AGENT = 'Inkwell-PDF';   // names the program, not the person
const STALL_TIMEOUT = 60000;        // a download goes on as long as data keeps coming
const DONE = 'pair.json';           // written last: a folder without it is not a model
const TMP = '.download-';

// A failure the page can show as it is.
class ModelError extends Error {
  constructor(message, extra = {}) { super(message); Object.assign(this, extra); }
}
const OFFLINE = "Inkwell couldn't reach Mozilla's server. Check the internet connection and try again.";
const MISMATCH = "A downloaded file doesn't match its checksum, so it was deleted. Try again later.";
const reasonOf = err => (err instanceof ModelError ? err.message : 'Something went wrong with the download. Try again later.');

const keyOf = p => `${p.from}_${p.to}`;
const cacheRoot = () => path.join(app.getPath('userData'), 'translation-models');
const sizeOf = key => MANIFEST.pairs[key].files.reduce((s, f) => s + f.size, 0);

// ---------- what the page may ask for ----------

// { from, to } for a pair the list has, and nothing else.
function checkPair(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some(k => k !== 'from' && k !== 'to')
    || typeof p.from !== 'string' || typeof p.to !== 'string' || !LANG.test(p.from) || !LANG.test(p.to) || !Object.hasOwn(MANIFEST.pairs, keyOf(p))) {
    throw new Error('Bad translation request.');
  }
  return { from: p.from, to: p.to };
}
// One pair, or two for a translation through English.
function checkPairs(list) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 2) throw new Error('Bad translation request.');
  const pairs = list.map(checkPair);
  if (pairs.length === 2 && keyOf(pairs[0]) === keyOf(pairs[1])) throw new Error('Bad translation request.');
  return pairs;
}
// A language with a spelling dictionary in the list, or null for none asked.
function checkDictLang(lang) {
  if (lang == null) return null;
  if (typeof lang !== 'string' || !LANG.test(lang) || !Object.hasOwn(DICTS.langs, lang)) throw new Error('Bad translation request.');
  return lang;
}
function checkLang(lang) {
  if (typeof lang !== 'string' || !LANG.test(lang) || lang === 'en' || !Object.keys(MANIFEST.pairs).some(k => k.split('_').includes(lang))) throw new Error('Bad translation request.');
  return lang;
}

// ---------- where requests may go ----------

// INKWELL_TRANSLATION_URL replaces Mozilla's address in a development copy only (the smoke test serves the files on
// 127.0.0.1); a packaged app always asks Mozilla.
function overrideBase() {
  const v = app.isPackaged ? '' : process.env.INKWELL_TRANSLATION_URL;
  if (!v) return null;
  try { const u = new URL(v.endsWith('/') ? v : `${v}/`); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
}
const fileUrl = (f, override = overrideBase()) => new URL(f.path, override ? override.href : MANIFEST.base).href;

function allowedUrl(url, override = overrideBase()) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password || u.search || u.hash) return false;
  if (override && u.origin === override.origin) return true;
  if (u.protocol !== 'https:' || u.port) return false;
  return (u.hostname === HOST && FILE_PATH.test(u.pathname.slice(1))) || (u.hostname === DICT_HOST && DICT_PATHS.has(u.pathname.slice(1)));
}
const dictUrl = (d, override = overrideBase()) => new URL(d.path, override ? override.href : DICTS.base).href;

let ses = null;
function modelsSession() {
  if (ses) return ses;
  ses = session.fromPartition('inkwell-translation', { cache: false });   // in memory only: nothing is kept between runs
  ses.setUserAgent(USER_AGENT, 'en');   // a fixed language too, so the requests say nothing about the person's settings
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowedUrl(details.url) }));
  return ses;
}

function netMessage(err, site = "Mozilla's server") {
  const m = String(err?.message ?? err);
  if (/ERR_(CERT|SSL)/.test(m)) return `The connection to ${site} couldn't be verified, so Inkwell stopped. Try again later.`;
  if (/ERR_(BLOCKED|TOO_MANY_REDIRECTS)|redirect/i.test(m)) return 'The download was sent somewhere else, so Inkwell stopped it.';
  return site === "Mozilla's server" ? OFFLINE : `Inkwell couldn't reach ${site}. Check the internet connection and try again.`;
}
const header = (res, name) => { const v = res.headers?.[name]; return Array.isArray(v) ? v[0] : v; };

// ---------- the cache ----------

// Whether a pair is on disk as the list has it, and how much room its folder takes.
async function stateOf(key) {
  const dir = path.join(cacheRoot(), key);
  let record = null;
  try { record = JSON.parse(await fsp.readFile(path.join(dir, DONE), 'utf8')); } catch { /* not downloaded */ }
  let bytes = 0;
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    const st = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (st?.isFile()) bytes += st.size;
  }
  const want = MANIFEST.pairs[key];
  return { downloaded: !!want && !!record && want.files.every(f => record.files?.[f.type]?.rawSha256 === f.rawSha256), bytes };
}

// Whether a language's spelling dictionary is on disk as the list has it.
async function dictState(lang) {
  const d = DICTS.langs[lang];
  if (!d) return { downloaded: false, bytes: 0 };
  const dir = path.join(cacheRoot(), `dict-${lang}`);
  let record = null;
  try { record = JSON.parse(await fsp.readFile(path.join(dir, DICT_DONE), 'utf8')); } catch { /* not downloaded */ }
  let bytes = 0;
  for (const name of await fsp.readdir(dir).catch(() => [])) { const st = await fsp.stat(path.join(dir, name)).catch(() => null); if (st?.isFile()) bytes += st.size; }
  return { downloaded: !!record && record.aff === d.aff.sha256 && record.dic === d.dic.sha256, bytes };
}

// Every pair the list has: its languages, its download in bytes, whether it is here, and the room it takes here; and
// the spelling dictionary of the language it translates into, where there is one ({ size, downloaded }).
async function list() {
  const out = [], dicts = new Map();
  for (const key of Object.keys(MANIFEST.pairs)) {
    const [from, to] = key.split('_');
    const st = await stateOf(key);
    if (DICTS.langs[to] && !dicts.has(to)) dicts.set(to, { size: DICTS.langs[to].size, downloaded: (await dictState(to)).downloaded, license: DICTS.langs[to].license });
    out.push({ from, to, size: sizeOf(key), downloaded: st.downloaded, onDisk: st.bytes, dict: dicts.get(to) || null });
  }
  return out;
}

// A downloaded dictionary's .aff and .dic, read and checked again (as a model's files are).
async function dictionary(lang) {
  const d = DICTS.langs[lang], dir = path.join(cacheRoot(), `dict-${lang}`);
  if (!d || !(await dictState(lang)).downloaded) throw new Error('This dictionary is not downloaded.');
  const out = {};
  for (const k of ['aff', 'dic']) {
    const bytes = await fsp.readFile(path.join(dir, `dictionary.${k}`)).catch(() => null);
    if (!bytes || bytes.length !== d[k].size || sha256(bytes) !== d[k].sha256) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw new Error('The dictionary on this computer was damaged, so it was removed. Download it again.');
    }
    out[k] = bytes;
  }
  return out;
}

// A downloaded model's files, read and checked again: the cache is only as safe as the folder it is in.
async function model(pair) {
  const key = keyOf(pair), want = MANIFEST.pairs[key], dir = path.join(cacheRoot(), key);
  if (!(await stateOf(key)).downloaded) throw new Error('This model is not downloaded.');
  const files = {};
  for (const f of want.files) {
    const bytes = await fsp.readFile(path.join(dir, `${f.type}.bin`)).catch(() => null);
    if (!bytes || bytes.length !== f.rawSize || crypto.createHash('sha256').update(bytes).digest('hex') !== f.rawSha256) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw new Error('The model on this computer was damaged, so it was removed. Download it again.');
    }
    files[f.type] = bytes;
  }
  return { model: files.model, lex: files.lex ?? null, vocab: files.vocab ? [files.vocab] : [files.srcvocab, files.trgvocab], precision: want.precision };
}

// Removes every pair to or from a language, including those an older list named. No download starts meanwhile.
async function remove(lang) {
  if (job) throw new Error('A model is being downloaded. Remove the language when it has finished.');
  const me = job = { owner: null, canceled: false, abort: () => {} };
  try {
    await fsp.rm(path.join(cacheRoot(), `dict-${lang}`), { recursive: true, force: true });   // (its dictionary goes with it)
    for (const name of await fsp.readdir(cacheRoot()).catch(() => [])) {
      const [a, b, ...rest] = name.split('_');
      if (rest.length || !LANG.test(a) || !LANG.test(b ?? '') || (a !== lang && b !== lang)) continue;
      await fsp.rm(path.join(cacheRoot(), name), { recursive: true, force: true });
    }
  } finally {
    if (job === me) job = null;
  }
}

// Folders that a download stopped half-way (Inkwell closed, the computer went off) left behind.
async function sweep() {
  for (const name of await fsp.readdir(cacheRoot()).catch(() => [])) {
    if (name.startsWith(TMP)) await fsp.rm(path.join(cacheRoot(), name), { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- downloading ----------

let job = null;   // the download that is running: { owner, canceled, abort }
const STOPPED = () => new ModelError('Stopped.', { canceled: true });

// Streams one file into `file`, hashing it on the way. Refuses more bytes than the list says it has.
function fetchFile(url, file, f, me, onBytes) {
  return new Promise((resolve, reject) => {
    // (a dictionary comes from the npm registry, a model from Mozilla: the messages name the one asked)
    const site = f.package ? 'the npm registry' : "Mozilla's server";
    if (!allowedUrl(url)) { reject(new ModelError(`That address is not ${f.package ? "the npm registry's" : "Mozilla's"}, so Inkwell did not ask it.`)); return; }
    const hash = crypto.createHash('sha256');
    let req = null, out = null, done = false, stall = null, received = 0, sentAt = 0;
    const finish = err => {
      if (done) return;
      done = true;
      clearTimeout(stall);
      if (err) { try { req?.abort(); } catch {} out?.destroy(); reject(err); return; }
      out.end(() => resolve());
    };
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => finish(new ModelError('The download stopped. Check the internet connection and try again.')), STALL_TIMEOUT);
    };
    me.abort = () => finish(STOPPED());
    try {
      req = net.request({ method: 'GET', url, session: modelsSession(), redirect: 'error', credentials: 'omit', useSessionCookies: false, cache: 'no-store' });
      req.setHeader('User-Agent', USER_AGENT);
    } catch (err) {
      console.error('translation download:', err);
      finish(new ModelError(netMessage(err, site)));
      return;
    }
    req.on('response', res => {
      if (done) return;
      if (res.statusCode !== 200) {
        finish(new ModelError(res.statusCode === 404 || res.statusCode === 410
          ? `${f.package ? 'The npm registry no longer has this dictionary' : "Mozilla's server no longer has this model"}. A newer version of Inkwell knows where to find it.`
          : `${site[0].toUpperCase() + site.slice(1)} answered with an error (${res.statusCode}). Try again later.`));
        return;
      }
      const declared = Number(header(res, 'content-length'));
      if (Number.isSafeInteger(declared) && declared > 0 && declared !== f.size) { finish(new ModelError(MISMATCH)); return; }
      out = fs.createWriteStream(file, { flags: 'wx', mode: 0o600 });
      out.on('error', err => finish(new ModelError(err.code === 'ENOSPC' ? "There isn't enough free space for the model." : "Inkwell couldn't save the model.")));
      res.on('data', chunk => {
        if (done) return;
        received += chunk.length;
        if (received > f.size) { finish(new ModelError(MISMATCH)); return; }
        hash.update(chunk);
        if (!out.write(chunk)) { res.pause(); out.once('drain', () => res.resume()); }
        arm();
        const now = Date.now();
        if (now - sentAt >= 100) { sentAt = now; onBytes(received); }
      });
      res.on('end', () => {
        if (done) return;
        if (received !== f.size || hash.digest('hex') !== f.sha256) { finish(new ModelError(MISMATCH)); return; }
        onBytes(received);
        finish(null);
      });
      res.on('aborted', () => finish(new ModelError('The download was cut short. Try again.')));
      res.on('error', err => finish(new ModelError(netMessage(err, site))));
    });
    req.on('error', err => { if (!done) console.error('translation download:', err.message); finish(new ModelError(netMessage(err, site))); });
    arm();
    req.end();
  });
}

// Unpacks a downloaded file (Zstandard, as Mozilla serves it) and checks what comes out against the list.
async function unpack(zst, out, f) {
  const hash = crypto.createHash('sha256');
  let size = 0;
  const check = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      if (size > f.rawSize) { cb(new ModelError(MISMATCH)); return; }
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(fs.createReadStream(zst), zlib.createZstdDecompress(), check, fs.createWriteStream(out, { flags: 'wx', mode: 0o600 }));
  } catch (err) {
    if (err instanceof ModelError) throw err;
    if (err?.code === 'ENOSPC') throw new ModelError("There isn't enough free space for the model.");
    console.error('translation unpack:', err);
    throw new ModelError(MISMATCH);
  }
  if (size !== f.rawSize || hash.digest('hex') !== f.rawSha256) throw new ModelError(MISMATCH);
}

async function moveInto(dir, target) {
  let old = null;
  if (fs.existsSync(target)) { old = `${dir}-old`; await fsp.rename(target, old); }
  await fsp.rename(dir, target);
  if (old) await fsp.rm(old, { recursive: true, force: true }).catch(() => {});
}

// Downloads the pairs that are not on disk yet, one file at a time, then `dictLang`'s spelling dictionary if it is not
// either. onProgress gets the bytes so far of them all. A dictionary that cannot be had does not undo the models: the
// answer says so ({ ok: true, dictionary: false, dictReason }), and the copy is made without the spelling check.
async function download(pairs, onProgress = () => {}, owner = null, dictLang = null) {
  if (job) return { ok: false, reason: 'Another translation model is being downloaded or removed. Try again when it has finished.' };
  const me = job = { owner, canceled: false, abort: () => {} };
  let dir = null;
  try {
    await fsp.mkdir(cacheRoot(), { recursive: true });
    await sweep();
    const todo = [];
    for (const p of pairs) if (!(await stateOf(keyOf(p))).downloaded) todo.push(keyOf(p));
    const dict = dictLang && DICTS.langs[dictLang] && !(await dictState(dictLang)).downloaded ? DICTS.langs[dictLang] : null;
    const total = todo.reduce((s, k) => s + sizeOf(k), 0) + (dict ? dict.size : 0);
    let before = 0;
    onProgress({ received: 0, total });
    for (const key of todo) {
      dir = await fsp.mkdtemp(path.join(cacheRoot(), TMP));
      const record = { version: MANIFEST.pairs[key].version, files: {} };
      for (const f of MANIFEST.pairs[key].files) {
        const zst = path.join(dir, `${f.type}.zst`);
        if (me.canceled) throw STOPPED();
        await fetchFile(fileUrl(f), zst, f, me, n => onProgress({ received: before + n, total }));
        before += f.size;
        await unpack(zst, path.join(dir, `${f.type}.bin`), f);
        if (me.canceled) throw STOPPED();
        await fsp.rm(zst, { force: true });
        record.files[f.type] = { rawSize: f.rawSize, rawSha256: f.rawSha256 };
      }
      await fsp.writeFile(path.join(dir, DONE), JSON.stringify(record));
      await moveInto(dir, path.join(cacheRoot(), key));
      dir = null;
    }
    if (dict) {
      try {
        dir = await fsp.mkdtemp(path.join(cacheRoot(), TMP));
        const tgz = path.join(dir, 'package.tgz');
        if (me.canceled) throw STOPPED();
        await fetchFile(dictUrl(dict), tgz, dict, me, n => onProgress({ received: before + n, total }));
        // (unpacked in memory, within the sizes the list has; only the .aff, the .dic and the licence are kept)
        const files = dictionaryFiles(await fsp.readFile(tgz), dict);
        await fsp.rm(tgz, { force: true });
        for (const k of ['aff', 'dic']) await fsp.writeFile(path.join(dir, `dictionary.${k}`), files[k], { flag: 'wx', mode: 0o600 });
        if (files.license) await fsp.writeFile(path.join(dir, 'license.txt'), files.license, { flag: 'wx', mode: 0o600 });
        await fsp.writeFile(path.join(dir, DICT_DONE), JSON.stringify({ package: dict.package, version: dict.version, aff: dict.aff.sha256, dic: dict.dic.sha256 }));
        if (me.canceled) throw STOPPED();
        await moveInto(dir, path.join(cacheRoot(), `dict-${dictLang}`));
        dir = null;
      } catch (err) {
        if (err?.canceled) throw err;
        if (!(err instanceof ModelError)) console.error('dictionary download:', err?.message || err);
        return { ok: true, dictionary: false, dictReason: err instanceof ModelError ? err.message : "The spelling dictionary couldn't be read." };
      }
    }
    return { ok: true, ...(dictLang ? { dictionary: !!DICTS.langs[dictLang] } : {}) };
  } catch (err) {
    if (!(err instanceof ModelError)) console.error('translation download:', err);
    return { ok: false, canceled: !!err?.canceled, reason: reasonOf(err) };
  } finally {
    if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    if (job === me) job = null;
  }
}

// Stops the running download, if `owner` (a window's id) started it. main.js also calls this when that window closes.
function cancel(owner) {
  if (job && owner != null && job.owner === owner) { job.canceled = true; job.abort(); }
}

module.exports = { MANIFEST, DICTS, HOST, DICT_HOST, list, download, cancel, model, dictionary, remove, checkPair, checkPairs, checkLang, checkDictLang, allowedUrl, fileUrl, dictUrl, cacheRoot };
