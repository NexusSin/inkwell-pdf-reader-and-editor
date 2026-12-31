'use strict';
// Updates from GitHub Releases (docs/ARCHITECTURE.md, "Updates"). A release whose tag is a higher version than this
// app (v1.4.0 over 1.3.0) is an update. check() asks GitHub for the latest release; download() fetches the installer
// for this kind of install and checks it against the release's SHA256SUMS; install() checks it again and puts it in
// place. The page only shows the steps; it never sees a URL it could change or a file path.
// This is the only code in Morax that uses the network, through a session of its own: the windows' session refuses
// everything that is not app:// (main.js, secureSession), and this one only reaches GitHub, over HTTPS.
const { app, net, session } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const REPO = 'NexusSin/inkwell-pdf-reader-and-editor';
// The repository's name after its rename to "morax": GitHub redirects the old path's API, pages and downloads to the
// new one, so both are this repository's, for the release's files and their redirects alike.
const REPOS = [REPO, 'NexusSin/morax'];
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const DOWNLOAD_PATHS = REPOS.map(r => `/${r}/releases/download/`);
const isDownload = p => DOWNLOAD_PATHS.some(d => p.startsWith(d));
// github.com answers a release download with a redirect to one of its file hosts.
const FILE_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com']);
const USER_AGENT = 'Morax-updater';   // GitHub's API needs one; it names the program, not the person
const MAX_RELEASE_JSON = 2 * 1024 * 1024;
const MAX_SUMS = 64 * 1024;
const MAX_ASSET = 1024 * 1024 * 1024;       // the AppImage is about 250 MB; anything near this is not ours
const MAX_NOTES = 8000;
const ANSWER_TIMEOUT = 20000;               // the release and SHA256SUMS: the whole answer
const STALL_TIMEOUT = 60000;                // an installer: as long as data keeps coming
const DIR_PREFIX = 'morax-update-';
const MARKER = '.morax-update';
// (the same, as Inkwell PDF 1.4.0 named them: what it left behind is swept too)
const OLD_DIRS = [['inkwell-update-', '.inkwell-update']];
const DEB_DIR = '/opt/Morax';
const DEB_LIST = '/var/lib/dpkg/info/morax.list';
// A 1.4.0 .deb that its own updater moved to Morax is still the package inkwell-pdf (that updater may not remove a
// package, so it installed Morax as an upgrade of that one: release.yml, scripts/make-compat-deb.sh). Its next update
// installs the morax package in its place, which replaces it.
const OLD_PACKAGE = 'inkwell-pdf';
const OLD_DEB_LIST = `/var/lib/dpkg/info/${OLD_PACKAGE}.list`;
const PKEXEC = '/usr/bin/pkexec';
const APT_GET = '/usr/bin/apt-get';

// A failure the page can show as it is: plain sentences, never a raw network or file system error.
class UpdateError extends Error {
  constructor(message, extra = {}) { super(message); Object.assign(this, extra); }
}
const OFFLINE = "Morax couldn't reach GitHub. Check the internet connection and try again.";
const UNREADABLE = "GitHub sent an answer Morax couldn't read. Try again later.";
const MISMATCH = "The download doesn't match the checksum published with the release, so it was deleted. Nothing was installed.";
const TOO_BIG = 'The download is larger than GitHub said it would be, so Morax stopped it. Nothing was installed.';
const BUSY = 'An update is already being downloaded or installed.';
const reasonOf = err => (err instanceof UpdateError ? err.message : 'Something went wrong with the update. Try again later.');

// ---------- versions ----------

const SEMVER = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function parseVersion(s) {
  const m = typeof s === 'string' && s.length <= 64 ? SEMVER.exec(s.trim()) : null;
  if (!m) return null;
  const pre = m[4] ? m[4].split('.') : [];
  return { core: [+m[1], +m[2], +m[3]], pre, text: `${+m[1]}.${+m[2]}.${+m[3]}${pre.length ? `-${m[4]}` : ''}` };
}

