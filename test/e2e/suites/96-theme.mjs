// The Morax theme: parchment and bronze (light), obsidian and gold (dark), from the logo (build/icon.svg). Checks that
// the colour tokens pass WCAG AA for the pairs the chrome uses, that the window's own title-bar colours follow them,
// that the title bar carries the logo's artwork, and that nothing blue is left in the chrome of either theme.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sleep } from '../harness.mjs';
import { desktopBridge } from '../mocks.mjs';
import { PAGE_HELPERS } from './30-comments.mjs';

const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// The token blocks of styles.css: :root (light) and [data-theme="dark"], as name -> #RRGGBB.
function tokens(css, selector) {
  const at = css.indexOf(selector + '{');
  const block = css.slice(at, css.indexOf('}', at));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):(#[0-9A-Fa-f]{6})/g)].map(m => [m[1], m[2].toUpperCase()]));
}

export async function run(b, t) {
  const { ev, waitFor, open } = b;
  const css = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8');
  const light = tokens(css, ':root'), dark = { ...light, ...tokens(css, ':root[data-theme="dark"]') };
  // text and its backgrounds: plain and muted text, bronze/gold links and the chosen tool on the chrome, the desk and
  // --ink-soft, the primary button, danger text, and the tool-in-hand underline (3:1, a UI part)
  const PAIRS = [['text', 'chrome', 4.5], ['text', 'chrome-2', 4.5], ['text', 'desk', 4.5], ['muted', 'chrome', 4.5], ['muted', 'chrome-2', 4.5],
    ['muted', 'desk', 4.5], ['muted', 'ink-soft', 4.5], ['ink', 'chrome', 4.5], ['ink', 'chrome-2', 4.5], ['ink', 'desk', 4.5], ['ink', 'ink-soft', 4.5],
    ['on-ink', 'ink', 4.5], ['on-ink', 'ink-hover', 4.5], ['danger', 'chrome', 4.5], ['chrome', 'text', 4.5], ['gold', 'ink-soft', 3], ['gold', 'chrome', 3]];
  for (const [name, set] of [['light', light], ['dark', dark]]) {
    const bad = PAIRS.filter(([a, c, need]) => !(set[a] && set[c]) || contrast(set[a], set[c]) < need).map(([a, c]) => `${a} on ${c}: ${set[a] && set[c] ? contrast(set[a], set[c]).toFixed(2) : 'missing'}`);
    t.ok(`theme: ${name}: text and controls pass WCAG AA`, !bad.length, bad.join(', '));
  }
  // what is drawn over the white page (selection, handles, Edit text outlines) in both themes
  const inkPaper = light['ink-paper'];
  t.ok('theme: outlines drawn over the page stand out from white paper (3:1)', !!inkPaper && contrast(inkPaper, '#FFFFFF') >= 3 && !tokens(css, ':root[data-theme="dark"]')['ink-paper'], inkPaper);
  const main = readFileSync(join(ROOT, 'electron', 'main.js'), 'utf8');
  const tb = /const TITLE_COLORS = \{ light: \{ color: '(#\w+)', symbolColor: '(#\w+)' \}, dark: \{ color: '(#\w+)', symbolColor: '(#\w+)' \} \};/.exec(main);
  t.ok("theme: the window's own title-bar colours are the top bar's (--chrome, --text)", !!tb && tb[1] === light.chrome && tb[2] === light.text && tb[3] === dark.chrome && tb[4] === dark.text, tb?.slice(1).join(' '));
  // the title bar's mark is build/icon.svg's artwork: the same shapes, under ids of its own
  const icon = readFileSync(join(ROOT, 'build', 'icon.svg'), 'utf8'), html = readFileSync(join(ROOT, 'src', 'index.html'), 'utf8');
  const shapes = s => [...s.matchAll(/<(path|circle|rect)\b[^>]*?\b(d|r|width)="([^"]+)"/g)].map(m => m[1] + ':' + m[3]).join('|');
  const mark = /<svg class="logo"[\s\S]*?<\/svg>/.exec(html)?.[0] || '';
  t.ok('theme: the title bar shows the logo (build/icon.svg)', !!mark && shapes(mark) === shapes(icon) && !/2B4BD2|lg-tile/.test(html), shapes(mark).slice(0, 120));

  // ---- the chrome of both themes, with a document open and All tools showing: nothing blue
  for (const theme of ['light', 'dark']) {
    await open('app/index.html', { before: `localStorage.setItem('inkwell.prefs', JSON.stringify({ theme: '${theme}' })); localStorage.setItem('inkwell.toolsPanel', 'false');\n` + desktopBridge({ ready: ['basic'] }) + PAGE_HELPERS });
    await waitFor(`document.querySelectorAll('#pages .page .textLayer span').length > 0`);
    await ev(`document.querySelector('#btnMoreTools').click()`);
    await waitFor(`!!document.querySelector('.tool-tile')`); await sleep(300);
    const blue = await ev(`(() => {
      const rgb = v => (v.match(/rgba?\\(([^)]+)\\)/) || [])[1]?.split(/[ ,\\/]+/).map(Number);
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        // the pages themselves, and colour choices (swatches, pickers, stamps): the document's colours, not the chrome's
        if (el.closest('#pages, .sw, .swatches, .cpick, .stamp-grid, svg.logo, .home-logo, .sprite')) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        for (const prop of ['color', 'background-color', 'border-top-color', 'outline-color']) {
          const c = rgb(cs[prop]); if (!c || c[3] === 0) continue;
          if (c[2] > c[0] + 40 && c[2] > c[1] + 20) out.push((el.id || el.className || el.tagName) + ' ' + prop + ' ' + cs[prop]);
        }
      }
      return [...new Set(out)].slice(0, 8);
    })()`);
    t.ok(`theme: ${theme}: no blue left in the chrome`, !blue.length, blue.join(' | '));
  }
}
