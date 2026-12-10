// The natural read-aloud voice: the real Kokoro model, loaded from src/vendor in a module worker, speaks; Pause stops
// the audio clock, Resume starts it again and Stop ends the reading. A page in French goes to the system voice.
import { desktopBridge } from '../mocks.mjs';
import { sleep } from '../harness.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

// Records every AudioContext the page makes and every sentence it plays, with the samples' extent and loudness.
const AUDIO_SPY = `
window.__audio = { ctxs: [], played: [] };
const AC0 = window.AudioContext;
window.AudioContext = class extends AC0 { constructor(...a) { super(...a); window.__audio.ctxs.push(this); } };
const start0 = AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start = function (...a) {
  const d = this.buffer.getChannelData(0); let nz = 0, peak = 0;
  for (const v of d) { if (v !== 0) nz++; if (Math.abs(v) > peak) peak = Math.abs(v); }
  window.__audio.played.push({ when: a[0] || 0, now: this.context.currentTime, duration: this.buffer.duration, rate: this.buffer.sampleRate, len: d.length, nz, peak });
  return start0.apply(this, a);
};`;
const SYSTEM_VOICE = `
window.__spoken = [];
Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
  getVoices: () => [{ name: 'English', lang: 'en-US', voiceURI: 'en', default: true }, { name: 'Français', lang: 'fr-FR', voiceURI: 'fr', default: false }],
  speak(u) { window.__spoken.push([u.text, u.voice?.voiceURI, u.lang]); setTimeout(() => u.onend && u.onend(), 5); },
  cancel() {}, pause() {}, resume() {}, addEventListener() {},
} });
window.SpeechSynthesisUtterance = function (text) { this.text = text; };`;

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  // a click: the page may only start audio in answer to the person
  const gesture = async expr => { const r = await b.send('Runtime.evaluate', { expression: expr, userGesture: true, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
  const menuPick = label => gesture(`(() => { document.querySelector('#btnMore').click(); [...document.querySelectorAll('.menu .menu-item')].find(x => x.querySelector('.ml').textContent === ${JSON.stringify(label)}).click(); })()`);

  await open('app/index.html', { before: AUDIO_SPY + desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 3`);
  await ev(`localStorage.removeItem('inkwell.prefs'); localStorage.removeItem('inkwell.kokoroVoice')`);
  t.ok('voice: the page is cross-origin isolated (several threads for the model)', await ev('crossOriginIsolated') === true);

  // the model itself, in its worker: one short sentence
  const direct = await ev(`new Promise(res => {
    const w = new Worker('./voice-worker.js', { type: 'module' }), t0 = performance.now();
    w.onerror = e => res({ error: 'worker: ' + e.message });
    w.onmessage = ({ data }) => {
      if (data.type === 'ready') w.postMessage({ type: 'speak', id: 1, text: 'Hello from Inkwell.', voice: 'af_heart', speed: 1 });
      else if (data.type === 'audio') { let nz = 0, peak = 0; for (const v of data.samples) { if (v !== 0) nz++; peak = Math.max(peak, Math.abs(v)); } w.terminate(); res({ len: data.samples.length, rate: data.rate, nz, peak, ms: Math.round(performance.now() - t0) }); }
      else { w.terminate(); res({ error: data.message }); }
    };
    w.postMessage({ type: 'load', threads: 2 });
  })`);
  const secs = direct.len / direct.rate;
  t.ok('voice: Kokoro generates a short sentence offline', !direct.error && direct.rate === 24000 && direct.nz > direct.len * 0.9 && direct.peak > 0.05, JSON.stringify(direct));
  t.ok('voice: the sentence lasts as long as speech would (0.6 to 4 s)', secs > 0.6 && secs < 4, secs.toFixed(2) + ' s');

  // reading a page: sentence by sentence through the Web Audio API
  await menuPick('Read this page');
  await waitFor(`!document.querySelector('#readBar').hidden`);
  await waitFor(`window.__audio.played.length > 0`, 90000);
  const first = await ev(`window.__audio.played[0]`);
  t.ok('voice: Read this page plays the first sentence through Web Audio', first.nz > first.len * 0.9 && first.duration > 1 && first.duration < 15 && first.peak > 0.05, JSON.stringify(first));
  await waitFor(`(() => { const c = window.__audio.ctxs.at(-1); return c.state === 'running' && c.currentTime > window.__audio.played[0].when + 0.4; })()`, 30000);
  t.ok('voice: the status says which page is read', /Reading page 1/.test(await ev(`document.querySelector('#readStatus').textContent`)));

  // Pause freezes the audio clock; Resume runs it again
  await gesture(`document.querySelector('#readPause').click()`);
  await waitFor(`window.__audio.ctxs.at(-1).state === 'suspended'`, 5000);
  const t1 = await ev(`window.__audio.ctxs.at(-1).currentTime`); await sleep(900);
  const t2 = await ev(`window.__audio.ctxs.at(-1).currentTime`);
  t.ok('voice: Pause suspends the audio and the position stops', t2 === t1 && await ev(`document.querySelector('#readPause').textContent`) === 'Resume', `${t1} -> ${t2}`);
  await gesture(`document.querySelector('#readPause').click()`);
  await waitFor(`window.__audio.ctxs.at(-1).state === 'running'`, 5000);
  await sleep(700);
  const t3 = await ev(`window.__audio.ctxs.at(-1).currentTime`);
  t.ok('voice: Resume continues from the same place', t3 > t2 + 0.3 && await ev(`document.querySelector('#readPause').textContent`) === 'Pause', `${t2} -> ${t3}`);

  // the next sentence starts right as the one before ends, or, on a machine too slow to have it ready by then (a
  // two-core CI runner), as soon as it is ready: it never overlaps the one before and never waits longer than it must
  await waitFor(`window.__audio.played.length > 1`, 60000);
  const two = await ev(`window.__audio.played.slice(0, 2)`), end1 = two[0].when + two[0].duration;
  t.ok('voice: the next sentence starts as the one before ends, or as soon as it is ready', two[1].when >= end1 - 0.01 && two[1].when - Math.max(end1, two[1].now) < 0.1, JSON.stringify(two.map(x => [x.when.toFixed(2), x.now.toFixed(2), x.duration.toFixed(2)])));

  // Stop ends it
  await gesture(`document.querySelector('#readStop').click()`);
  const n = await ev(`window.__audio.played.length`); await sleep(1500);
  t.ok('voice: Stop ends the reading', await ev(`document.querySelector('#readBar').hidden && window.__audio.ctxs.at(-1).state === 'closed'`) && await ev(`window.__audio.played.length`) === n);
  t.ok('voice: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp'); t.ok('voice: no CSP violations', csp.length === 0, csp.join(' | '));

  // a page in French: the system's French voice reads it, after a note that says so
  await open('app/index.html', { before: AUDIO_SPY + SYSTEM_VOICE + desktopBridge({ ready: ['french'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 1`);
  await sleep(300);
  await menuPick('Read this page');
  await waitFor(`window.__spoken.length > 0 && document.querySelector('#readBar').hidden`, 30000);
  const spoken = await ev(`window.__spoken`);
  t.ok('voice: a French page goes to a French system voice', spoken.length > 0 && spoken.every(s => s[1] === 'fr' && s[2] === 'fr') && /rapport annuel/.test(spoken.map(s => s[0]).join(' ')), JSON.stringify(spoken).slice(0, 200));
  t.ok('voice: ...with a note that a system voice reads it', /system voice/.test(await ev(`[...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' ')`)));
  t.ok('voice: ...and nothing through the natural voice', await ev(`window.__audio.played.length`) === 0);

  // reading to the end through an English page, then a French one: the view follows the voice and stays on page 2
  await open('app/index.html', { before: AUDIO_SPY + SYSTEM_VOICE.replace('setTimeout(() => u.onend && u.onend(), 5)', 'setTimeout(() => u.onend && u.onend(), 2500)') + desktopBridge({ ready: ['mixed'] }) + PAGE_HELPERS });
  await waitFor(`document.querySelectorAll('#pages .page').length === 2`);
  await sleep(300);
  await menuPick('Read to the end');
  await waitFor(`window.__audio.played.length === 1`, 90000);
  await waitFor(`window.__spoken.length > 0`, 60000);
  await sleep(600);
  const during = await ev(`({ status: document.querySelector('#readStatus').textContent, page: document.querySelector('#pageNum').value, natural: window.__audio.played.length })`);
  t.ok('voice: reading to the end goes from the natural voice to the system voice and stays on the new page', during.status === 'Reading page 2' && during.page === '2' && during.natural === 1, JSON.stringify(during));
  await waitFor(`document.querySelector('#readBar').hidden`, 30000);
}