// Semantic-version order (semver.org, rule 11): -1, 0 or 1, or null when either is not a version.
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1;
  // a pre-release (1.4.0-beta.1) comes before its release (1.4.0)
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (+p !== +q) return +p < +q ? -1 : 1; } else if (pn !== qn) return pn ? -1 : 1;
    else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

// ---------- where requests may go ----------

// MORAX_UPDATE_URL replaces the releases URL in a development copy only (the smoke test serves a release on
// 127.0.0.1); a packaged app always asks GitHub.
function overrideUrl() {
  const v = app.isPackaged ? '' : process.env.MORAX_UPDATE_URL;
  if (!v) return null;
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
}

// kind 'api': GitHub's API. 'asset': a release file's own address, on github.com under this repository's downloads.
// 'redirect': the hosts github.com sends a download on to. The override's origin, when there is one, is allowed for all.
function allowedUrl(url, kind, override = overrideUrl()) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return false;
  if (override && u.origin === override.origin) return true;
  if (u.protocol !== 'https:' || u.port) return false;
  if (kind === 'api') return u.hostname === 'api.github.com';
  if (kind === 'asset') return u.hostname === 'github.com' && isDownload(u.pathname);
  if (kind === 'redirect') return u.hostname === 'github.com' ? isDownload(u.pathname) : FILE_HOSTS.has(u.hostname);
  return false;
}

// The release's page on GitHub, which the page may offer to open (main.js asks before any link opens).
function releasePage(url, override = overrideUrl()) {
  let u;
  try { u = new URL(url); } catch { return RELEASES_PAGE; }
  if (override && u.origin === override.origin) return u.href;
  return u.protocol === 'https:' && !u.port && u.hostname === 'github.com' && REPOS.some(r => u.pathname.startsWith(`/${r}/releases`)) ? u.href : RELEASES_PAGE;
}

let updSession = null;
function updatesSession() {
  if (updSession) return updSession;
  const ses = session.fromPartition('morax-updates', { cache: false });   // in memory only: nothing is kept between runs
  // A fixed language too, so the requests say nothing about the person's settings.
  ses.setUserAgent(USER_AGENT, 'en');
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !['api', 'asset', 'redirect'].some(kind => allowedUrl(details.url, kind)) });
  });
  updSession = ses;
  return ses;
}

// ---------- HTTP ----------

function netMessage(err) {
  const m = String(err?.message ?? err);
  if (/ERR_(CERT|SSL)/.test(m)) return "The connection to GitHub couldn't be verified, so Morax stopped. Try again later.";
  if (/ERR_BLOCKED/.test(m)) return 'The download was sent somewhere other than GitHub, so Morax stopped it.';
  return OFFLINE;
}

function statusMessage(status, what) {
  if (status === 403 || status === 429) return 'GitHub is limiting how often it can be asked. Try again in an hour.';
  if (status === 404) return what === 'release' ? 'No published version of Morax was found on GitHub.' : 'GitHub no longer has that file. Check for updates again.';
  return `GitHub answered with an error (${status}). Try again later.`;
}

const header = (res, name) => { const v = res.headers?.[name]; return Array.isArray(v) ? v[0] : v; };

