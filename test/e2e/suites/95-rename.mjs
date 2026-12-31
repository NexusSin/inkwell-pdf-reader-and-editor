// Morax was called Inkwell PDF up to 1.4.0. These check, in Node, what moves an install over: its settings folder,
// its place as the default PDF app on Linux and an old "just for me" install's leftovers (electron/migrate.js), the
// .deb's replacement of the old package (electron-builder.yml, scripts/make-compat-deb.sh), and the release's copies
// under the file names Inkwell 1.4.0's updater looks for (.github/workflows/release.yml).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../harness.mjs';

const require = createRequire(import.meta.url);
const migrate = require('../../../electron/migrate.js');

// What Inkwell PDF 1.4.0's updater asks a release for (electron/updater.js at tag v1.4.0, assetName()), copied here
// because that version is out in the world and will not change.
const OLD_ASSET = { windows: () => 'Inkwell-PDF-Setup.exe', deb: v => `inkwell-pdf_${v}_amd64.deb`, appimage: () => 'Inkwell-PDF-x86_64.AppImage' };

export async function run(_b, t) {
  const tmp = mkdtempSync(join(tmpdir(), 'morax-rename-test-'));
  try {
    // ---- the settings folder: moved whole, once, never merged into a Morax folder that is there
    const appData = join(tmp, 'config'), from = migrate.oldUserData(appData), to = join(appData, 'Morax');
    mkdirSync(join(from, 'translation-models', 'fr_en'), { recursive: true });
    writeFileSync(join(from, 'recent.json'), '["/home/x/a.pdf"]');
    writeFileSync(join(from, 'translation-models', 'fr_en', 'pair.json'), '{}');
    const first = migrate.moveUserData({ from, to }), second = migrate.moveUserData({ from, to });
    t.ok('rename: the Inkwell PDF settings folder is moved to Morax\'s on the first start, whole', first && !existsSync(from) && readFileSync(join(to, 'recent.json'), 'utf8') === '["/home/x/a.pdf"]'
      && existsSync(join(to, 'translation-models', 'fr_en', 'pair.json')), JSON.stringify({ first, left: existsSync(from) }));
    t.ok('rename: on the second start nothing moves', second === false);
    mkdirSync(from); writeFileSync(join(from, 'other.json'), '{}');
    t.ok('rename: an old folder is never merged into a Morax folder that exists', migrate.moveUserData({ from, to }) === false && existsSync(join(from, 'other.json')) && !existsSync(join(to, 'other.json')));

    // ---- Linux: the default PDF app, and an old "just for me" install's leftovers
    const home = join(tmp, 'home'), data = join(home, '.local', 'share'), sys = join(tmp, 'usr-share');
    const leftovers = [join(data, 'applications', 'inkwell-pdf.desktop'), join(data, 'icons', 'hicolor', '48x48', 'apps', 'inkwell-pdf.png'), join(data, 'thumbnailers', 'inkwell-pdf.thumbnailer')];
    const setup = () => { for (const f of leftovers) { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, 'x'); }
      mkdirSync(join(home, '.local', 'bin'), { recursive: true }); rmSync(join(home, '.local', 'bin', 'inkwell-pdf'), { force: true });
      symlinkSync(join(home, '.local', 'opt', 'inkwell-pdf', 'inkwell-pdf'), join(home, '.local', 'bin', 'inkwell-pdf')); };
    mkdirSync(join(sys, 'applications'), { recursive: true }); writeFileSync(join(sys, 'applications', 'morax.desktop'), '[Desktop Entry]');
    let calls = [], dflt = 'inkwell-pdf.desktop';
    const xdgMime = async (_cmd, args) => { calls.push(args.join(' ')); if (args[0] === 'query') return dflt; dflt = args[1]; return ''; };
    setup();
    const did = await migrate.linuxDesktop({ home, dataHome: data, dataDirs: [sys], execPath: '/opt/Morax/morax', appImage: undefined, xdgMime });
    t.ok('rename: where Inkwell was the default PDF app, Morax becomes it (xdg-mime, as the setup wizard does)', dflt === 'morax.desktop' && did.includes('default') && calls.includes('default morax.desktop application/pdf'), JSON.stringify({ did, calls }));
    t.ok('rename: an old "just for me" install\'s menu entry, icons, thumbnailer and command go', leftovers.every(f => !existsSync(f)) && !existsSync(join(home, '.local', 'bin', 'inkwell-pdf')), JSON.stringify(did));
    calls = []; dflt = 'org.gnome.Evince.desktop';
    await migrate.linuxDesktop({ home, dataHome: data, dataDirs: [sys], execPath: '/opt/Morax/morax', xdgMime });
    t.ok('rename: another default PDF app is left as it is', dflt === 'org.gnome.Evince.desktop' && !calls.some(c => c.startsWith('default')), JSON.stringify(calls));
    setup(); dflt = 'inkwell-pdf.desktop';
    const kept = await migrate.linuxDesktop({ home, dataHome: data, dataDirs: [sys], execPath: '/tmp/.mount_x/morax', appImage: join(home, '.local', 'opt', 'inkwell-pdf', 'Inkwell-PDF-x86_64.AppImage'), xdgMime });
    t.ok('rename: an old install that the old updater turned into Morax keeps its working menu entry', leftovers.every(f => existsSync(f)) && !kept.some(x => x.includes('applications')), JSON.stringify(kept));

    // ---- the .deb: morax replaces inkwell-pdf; the old command starts Morax
    const builder = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8');
    const fpm = builder.slice(builder.indexOf('  fpm:')).split('\n').slice(1).filter(l => /^\s+- /.test(l)).map(l => l.replace(/^\s+- /, ''));
    const pair = flag => fpm[fpm.indexOf(flag) + 1];
    t.ok('rename: the morax package conflicts with, replaces and provides inkwell-pdf', builder.includes('packageName: morax') && ['--conflicts', '--replaces', '--provides'].every(f => pair(f) === 'inkwell-pdf'), JSON.stringify(fpm));
    t.ok('rename: it installs the old command at its old path, starting Morax', fpm.includes('installer/linux/inkwell-compat.sh=/opt/Inkwell PDF/inkwell-pdf')
      && /exec "\/opt\/Morax\/morax" "\$@"/.test(readFileSync(join(ROOT, 'installer', 'linux', 'inkwell-compat.sh'), 'utf8')));
    const deb = readdirSync(join(ROOT, 'dist')).find(f => /^morax_.*_amd64\.deb$/.test(f));
    if (deb) {
      const { execFileSync } = await import('node:child_process');
      const fields = execFileSync('dpkg-deb', ['-f', join(ROOT, 'dist', deb), 'Package', 'Conflicts', 'Replaces', 'Provides'], { encoding: 'utf8' });
      t.ok('rename: the built package says so in its control file', /Package: morax/.test(fields) && /Conflicts: inkwell-pdf/.test(fields) && /Replaces: inkwell-pdf/.test(fields) && /Provides: inkwell-pdf/.test(fields), fields);
    }

    // ---- the bridge: every file Inkwell 1.4.0's updater asks for is in the release, with its SHA256SUMS line
    const wf = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8'), version = '1.5.0';
    const uploaded = new Set(['Morax-x86_64.AppImage', `morax_${version}_amd64.deb`, 'Morax-Setup-x86_64.run', 'Morax-Setup.exe']);
    for (const m of wf.matchAll(/cp (\S+) (\S+)/g)) if (uploaded.has(m[1])) uploaded.add(m[2]);
    if (/dist\/inkwell-pdf_\*_amd64\.deb/.test(wf) && /Package: inkwell-pdf/.test(readFileSync(join(ROOT, 'scripts', 'make-compat-deb.sh'), 'utf8'))) uploaded.add(`inkwell-pdf_${version}_amd64.deb`);
    const sumsLine = /sha256sum ([^>]+)>/s.exec(wf)?.[1].replace(/\\\n/g, ' ') || '';
    const missing = Object.entries(OLD_ASSET).map(([k, f]) => f(version)).filter(n => !uploaded.has(n) || !sumsLine.includes(n.replace(version, '*')));
    t.ok('rename: Inkwell 1.4.0\'s updater finds its installer for Windows, the .deb and the AppImage in the Morax release, with a checksum', !missing.length, JSON.stringify({ missing, uploaded: [...uploaded] }));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
