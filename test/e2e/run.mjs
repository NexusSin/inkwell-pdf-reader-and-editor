// Runs every suite in test/e2e/suites (or the ones named on the command line) against src/ in headless Chrome.
//   npm test                 all suites
//   npm test -- print boot   only those suites
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, reporter } from './harness.mjs';
import { buildFixtures, buildBrowserFixtures } from './fixtures.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'suites');
const wanted = process.argv.slice(2);
const files = readdirSync(dir).filter(f => f.endsWith('.mjs')).sort().filter(f => !wanted.length || wanted.includes(f.replace(/\.mjs$/, '')));
await buildFixtures();
const t = reporter();
const b = await launch();
try {
  await buildBrowserFixtures(b);
  for (const f of files) {
    const suite = await import(pathToFileURL(join(dir, f)).href);
    try { await suite.run(b, t); } catch (e) { t.ok(`${f}: suite crashed`, false, e.message); }
  }
} finally { b.close(); }
process.exitCode = t.print() ? 1 : 0;