// One GET through the updates session. Resolves with { res, req } once the headers arrive. Redirects are followed,
// at most five, only to addresses allowedUrl() accepts as `hop`. job.abort stops it while it waits.
function request(url, { first, hop, headers = {}, job, timeout = ANSWER_TIMEOUT }) {
  return new Promise((resolve, reject) => {
    if (!allowedUrl(url, first)) { reject(new UpdateError('That address is not on GitHub, so Morax did not ask it.')); return; }
    let req;
    try {
      req = net.request({ method: 'GET', url, session: updatesSession(), redirect: 'manual', credentials: 'omit', useSessionCookies: false, cache: 'no-store' });
      for (const [k, v] of Object.entries({ 'User-Agent': USER_AGENT, ...headers })) req.setHeader(k, v);
    } catch (err) {
      console.error('update request:', err);
      reject(new UpdateError(OFFLINE));
      return;
    }
    let redirects = 0, done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const fail = err => { try { req.abort(); } catch {} finish(reject, err); };
    const timer = setTimeout(() => fail(new UpdateError('GitHub took too long to answer. Try again later.')), timeout);
    if (job) job.abort = () => fail(new UpdateError('Stopped.', { canceled: true }));
    req.on('redirect', (_status, _method, to) => {
      if (++redirects > 5 || !allowedUrl(to, hop)) { fail(new UpdateError('The download was sent somewhere other than GitHub, so Morax stopped it.')); return; }
      req.followRedirect();
    });
    req.on('response', res => finish(resolve, { res, req }));
    req.on('error', err => { if (!done) console.error('update request:', err.message); finish(reject, new UpdateError(netMessage(err))); });
    req.end();
  });
}

// A whole small answer (the release, SHA256SUMS), at most max bytes, within the timeout.
async function fetchSmall(url, { first, hop, max, headers, job }) {
  const { res, req } = await request(url, { first, hop, headers, job });
  const body = await new Promise((resolve, reject) => {
    const parts = [];
    let size = 0, done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const fail = err => { try { req.abort(); } catch {} finish(reject, err); };
    const timer = setTimeout(() => fail(new UpdateError('GitHub took too long to answer. Try again later.')), ANSWER_TIMEOUT);
    if (job) job.abort = () => fail(new UpdateError('Stopped.', { canceled: true }));
    res.on('data', chunk => {
      size += chunk.length;
      if (size > max) { fail(new UpdateError(UNREADABLE)); return; }
      parts.push(chunk);
    });
    res.on('end', () => finish(resolve, Buffer.concat(parts)));
    res.on('aborted', () => finish(reject, new UpdateError(OFFLINE)));
    res.on('error', err => finish(reject, new UpdateError(netMessage(err))));
  });
  return { status: res.statusCode, body };
}

// ---------- the release ----------

