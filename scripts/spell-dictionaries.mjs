// Pins the spelling dictionaries a translated copy is checked with (electron/spell-dictionaries.json): for each language
// a translation can go into that wooorm's dictionaries cover, the npm package's latest version, its tarball's size and
// SHA-256 (checked against the registry's sha512 integrity), and the size and SHA-256 of the .aff and .dic in it. Run
// by hand when the list should move on (`node scripts/spell-dictionaries.mjs`); the app downloads nothing until asked.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { untar } = require('../electron/spell-files.js');
const models = require('../electron/translation-models.json');
const REGISTRY = 'https://registry.npmjs.org/';
const targets = [...new Set(Object.keys(models.pairs).map(k => k.split('_')[1]))].sort();
const hash = (alg, b, enc = 'hex') => createHash(alg).update(b).digest(enc);
const get = async url => { const r = await fetch(url, { headers: { 'user-agent': 'Inkwell-PDF' } }); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r; };

const out = { base: REGISTRY, source: 'https://github.com/wooorm/dictionaries', langs: {} };
const scratch = mkdtempSync(join(tmpdir(), 'inkwell-dicts-'));
try {
  for (const lang of targets) {
    const name = `dictionary-${lang}`;
    let meta;
    try { meta = await (await get(`${REGISTRY}${name}/latest`)).json(); } catch { continue; }   // (no dictionary for it)
    const url = new URL(meta.dist.tarball);
    if (url.origin + '/' !== REGISTRY || !/^sha512-/.test(meta.dist.integrity || '')) throw new Error(`${name}: unexpected tarball ${url}`);
    const tgz = Buffer.from(await (await get(url.href)).arrayBuffer());
    if (`sha512-${hash('sha512', tgz, 'base64')}` !== meta.dist.integrity) throw new Error(`${name}: integrity mismatch`);
    const files = untar(tgz, n => /^package\/[^/]+\.(aff|dic)$/.test(n) || /^package\/licen[sc]e(\.md|\.txt)?$/i.test(n), 256 * 1048576);
    const pick = ext => [...files.keys()].filter(n => n.endsWith(ext));
    if (pick('.aff').length !== 1 || pick('.dic').length !== 1) { console.warn(`${name}: no single .aff and .dic, skipped`); continue; }
    const entry = f => ({ name: f.slice('package/'.length), size: files.get(f).length, sha256: hash('sha256', files.get(f)) });
    const lic = [...files.keys()].find(n => /licen[sc]e/i.test(n));
    out.langs[lang] = { package: name, version: meta.version, license: meta.license, path: url.pathname.slice(1), size: tgz.length, sha256: hash('sha256', tgz),
      aff: entry(pick('.aff')[0]), dic: entry(pick('.dic')[0]), ...(lic ? { licenseFile: entry(lic) } : {}) };
    console.log(lang, meta.version, meta.license, tgz.length);
  }
} finally { rmSync(scratch, { recursive: true, force: true }); }
writeFileSync(join(root, 'electron', 'spell-dictionaries.json'), JSON.stringify(out, null, 1) + '\n');
