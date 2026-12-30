// Builds the single-file web edition (dist-web/inkwell.html): the same app, with pdf.js, pdf-lib and the fonts
// loaded from public CDNs instead of src/vendor. This is the file published as the claude.ai artifact.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');

const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/';
const PDFLIB_TAG = '<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js" integrity="sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI" crossorigin="anonymous"></script>';
const FONTS_TAGS = [
  '<link rel="preconnect" href="https://fonts.googleapis.com">',
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Caveat:wght@600&family=Homemade+Apple&family=Instrument+Sans:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=Mrs+Saint+Delafield&family=Great+Vibes&family=Sacramento&family=Allura&family=Pinyon+Script&family=Alex+Brush&family=Herr+Von+Muellerhoff&family=La+Belle+Aurore&family=Dancing+Script:wght@600&family=Cedarville+Cursive&family=Monsieur+La+Doulaise&display=swap">',
].join('\n');

const html = read('src/index.html');
const css = read('src/styles.css');
let js = read('src/app.js');

function swap(text, from, to) {
  if (!text.includes(from)) throw new Error(`build-web: expected to find ${JSON.stringify(from)}`);
  return text.replace(from, to);
}
js = swap(js, "import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';", `import * as pdfjsLib from '${PDFJS_CDN}pdf.min.mjs';`);
js = swap(js, "const PDFJS_BASE = new URL('./vendor/pdfjs/', import.meta.url).href;", `const PDFJS_BASE = '${PDFJS_CDN}';`);
// cdnjs does not serve pdf.js's CMaps and standard fonts; jsDelivr serves the npm package as published
js = swap(js, 'const PDFJS_DATA = PDFJS_BASE;', "const PDFJS_DATA = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';");
// The natural voice and text recognition need the model files in src/vendor, which the web edition does not carry: it
// reads aloud with the system's voices and offers no recognition.
js = swap(js, "const LOCAL_MODELS_URL = new URL('./vendor/models.json', import.meta.url).href;", 'const LOCAL_MODELS_URL = null;');
if (js.includes('</script')) throw new Error('build-web: app.js contains "</script", which would end the inline script early');

const pick = (re, what) => { const m = html.match(re); if (!m) throw new Error(`build-web: no ${what} in src/index.html`); return m[1]; };
const title = pick(/<title>([^<]*)<\/title>/, 'title');
const body = pick(/<body>\n([\s\S]*?)\n\n<script src="vendor\/pdf-lib/, 'body markup');
const manifest = pick(/(<script type="application\/json" id="claude-artifacts-manifest">[^<]*<\/script>)/, 'artifact manifest');

// The artifact host wraps the page in its own document skeleton, so the page starts at <title>.
const page = [
  `<title>${title}</title>`,
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<meta name="claude:viewport-fit-sides" content="cover">',
  '<!-- Installable as a desktop app from the Claude desktop app. It needs no desktop permissions: files are opened with the system picker and saved through the downloads capability. -->',
  manifest,
  FONTS_TAGS,
  '<style>', css.trimEnd(), '</style>',
  '',
  body,
  '',
  PDFLIB_TAG,
  '<script type="module">', js.trimEnd(), '</script>',
  '',
].join('\n');

mkdirSync(join(root, 'dist-web'), { recursive: true });
writeFileSync(join(root, 'dist-web', 'inkwell.html'), page);
console.log(`build-web: wrote dist-web/inkwell.html (${(page.length / 1024).toFixed(0)} KB)`);