// The release notes as plain text. GitHub writes them in Markdown; the page shows text, never HTML.
function plainNotes(body) {
  if (typeof body !== 'string') return '';
  let t = body.slice(0, MAX_NOTES * 4).replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[A-Za-z][^>\n]{0,200}>/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/__([^_\n]+)__/g, '$1').replace(/`([^`\n]+)`/g, '$1')
    .replace(/!?\[([^\]\n]*)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^(\s*)[*+-]\s+/gm, '$1\u2022 ')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')   // control and direction marks
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (t.length > MAX_NOTES) t = `${t.slice(0, MAX_NOTES).replace(/\s+\S*$/, '')} \u2026`;
  return t;
}

// The parts of GitHub's answer Morax uses, checked: it is data from the network.
function parseRelease(json, override = overrideUrl()) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new UpdateError(UNREADABLE);
  const v = parseVersion(json.tag_name);
  if (!v) throw new UpdateError("The newest release on GitHub has no version number Morax understands.");
  const published = typeof json.published_at === 'string' && !Number.isNaN(Date.parse(json.published_at)) ? new Date(json.published_at).toISOString() : '';
  const assets = (Array.isArray(json.assets) ? json.assets : []).slice(0, 100).flatMap(a => {
    if (!a || typeof a.name !== 'string' || !a.name || a.name.length > 200 || typeof a.browser_download_url !== 'string' || a.browser_download_url.length > 2048) return [];
    return [{ name: a.name, size: Number.isSafeInteger(a.size) && a.size > 0 ? a.size : 0, url: a.browser_download_url }];
  });
  return {
    version: v.text, tag: json.tag_name, draft: json.draft === true, prerelease: json.prerelease === true,
    notes: plainNotes(json.body), url: releasePage(json.html_url, override), publishedAt: published, assets,
  };
}

// SHA256SUMS as sha256sum writes it: "<64 hex digits>  <name>" (" *<name>" in binary mode), one file a line.
function parseSums(text) {
  const out = new Map();
  for (const line of String(text).split('\n')) {
    const m = /^([0-9a-fA-F]{64}) [ *]([^\s/\\][^/\\]*)$/.exec(line.replace(/\r$/, ''));
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

// ---------- this install ----------

function isFileSync(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function readTextSync(p) {
  try { return fs.statSync(p).size <= 4 * 1024 * 1024 ? fs.readFileSync(p, 'utf8') : ''; } catch { return ''; }
}

// How this copy was installed, which decides what an update downloads and how it goes in: 'windows' (the NSIS
// installer), 'deb' (the package, in /opt/Morax), 'appimage' (one file the person can replace), or null with the
// reason it can't update itself. The arguments are only there for the smoke test.
function detectInstall({ platform = process.platform, arch = process.arch, packaged = app.isPackaged, execPath = process.execPath, env = process.env,
  isFile = isFileSync, readText = readTextSync } = {}) {
  const manual = 'Download the new version from the Releases page on GitHub and install it the way you installed this one.';
  if (!packaged) return { kind: null, reason: 'This copy of Morax runs from its source folder. Update it with git pull and npm ci.' };
  if (arch !== 'x64') return { kind: null, reason: manual };
  if (platform === 'win32') {
    // The installer leaves its uninstaller next to the program; a copy unpacked by hand has none.
    if (isFile(path.win32.join(path.win32.dirname(execPath), 'Uninstall Morax.exe'))) return { kind: 'windows' };
    return { kind: null, reason: manual };
  }
  if (platform === 'linux') {
    const img = env.APPIMAGE, dir = env.APPDIR;
    // APPIMAGE counts only while this program runs from inside the mounted image (APPDIR): a value inherited from
    // another AppImage that started Morax must not name the file to replace.
    if (typeof img === 'string' && path.isAbsolute(img) && /\.AppImage$/i.test(img) && typeof dir === 'string' && path.isAbsolute(dir)
      && dir !== '/' && execPath.startsWith(path.join(dir, '/')) && isFile(img)) return { kind: 'appimage', target: img };
    const owner = path.dirname(execPath) !== DEB_DIR ? null : readText(DEB_LIST).split('\n').includes(execPath) ? 'morax'
      : readText(OLD_DEB_LIST).split('\n').includes(execPath) ? OLD_PACKAGE : null;
    if (owner) {
      if (!isFile(PKEXEC) || !isFile(APT_GET)) return { kind: null, reason: `This system has no pkexec to ask for your password. ${manual}` };
      return owner === 'morax' ? { kind: 'deb' } : { kind: 'deb', package: OLD_PACKAGE };
    }
    return { kind: null, reason: manual };
  }
  return { kind: null, reason: manual };
}

// The release file for each kind of install (.github/workflows/release.yml, electron-builder.yml).
function assetName(kind, version) {
  const v = parseVersion(version)?.text;
  if (!v) return null;
  return { windows: 'Morax-Setup.exe', deb: `morax_${v}_amd64.deb`, appimage: 'Morax-x86_64.AppImage' }[kind] ?? null;
}

// The page's options for checkUpdate: nothing, or { startup: true } for the quiet check when the app opens.
function checkOptions(o) {
  if (o === undefined || o === null) return { startup: false };
  if (typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some(k => k !== 'startup') || (o.startup !== undefined && typeof o.startup !== 'boolean')) {
    throw new Error('Bad update request.');
  }
  return { startup: o.startup === true };
}

// ---------- check, download, install ----------

let latest = null;   // the newer release the last check found
let job = null;      // the download or install that is running: { abort }
let ready = null;    // a download that passed its check: { version, kind, name, file, dir, sha256, replaces }

function dropReady() {
  if (ready) fsp.rm(ready.dir, { recursive: true, force: true }).catch(() => {});
  ready = null;
}

async function check() {
  const current = app.getVersion();
  try {
    if (!overrideUrl() && !net.isOnline()) throw new UpdateError(OFFLINE);
    const { status, body } = await fetchSmall(overrideUrl()?.href ?? LATEST_URL, {
      first: 'api', hop: 'api', max: MAX_RELEASE_JSON, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (status !== 200) throw new UpdateError(statusMessage(status, 'release'));
    let json;
    try { json = JSON.parse(body.toString('utf8')); } catch { throw new UpdateError(UNREADABLE); }
    const rel = parseRelease(json);
    const newer = !rel.draft && !rel.prerelease && compareVersions(rel.version, current) > 0;
    latest = newer ? rel : null;
    if (ready && ready.version !== rel.version && !job) dropReady();   // never the file an install is using
    return { available: newer, current, latest: rel.version, notes: newer ? rel.notes : '', url: rel.url, publishedAt: rel.publishedAt };
  } catch (err) {
    if (!(err instanceof UpdateError)) console.error('update check:', err);
    return { available: false, current, error: reasonOf(err) };
  }
}

// Streams a release file into `file`, hashing it on the way. Refuses more bytes than GitHub said the file has.
async function saveTo(asset, file, me, onProgress) {
  const { res, req } = await request(asset.url, { first: 'asset', hop: 'redirect', job: me });
  if (res.statusCode !== 200) { try { req.abort(); } catch {} throw new UpdateError(statusMessage(res.statusCode, 'file')); }
  const declared = Number(header(res, 'content-length'));
  const total = asset.size || (Number.isSafeInteger(declared) && declared > 0 ? declared : 0);
  if (total > MAX_ASSET || (asset.size && Number.isSafeInteger(declared) && declared > 0 && declared !== asset.size)) {
    try { req.abort(); } catch {}
    throw new UpdateError(TOO_BIG);
  }
  const out = fs.createWriteStream(file, { flags: 'wx', mode: 0o600 });
  const hash = crypto.createHash('sha256');
  return new Promise((resolve, reject) => {
    let received = 0, sentAt = 0, done = false, stall = null;
    const finish = (err, digest) => {
      if (done) return;
      done = true;
      clearTimeout(stall);
      if (err) { try { req.abort(); } catch {} out.destroy(); reject(err); return; }
      out.end(() => resolve(digest));
    };
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => finish(new UpdateError('The download stopped. Check the internet connection and try again.')), STALL_TIMEOUT);
    };
    me.abort = () => finish(new UpdateError('Stopped.', { canceled: true }));
    out.on('error', err => finish(new UpdateError(err.code === 'ENOSPC' ? "There isn't enough free space for the download." : "Morax couldn't save the download in the temp folder.")));
    res.on('data', chunk => {
      if (done) return;
      received += chunk.length;
      if (received > (total || MAX_ASSET)) { finish(new UpdateError(TOO_BIG)); return; }
      hash.update(chunk);
      if (!out.write(chunk)) { res.pause(); out.once('drain', () => res.resume()); }
      arm();
      const now = Date.now();
      if (now - sentAt >= 100) { sentAt = now; onProgress({ phase: 'download', received, total }); }
    });
    res.on('end', () => {
      if (total && received !== total) { finish(new UpdateError('The download was cut short. Try again.')); return; }
      onProgress({ phase: 'download', received, total: total || received });
      finish(null, hash.digest('hex'));
    });
    res.on('aborted', () => finish(new UpdateError('The download was cut short. Try again.')));
    res.on('error', err => finish(new UpdateError(netMessage(err))));
    arm();
  });
}

// Downloads this install's file from the release the last check found into a new folder in the temp folder, and
// keeps it only if its SHA-256 is the one in the release's SHA256SUMS.
async function download({ kind, pkg = null, onProgress = () => {} }) {   // pkg: the package an update replaces (above)
  if (job) return { ok: false, reason: BUSY };
  const rel = latest;
  if (!rel) return { ok: false, reason: 'There is no newer version to download. Check for updates first.' };
  const name = assetName(kind, rel.version);
  if (!name) return { ok: false, reason: "This copy of Morax can't update itself." };
  if (ready && ready.version === rel.version && ready.name === name && isFileSync(ready.file)) return { ok: true, version: rel.version };
  dropReady();
  const asset = rel.assets.find(a => a.name === name);
  const sums = rel.assets.find(a => a.name === 'SHA256SUMS');
  if (!asset) return { ok: false, reason: `Morax ${rel.version} has no ${name} on GitHub yet. Try again later.` };
  if (!sums) return { ok: false, reason: `Morax ${rel.version} was published without SHA256SUMS, so its download can't be checked. Nothing was downloaded.` };
  if (![asset, sums].every(a => ofRelease(a, rel))) return { ok: false, reason: 'The release lists files from somewhere else, so Morax did not download them.' };
  if (asset.size > MAX_ASSET) return { ok: false, reason: TOO_BIG };
  const me = job = { abort: () => {} };
  let dir = null;
  try {
    const list = await fetchSmall(sums.url, { first: 'asset', hop: 'redirect', max: MAX_SUMS, job: me });
    if (list.status !== 200) throw new UpdateError(statusMessage(list.status, 'file'));
    const expected = parseSums(list.body.toString('utf8')).get(name);
    if (!expected) throw new UpdateError(`SHA256SUMS has no checksum for ${name}, so it can't be checked. Nothing was downloaded.`);
    dir = await fsp.mkdtemp(path.join(app.getPath('temp'), DIR_PREFIX));   // mode 0700: only this user can change it
    await fsp.writeFile(path.join(dir, MARKER), '');
    const file = path.join(dir, name);
    onProgress({ phase: 'download', received: 0, total: asset.size });
    const sha256 = await saveTo(asset, file, me, onProgress);
    onProgress({ phase: 'verify' });
    if (sha256 !== expected) throw new UpdateError(MISMATCH);
    ready = { version: rel.version, kind, name, file, dir, sha256, replaces: kind === 'deb' && pkg === OLD_PACKAGE ? OLD_PACKAGE : null };
    return { ok: true, version: rel.version };
  } catch (err) {
    if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    if (!(err instanceof UpdateError)) console.error('update download:', err);
    return { ok: false, canceled: !!err?.canceled, reason: reasonOf(err) };
  } finally {
    if (job === me) job = null;
  }
}

