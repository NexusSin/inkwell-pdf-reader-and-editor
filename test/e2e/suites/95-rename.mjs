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
    writeFileSync(leftovers[0], '[Desktop Entry]\nName=Inkwell PDF\nExec=x %U\nStartupWMClass=inkwell-pdf\n');
    const kept = await migrate.linuxDesktop({ home, dataHome: data, dataDirs: [sys], execPath: '/tmp/.mount_x/morax', appImage: join(home, '.local', 'opt', 'inkwell-pdf', 'Inkwell-PDF-x86_64.AppImage'), xdgMime });
    t.ok('rename: an old install that the old updater turned into Morax keeps its working menu entry, called Morax', leftovers.every(f => existsSync(f))
      && readFileSync(leftovers[0], 'utf8') === '[Desktop Entry]\nName=Morax\nExec=x %U\nStartupWMClass=morax\n' && !existsSync(join(data, 'applications', 'morax.desktop.x')), JSON.stringify(kept));

    // ---- the .deb: morax replaces inkwell-pdf; the old command starts Morax
    const builder = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8');
    const fpm = builder.slice(builder.indexOf('  fpm:')).split('\n').slice(1).filter(l => /^\s+- /.test(l)).map(l => l.replace(/^\s+- /, ''));
    const pair = flag => fpm[fpm.indexOf(flag) + 1];
    t.ok('rename: the morax package conflicts with, replaces and provides inkwell-pdf', builder.includes('packageName: morax') && ['--conflicts', '--replaces', '--provides'].every(f => pair(f) === 'inkwell-pdf'), JSON.stringify(fpm));
    t.ok('rename: the package installs the old command at its old path, starting Morax (Inkwell 1.4.0 restarts it after its update)', fpm.includes('installer/linux/inkwell-compat.sh=/opt/Inkwell PDF/inkwell-pdf')
      && /exec "\/opt\/Morax\/morax" "\$@"/.test(readFileSync(join(ROOT, 'installer', 'linux', 'inkwell-compat.sh'), 'utf8')));
    // (CI runs the tests before it builds the packages, so dist/ may not exist yet; ci.yml runs this suite again after
    // npm run dist:linux, and these checks then see the built package)
    const deb = existsSync(join(ROOT, 'dist')) ? readdirSync(join(ROOT, 'dist')).find(f => /^morax_.*_amd64\.deb$/.test(f)) : undefined;
    if (deb) {
      const { execFileSync } = await import('node:child_process');
      const fields = execFileSync('dpkg-deb', ['-f', join(ROOT, 'dist', deb), 'Package', 'Conflicts', 'Replaces', 'Provides'], { encoding: 'utf8' });
      t.ok('rename: the built package says so in its control file', /Package: morax/.test(fields) && /Conflicts: inkwell-pdf/.test(fields) && /Replaces: inkwell-pdf/.test(fields) && /Provides: inkwell-pdf/.test(fields), fields);
      const files = execFileSync('dpkg-deb', ['-c', join(ROOT, 'dist', deb)], { encoding: 'utf8', maxBuffer: 64 << 20 });
      t.ok('rename: it installs in /opt/Morax, with its sandbox helper, menu entry and thumbnailer under the new name', /\.\/opt\/Morax\/morax\n/.test(files) && /\.\/opt\/Morax\/chrome-sandbox\n/.test(files)
        && /usr\/share\/applications\/morax\.desktop\n/.test(files) && /usr\/share\/thumbnailers\/morax\.thumbnailer\n/.test(files) && !/inkwell-pdf\.(desktop|thumbnailer|png)/.test(files));
      // (the bridge for Inkwell 1.4.0's updater: the same package under the old name, an upgrade of the installed one)
      const bridge = deb.replace(/^morax_/, 'inkwell-pdf_');
      if (existsSync(join(ROOT, 'dist', bridge))) {
        const old = execFileSync('dpkg-deb', ['-f', join(ROOT, 'dist', bridge), 'Package', 'Version', 'Conflicts', 'Replaces'], { encoding: 'utf8' });
        // (the names only, sorted: dpkg-deb -b packs them in another order)
        const names = list => list.split('\n').map(l => l.split(/\s+/).slice(5).join(' ')).sort().join('\n');
        const same = names(execFileSync('dpkg-deb', ['-c', join(ROOT, 'dist', bridge)], { encoding: 'utf8', maxBuffer: 64 << 20 })) === names(files);
        t.ok('rename: the bridge package is Morax named inkwell-pdf, with the same files and no conflict with itself', /^Package: inkwell-pdf$/m.test(old) && !/Conflicts|Replaces/.test(old) && same, old);
      }
    }

    // ---- Windows: the same appId, so the installer updates an Inkwell install; Morax in its own folder, the rest gone
    const nsh = readFileSync(join(ROOT, 'build', 'installer.nsh'), 'utf8');
    t.ok('rename: Windows keeps the appId, so the installer updates an Inkwell PDF install in place', /^appId: io\.github\.nexussin\.inkwell$/m.test(builder));
    t.ok('rename: the Windows installer moves an "Inkwell PDF" folder to a Morax one and removes the old entries', /!macro customInit\s+!insertmacro moraxFolder/.test(nsh)
      && /Page custom moraxFolderPage/.test(nsh) && nsh.includes('StrCpy $INSTDIR "$R9\\Morax"')
      && ['DeleteRegValue SHELL_CONTEXT "Software\\RegisteredApplications" "Inkwell PDF"', 'DeleteRegKey SHELL_CONTEXT "Software\\NexusSin\\Inkwell PDF"', 'Delete "$SMPROGRAMS\\Inkwell PDF.lnk"', 'RMDir "$INSTDIR\\..\\Inkwell PDF"'].every(l => nsh.includes(l)));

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
