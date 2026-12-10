// The natural read-aloud voice: Kokoro-82M (kokoro-js on transformers.js / ONNX Runtime Web), run in this module
// worker so generating speech never blocks the page. Everything it loads is in ./vendor (scripts/vendor.mjs); it
// never touches the network. The page sends { type: 'load', threads } once, then { type: 'speak', id, text, voice,
// speed } for each sentence, and gets back { type: 'audio', id, samples: Float32Array, rate } or
// { type: 'error', id, message }. The page may run two of these at once: on a CPU, two sentences generated side by
// side come out faster than one sentence on twice the threads.
import { env } from './vendor/kokoro/js/transformers.min.js';
import { KokoroTTS } from './vendor/kokoro/js/kokoro.js';

const VENDOR = new URL('./vendor/', import.meta.url).href;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = VENDOR;          // the model id 'kokoro' is ./vendor/kokoro/ (config, tokenizer, onnx/)
env.useBrowserCache = false;          // the files are already on disk; no second copy in the Cache API
env.backends.onnx.wasm.wasmPaths = VENDOR + 'kokoro/js/';

let ttsP = null;
const load = () => (ttsP ??= KokoroTTS.from_pretrained('kokoro', { dtype: 'q8', device: 'wasm' }).catch(e => { ttsP = null; throw e; }));

// One request at a time, in the order they came: the page asks for the next sentence while the last one plays.
let chain = Promise.resolve();
self.onmessage = ({ data: m }) => {
  if (m?.type === 'load') {
    // Several threads need a cross-origin isolated page (COOP + COEP, see electron/protocol.js); otherwise one.
    env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, m.threads | 0)) : 1;
    chain = chain.then(async () => {
      try { await load(); self.postMessage({ type: 'ready', threads: env.backends.onnx.wasm.numThreads }); }
      catch (e) { self.postMessage({ type: 'error', id: null, message: String(e?.message || e) }); }
    });
  } else if (m?.type === 'speak') {
    chain = chain.then(async () => {
      try {
        const tts = await load();
        const audio = await tts.generate(String(m.text), { voice: m.voice, speed: m.speed });
        const samples = audio.audio instanceof Float32Array ? audio.audio : Float32Array.from(audio.audio);
        self.postMessage({ type: 'audio', id: m.id, samples, rate: audio.sampling_rate }, [samples.buffer]);
      } catch (e) {
        self.postMessage({ type: 'error', id: m.id, message: String(e?.message || e) });
      }
    });
  }
};