// A release file's address must be this release's own download of that name (github.com/<repo>/releases/download/<tag>/<name>).
function ofRelease(asset, rel, override = overrideUrl()) {
  let u;
  try { u = new URL(asset.url); } catch { return false; }
  if (override && u.origin === override.origin) return true;
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { return false; }
  return allowedUrl(asset.url, 'asset', override) && DOWNLOAD_PATHS.some(d => p === `${d}${rel.tag}/${asset.name}`);
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', d => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
  });
}

// --updated makes electron-builder's installer skip its licence and folder pages and keep the folder Morax is in;
// /currentuser or /allusers, read from where Morax runs now, skips the "for whom" page as well. The wizard stays
// visible (no /S): the installer is not code-signed, an install for everyone needs the person to approve Windows's
// admin prompt, and a silent install that fails (a file in use, a refused prompt) would end with no message and
// perhaps no Morax. Its finish page starts the new version.
function windowsInstallerArgs(execPath = process.execPath, env = process.env) {
  const exe = String(execPath).toLowerCase();
  const under = dir => typeof dir === 'string' && dir.length > 3 && exe.startsWith(path.win32.join(dir, path.win32.sep).toLowerCase());
  if (under(env.LOCALAPPDATA)) return ['--updated', '/currentuser'];
  if ([env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)']].some(under)) return ['--updated', '/allusers'];
  return ['--updated'];
}

function runInstaller(file, args) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false }); } catch (err) {
      console.error('update installer:', err);
      resolve({ ok: false, reason: "The installer couldn't be started. Download it from the Releases page on GitHub instead." });
      return;
    }
    child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
    child.once('error', err => {
      console.error('update installer:', err.message);
      resolve({ ok: false, reason: "The installer couldn't be started. Download it from the Releases page on GitHub instead." });
    });
  });
}

