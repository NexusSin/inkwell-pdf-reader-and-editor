// The Kokoro-82M voice model for read aloud, fetched from Hugging Face at a fixed revision when the app is vendored
// (scripts/vendor.mjs). Every file is checked against the SHA-256 below and the build stops on a mismatch. Downloads
// are kept in a cache outside src/ (node_modules/.cache/inkwell, or INKWELL_MODEL_CACHE), named by their hash, so a
// second `npm run vendor` reads them from there instead of the network. Nothing is fetched at run time.
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const KOKORO_REPO = 'onnx-community/Kokoro-82M-v1.0-ONNX';
// The repository's commit of 8 February 2025 (Kokoro v1.0). A commit hash, so the files cannot change under us.
export const KOKORO_REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';

// The English voices kokoro-js offers (American: af_/am_, British: bf_/bm_). Each file is 522,240 bytes.
export const KOKORO_VOICES = {
  af_heart: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
  af_alloy: 'c4a6b876047fd7fb472edf4ebd63cfac7c3b958a7cae7c106e8f038ca6308c45',
  af_aoede: '4a004c33430762e2461eedb2013fad808ef4ab3121f5300f554476caf58d8361',
  af_bella: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
  af_jessica: 'a240a5e3c15b43563d6e923bdca8ef5613a23471d9b77653694012435df23bd8',
  af_kore: '9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e',
  af_nicole: 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a',
  af_nova: '18778272caa0d0eebaea251c35fd635f038434f9eee5e691d02a174bd328414f',
  af_river: '00a2bcf82b1d86e8f19902ede58c65ccf6c0e43b44b7d74fad54e5d8933c9c30',
  af_sarah: '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a',
  af_sky: '4435255c9744f3f31659e0d714ab7689bf65d9e77ec1cce060f083912614f0b9',
  am_adam: '162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716',
  am_echo: '3968b92c3c4cd1c4416dbded36c13eaa388a90d5788d02a13e4d781f5f8cf3c3',
  am_eric: 'e8b5be17edd1e3636901ce7598baafe2dc8dd8ff707a0c23bf9e461add7e2832',
  am_fenrir: 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43',
  am_liam: '52403be32fd047c6a44517cb0bcd6b134f2a18baa73e70ef41651e0eab921ade',
  am_michael: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
  am_onyx: 'da5d135b424164916d75a68ffb4c2abce3d7d5ccc82dd1ee6cf447ce286145e6',
  am_puck: 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0',
  am_santa: '61150cf726ab6c5ed7a99f90a304f91f5a72c00c592e89ec94e5df11c319227a',
  bf_alice: '08afa6ba24da61ea5e8efa139e5aadc938d83f0a6da5a900adaf763ac1da5573',
  bf_emma: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
  bf_isabella: '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f',
  bf_lily: '5e0ee32ebe64a467124976b14e69590746f1c4ce41a12b587a50c862edfea335',
  bm_daniel: '6b3194bbceffb746733cbc22c8f593dd44e401a71d53895a2dca891bc595a1e8',
  bm_fable: 'f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1',
  bm_george: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
  bm_lewis: 'b8f671cef828c30e66fdf0b0756a76bba58f6bb3398cbbf27058642acbcedb97',
};

// path in the repository -> [size in bytes, SHA-256]. onnx/model_quantized.onnx is the 8-bit ("q8") model.
export const KOKORO_FILES = {
  'config.json': [44, 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f'],
  'tokenizer.json': [3497, '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34'],
  'tokenizer_config.json': [113, 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20'],
  'onnx/model_quantized.onnx': [92361116, 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478'],
  ...Object.fromEntries(Object.entries(KOKORO_VOICES).map(([v, sha]) => [`voices/${v}.bin`, [522240, sha]])),
};

// sha256Of and download are shared with scripts/translation.mjs, which pins the translation engine the same way.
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

// Copies every model file into outDir (src/vendor/kokoro), downloading what the cache does not hold yet.
export async function fetchKokoro(outDir, cacheDir, log = console.log) {
  mkdirSync(cacheDir, { recursive: true });
  let fetched = 0;
  for (const [file, [size, sha]] of Object.entries(KOKORO_FILES)) {
    const cached = join(cacheDir, `${sha}`);
    let ok = existsSync(cached) && statSync(cached).size === size && await sha256Of(cached) === sha;
    if (!ok) {
      rmSync(cached, { force: true });
      if (size > 1e6) log(`vendor: downloading ${file} (${(size / 1048576).toFixed(0)} MB) from huggingface.co/${KOKORO_REPO}`);
      await download(`https://huggingface.co/${KOKORO_REPO}/resolve/${KOKORO_REVISION}/${file}`, cached, size, sha);
      fetched++;
    }
    const dest = join(outDir, file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(cached, dest);
  }
  return { files: Object.keys(KOKORO_FILES).length, fetched };
}
