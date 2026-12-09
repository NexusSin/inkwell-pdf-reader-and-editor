// Boot: the app loads offline from src/vendor, shows the sample, and fonts come from the vendored copies.
export async function run(b, t) {
  const { ev, waitFor, open } = b;
  await open('app/index.html');
  await waitFor(`document.querySelectorAll('#pages .page').length === 2`);
  await waitFor(`document.querySelectorAll('#pages .page canvas').length >= 1`);
  t.ok('boot: sample document opens with 2 pages', true);
  const fonts = await ev(`document.fonts.ready.then(() => Promise.all(['16px "Instrument Sans"', '30px "Caveat"', '30px "Mrs Saint Delafield"'].map(f => document.fonts.load(f).then(r => r.length > 0))))`);
  t.ok('boot: vendored fonts load', fonts.every(Boolean), JSON.stringify(fonts));
  const ext = await ev(`performance.getEntriesByType('resource').map(r => r.name).filter(u => !u.startsWith(location.origin) && !u.startsWith('blob:') && !u.startsWith('data:'))`);
  t.ok('boot: no network requests outside the app', ext.length === 0, ext.join(', '));
  t.ok('boot: no console errors', b.errors.length === 0, b.errors.join(' | '));
  const csp = await ev('window.__csp');
  t.ok('boot: no CSP violations under the desktop CSP', csp.length === 0, csp.join(' | '));
}