// pkexec shows the system's own password prompt (polkit), so Morax never sees the password; apt then installs the
// package as when it was first installed, dependencies and scripts included. The lock timeout waits out a running
// software update instead of failing at once; --no-remove stops rather than remove another package.
// `replaces` (the old inkwell-pdf package, above) is removed by name in the same step, as the morax package's Conflicts
// asks; --no-remove would refuse that, so it is left out only then, with the one package to remove named.
function aptCommand(file, replaces = null) {
  if (replaces === OLD_PACKAGE) return [PKEXEC, [APT_GET, '-o', 'DPkg::Lock::Timeout=120', 'install', '-y', file, `${OLD_PACKAGE}-`]];
  return [PKEXEC, [APT_GET, '-o', 'DPkg::Lock::Timeout=120', 'install', '-y', '--no-remove', file]];
}

function runApt(file, replaces = null) {
  return new Promise(resolve => {
    const [cmd, args] = aptCommand(file, replaces);
    let tail = '', child;
    const keep = d => { tail = (tail + d).slice(-6000); };
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) {
      console.error('update apt:', err);
      resolve({ ok: false, reason: "pkexec couldn't be started, so nothing was installed." });
      return;
    }
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', err => { console.error('update apt:', err.message); resolve({ ok: false, reason: "pkexec couldn't be started, so nothing was installed." }); });
    child.once('close', code => {
      if (code === 0) { resolve({ ok: true }); return; }
      if (code === 126) { resolve({ ok: false, reason: "The password wasn't given, so the update was not installed." }); return; }
      if (code === 127) { resolve({ ok: false, reason: "Your system didn't allow the installation, so nothing was installed." }); return; }
      const lines = tail.split('\n').map(s => s.trim()).filter(Boolean);
      const line = (lines.filter(s => /^E:/.test(s)).pop() || lines.pop() || '').replace(/^E:\s*/, '').slice(0, 300);
      console.error('update apt exited with', code, tail);
      resolve({ ok: false, reason: `apt couldn't install the update${line ? `: ${line}` : '.'}` });
    });
  });
}

