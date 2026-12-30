'use strict';
// Translation, off the page's thread (src/app.js, "translate"). Bergamot is Mozilla's port of the Marian translation
// engine to WebAssembly, as Firefox Translations runs it (vendor/bergamot, scripts/translation.mjs). The page hands over
// the model files it got from the desktop app's bridge, then paragraphs to translate; nothing here uses the network.
// A pair without English goes through English, with two models. Every message carries an id, echoed in the answer.
/* global loadBergamot */
importScripts('./vendor/bergamot/bergamot-translator.js');

// The alignment Bergamot needs for each kind of file in its memory (Firefox's MODEL_FILE_ALIGNMENTS).
const ALIGN = { model: 256, lex: 64, vocab: 64 };
let engine = null;        // a promise of the WebAssembly module
let service = null;
const models = new Map(); // "fr_en" -> TranslationModel

function start() {
  engine ??= fetch('./vendor/bergamot/bergamot-translator.wasm')
    .then(r => { if (!r.ok) throw new Error(`The translation engine is missing (HTTP ${r.status}).`); return r.arrayBuffer(); })
    .then(wasmBinary => new Promise((resolve, reject) => {
      const mod = loadBergamot({
        wasmBinary,
        INITIAL_MEMORY: 41943040,   // 40 MiB to start with, as in Firefox: it grows with the models
        print: () => {}, printErr: () => {},
        onAbort: () => reject(new Error('The translation engine could not start.')),
        // a microtask first, so that `mod` is assigned (Firefox does the same)
        onRuntimeInitialized: () => Promise.resolve().then(() => { service = new mod.BlockingService({ cacheSize: 0 }); resolve(mod); }),
      });
    }));
  return engine;
}

// Marian reads its options as YAML; this is Firefox's configuration for its models, with the same whitespace.
function config(precision) {
  const o = {
    'beam-size': '1', normalize: '1.0', 'word-penalty': '0', 'max-length-break': '128', 'mini-batch-words': '1024',
    workspace: '128', 'max-length-factor': '2.0', 'skip-cost': 'true', 'cpu-threads': '0', quiet: 'true',
    'quiet-translation': 'true', 'gemm-precision': precision === 'int8shiftAll' ? 'int8shiftAll' : 'int8shiftAlphaAll', alignment: 'soft',
  };
  const indent = '            ';
  return '\n' + Object.entries(o).map(([k, v]) => `${indent}${k}: ${v}\n`).join('') + indent;
}

function aligned(mod, bytes, align) {
  const mem = new mod.AlignedMemory(bytes.byteLength, align);
  mem.getByteArrayView().set(bytes);
  return mem;
}

async function load({ key, from, to, files, precision }) {
  const mod = await start();
  if (models.has(key)) return;
  const vocabs = new mod.AlignedMemoryList();
  for (const v of files.vocab) vocabs.push_back(aligned(mod, new Uint8Array(v), ALIGN.vocab));
  const model = new mod.TranslationModel(from, to, config(precision), aligned(mod, new Uint8Array(files.model), ALIGN.model),
    files.lex ? aligned(mod, new Uint8Array(files.lex), ALIGN.lex) : null, vocabs, null);
  models.set(key, model);
}

// Frees the models the page no longer needs, so the next language has the memory.
function keepOnly(keys) {
  for (const [key, m] of models) if (!keys.includes(key)) { try { m.delete(); } catch { /* already gone */ } models.delete(key); }
}

// html: the texts are HTML fragments (inline tags around styled words), and Bergamot puts each tag around the words
// its own words became, as Firefox does for web pages.
async function translate({ keys, texts, html = false }) {
  const mod = await start();
  const chain = keys.map(k => models.get(k));
  if (!chain.length || chain.length > 2 || chain.some(m => !m)) throw new Error('The model for these languages is not loaded.');
  // Bergamot stops on an empty message, so only the texts with something in them go in.
  const out = texts.map(() => ''), at = [];
  const messages = new mod.VectorString(), options = new mod.VectorResponseOptions();
  let responses = null;
  try {
    texts.forEach((t, i) => {
      if (typeof t !== 'string' || !t.trim()) return;
      at.push(i); messages.push_back(t);
      options.push_back({ qualityScores: false, alignment: !!html, html: !!html });
    });
    if (!at.length) return out;
    responses = chain.length === 1 ? service.translate(chain[0], messages, options) : service.translateViaPivoting(chain[0], chain[1], messages, options);
    at.forEach((i, j) => { out[i] = responses.get(j).getTranslatedText(); });
    return out;
  } finally {
    messages.delete(); options.delete(); responses?.delete();
  }
}

self.onmessage = async ({ data: m }) => {
  try {
    if (m?.type === 'start') { await start(); postMessage({ type: 'ok', id: m.id }); }
    else if (m?.type === 'load') { await load(m); postMessage({ type: 'ok', id: m.id }); }
    else if (m?.type === 'keep') { keepOnly(m.keys || []); postMessage({ type: 'ok', id: m.id }); }
    else if (m?.type === 'translate') postMessage({ type: 'ok', id: m.id, texts: await translate(m) });
  } catch (e) {
    postMessage({ type: 'error', id: m?.id ?? null, message: String(e?.message || e) });
  }
};
