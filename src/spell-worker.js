'use strict';
// Spelling, off the page's thread (src/app.js, "spelling"): a translated copy's words checked against a Hunspell
// dictionary (nspell, vendor/nspell) that the desktop app downloaded with the language's model. The page hands over
// the .aff and .dic, then words; nothing here uses the network. Every message carries an id, echoed in the answer. The
// page ends this worker when an answer is late: a dictionary's rules, from outside, could make it slow.
/* global nspell */
importScripts('./vendor/nspell/nspell.js');

// (suggest, which cannot be stopped part way, only for words of up to 25 letters)
const LIMIT = { aff: 8 * 1048576, dic: 48 * 1048576, word: 40, words: 20000, alphabet: 64, twoMissing: 20, suggest: 25, budgetMs: 250 };
let spell = null, alphabet = 'abcdefghijklmnopqrstuvwxyz';

// The letters a word may be missing: the dictionary's TRY line (the letters it suggests with), else a to z.
function letters(aff) {
  const m = /^TRY\s+(\S+)/m.exec(aff);
  const own = m ? [...new Set([...m[1].toLowerCase()].filter(c => /\p{L}/u.test(c)))].join('') : '';
  return (own || alphabet).slice(0, LIMIT.alphabet);
}

// Whether a word the dictionary lacks is still a word: a known word with a common prefix or ending ("un" +
// "contained", "genome" + "ic", "topology" as "topologies"), or the British spelling of a known American one
// ("neighbouring", "modelling"). Such a word is left as it is. (Only English endings and spellings, which is where the
// dictionaries miss most; in another language these rarely match.)
const PREFIXES = ['un', 'non', 're', 'pre', 'multi', 'inter', 'intra', 'super', 'sub', 'co', 'micro', 'macro', 'bio', 'neuro', 'hyper', 'ultra', 'semi', 'auto', 'meta', 'cross', 'over', 'under', 'out', 'anti', 'pseudo', 'quasi', 'nano', 'mega', 'giga'];
const ENDINGS = [['ies', ['y']], ['es', ['', 'e']], ['s', ['']], ['ed', ['', 'e']], ['ing', ['', 'e']], ['ers', ['', 'e']], ['er', ['', 'e']], ['ics', ['', 'e', 'ic']], ['ic', ['', 'e', 'y']],
  ['ally', ['al', 'ic']], ['al', ['', 'e']], ['ly', ['', 'le']], ['ness', ['', 'y']], ['less', ['']], ['ism', ['', 'e']], ['ists', ['', 'e', 'y']], ['ist', ['', 'e', 'y']]];
const BRITISH = [[/our(s|ed|ing|ite|ites|able)?$/, 'or$1'], [/our(?=[a-z])/, 'or'], [/is(e|es|ed|ing|ation|ations)$/, 'iz$1'], [/ys(e|es|ed|ing)$/, 'yz$1'], [/ll(ed|ing|er|ers)$/, 'l$1'], [/tre(s)?$/, 'ter$1'], [/ogue(s)?$/, 'og$1'], [/ence$/, 'ense'], [/mme(s)?$/, 'm$1']];
function plausible(low, known) {
  for (const p of PREFIXES) if (low.length - p.length >= 4 && low.startsWith(p) && known(low.slice(p.length).replace(/^-/, ''))) return true;
  for (const [end, stems] of ENDINGS) {
    if (!low.endsWith(end) || low.length - end.length < 3) continue;
    const stem = low.slice(0, -end.length);
    if (stems.some(x => known(stem + x)) || (/(.)\1$/.test(stem) && known(stem.slice(0, -1)))) return true;
  }
  return BRITISH.some(([re, to]) => re.test(low) && known(low.replace(re, to)));
}

// What the page needs to decide about one word: whether it is a word; if not, the dictionary's suggestions, and the
// words one letter away by a letter missing (one or, for a longer word, two) or a letter doubled. Each word has a time
// budget: past it, the rest is left out.
function look(w) {
  if (typeof w !== 'string' || !w || w.length > LIMIT.word) return { w, ok: true };
  if (spell.correct(w)) return { w, ok: true };
  const t0 = Date.now(), late = () => Date.now() - t0 > LIMIT.budgetMs;
  const low = w.toLowerCase(), known = x => spell.correct(x) || (x !== x.toLowerCase() && spell.correct(x.toLowerCase()));
  if (plausible(low, known)) return { w, ok: true, plausible: true };
  const missing = [], doubled = [], missing2 = [];
  for (let i = 0; i <= low.length && !late(); i++) for (const c of alphabet) { const x = low.slice(0, i) + c + low.slice(i); if (known(x) && !missing.includes(x)) missing.push(x); }
  for (let i = 1; i < low.length; i++) if (low[i] === low[i - 1]) { const x = low.slice(0, i) + low.slice(i + 1); if (known(x) && !doubled.includes(x)) doubled.push(x); }
  let sugg = [];
  if (!late() && w.length <= LIMIT.suggest) { try { sugg = spell.suggest(w).slice(0, 8); } catch { sugg = []; } }
  // (two letters missing, "hieraries" for "hierarchies", only where nothing nearer is found)
  if (!missing.length && !doubled.length && low.length <= LIMIT.twoMissing) {
    outer: for (let i = 0; i <= low.length; i++) {
      for (const a of alphabet) {
        if (late() || missing2.length > 2) break outer;
        const one = low.slice(0, i) + a + low.slice(i);
        for (let j = i + 1; j <= one.length; j++) for (const b of alphabet) { const x = one.slice(0, j) + b + one.slice(j); if (known(x) && !missing2.includes(x)) missing2.push(x); }
      }
    }
  }
  return { w, ok: false, sugg, missing, doubled, missing2, partial: late() };
}

self.onmessage = ({ data: m }) => {
  const reply = (out, transfer) => self.postMessage({ id: m?.id, ...out }, transfer || []);
  try {
    if (m?.type === 'load') {
      const aff = typeof m.aff === 'string' ? m.aff : new TextDecoder().decode(m.aff), dic = typeof m.dic === 'string' ? m.dic : new TextDecoder().decode(m.dic);
      if (aff.length > LIMIT.aff || dic.length > LIMIT.dic) throw new Error('The dictionary is too large.');
      if (!/^\s*\d+\s*$/m.test(dic.slice(0, 64))) throw new Error('The dictionary is not a Hunspell dictionary.');
      spell = nspell(aff, dic);
      alphabet = letters(aff);
      reply({ type: 'loaded' });
    } else if (m?.type === 'look') {
      if (!spell) throw new Error('No dictionary is loaded.');
      if (!Array.isArray(m.words) || m.words.length > LIMIT.words) throw new Error('Too many words.');
      reply({ type: 'looked', res: m.words.map(look) });
    } else throw new Error('Unknown request.');
  } catch (e) { reply({ type: 'error', message: e?.message || String(e) }); }
};