// The AppImage is one file: the new one is copied next to it, checked once more, and renamed over it, so a failure at
// any point leaves the old one whole. A link is followed to the file it points at.
async function replaceFile(from, target, sha256) {
  try { if ((await fsp.lstat(target)).isSymbolicLink()) target = await fsp.realpath(target); } catch {}
  const dir = path.dirname(target);
  // In a folder other people can write to (without the sticky bit), one of them could swap the new file before the rename.
  const ds = await fsp.stat(dir).catch(() => null);
  if (ds && (ds.mode & 0o002) && !(ds.mode & 0o1000)) throw new UpdateError(`Other people can change ${dir}, so Morax won't replace its app file there. Move the AppImage to a folder of your own.`);
  const tmp = path.join(dir, `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.morax-update`);
  try {
    await fsp.copyFile(from, tmp, fs.constants.COPYFILE_EXCL);
    await fsp.chmod(tmp, 0o755);
    const fh = await fsp.open(tmp, 'r+');
    try { await fh.sync(); } finally { await fh.close(); }
    if (await sha256File(tmp) !== sha256) throw new UpdateError(MISMATCH);
    await fsp.rename(tmp, target);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    if (err instanceof UpdateError) throw err;
    console.error('update replace:', err);
    if (['EACCES', 'EPERM', 'EROFS'].includes(err.code)) {
      throw new UpdateError(`Morax can't change the folder it is installed in (${dir}). Download the new AppImage from GitHub and replace this one yourself, or install it again with the installer.`);
    }
    throw new UpdateError(err.code === 'ENOSPC' ? "There isn't enough free space to replace the app." : "Morax couldn't replace the app file. Nothing was changed.");
  }
  try { const d = await fsp.open(dir, 'r'); await d.sync(); await d.close(); } catch {}
  return target;
}

// Checks the downloaded file again, asks prepare() (main.js closes the other windows, each asking about its unsaved
// changes; false when the person keeps one open), then installs. Resolves with how Morax continues: relaunch is
// what app.relaunch() needs, or null when the Windows installer takes over.
async function install({ kind, target, prepare = async () => true, onProgress = () => {} }) {
  if (job) return { ok: false, reason: BUSY };
  const r = ready;
  if (!r || r.kind !== kind || !isFileSync(r.file)) return { ok: false, reason: 'The update is not downloaded yet. Choose Update now again.' };
  const me = job = { abort: () => {} };
  try {
    if (!(await prepare())) return { ok: false, canceled: true, reason: 'A window with unsaved changes stayed open, so the update was not installed.' };
    // Checked again right before it is used, after any wait for the person's answers: the file sat in the temp folder.
    onProgress({ phase: 'verify' });
    const st = await fsp.lstat(r.file).catch(() => null);
    if (!st?.isFile() || (process.getuid && st.uid !== process.getuid()) || await sha256File(r.file) !== r.sha256) { dropReady(); throw new UpdateError(MISMATCH); }
    onProgress({ phase: 'install' });
    if (kind === 'windows') {
      const run = await runInstaller(r.file, windowsInstallerArgs());
      if (!run.ok) throw new UpdateError(run.reason);
      ready = null;   // the installer runs from its folder; a later start removes it (sweep)
      return { ok: true, how: 'windows', relaunch: null };
    }
    if (kind === 'deb') {
      const run = await runApt(r.file, r.replaces);
      if (!run.ok) throw new UpdateError(run.reason);
      dropReady();
      return { ok: true, how: 'deb', relaunch: { args: [] } };
    }
    if (kind === 'appimage') {
      if (typeof target !== 'string' || !path.isAbsolute(target)) throw new UpdateError("Morax doesn't know where its AppImage is.");
      const file = await replaceFile(r.file, target, r.sha256);
      dropReady();
      return { ok: true, how: 'appimage', relaunch: { execPath: file, args: [] } };
    }
    throw new UpdateError("This copy of Morax can't update itself.");
  } catch (err) {
    if (!(err instanceof UpdateError)) console.error('update install:', err);
    return { ok: false, reason: reasonOf(err) };
  } finally {
    if (job === me) job = null;
  }
}

function cancel() {
  job?.abort();
}

// Removes the folders earlier updates left in the temp folder (the Windows installer runs from its own, so that one
// can only go on a later start). Only ours: the marker inside, a real folder, this user's, over an hour old.
async function sweep() {
  const tmp = app.getPath('temp');
  for (const name of await fsp.readdir(tmp).catch(() => [])) {
    const kind = [[DIR_PREFIX, MARKER], ...OLD_DIRS].find(([p]) => name.startsWith(p));
    if (!kind) continue;
    const dir = path.join(tmp, name);
    try {
      const st = await fsp.lstat(dir);
      if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()) || Date.now() - st.mtimeMs < 3600000) continue;
      if (ready?.dir === dir || !isFileSync(path.join(dir, kind[1]))) continue;
      await fsp.rm(dir, { recursive: true, force: true });
    } catch {}
  }
}

module.exports = {
  REPO, RELEASES_PAGE, check, download, install, cancel, sweep, detectInstall, assetName, checkOptions,
  compareVersions, parseVersion, parseSums, parseRelease, plainNotes, allowedUrl, ofRelease, windowsInstallerArgs, aptCommand,
};
