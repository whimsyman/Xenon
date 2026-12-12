'use strict';
// Updates for the desktop app itself (the website inside it updates on its own).
//
// Every time the app opens, and every few hours while it stays open, it asks GitHub for the newest release. When
// there is a newer one, every window shows a notice with an "Update now" button, and the system shows a
// notification too. Download and restart are separate actions. A failed save cancels the restart.
//
// The releases are the ones .github/workflows/desktop.yml publishes. Each carries latest.yml (Windows),
// latest-mac.yml and latest-linux.yml, which name the newest version, its files and their SHA-512 checksums.
// https://github.com/<repo>/releases/latest/download/<file> always answers with the newest release's file.
//
// How each kind of install is updated:
//   Windows, installed (Xenon-Setup):  electron-updater runs the new installer silently and starts the app again.
//   Windows, portable exe:             the new exe is downloaded and checked, put in place of the old one, started.
//   macOS (.zip or .dmg):              the app is not signed by Apple, which electron-updater's Mac route requires,
//                                      so the new .zip is downloaded and checked, unpacked with ditto, swapped in
//                                      for the old Xenon.app in the same folder, and started.
//   Linux AppImage / .deb:             electron-updater (a .deb asks for the administrator password, as apt would).
// When an install cannot be updated in place (a Mac app in a folder it cannot write to, such as Applications
// without an administrator), the button opens the download page instead.
//
//   XENON_UPDATE_URL=http://localhost:8099   uses another place for the release files (for testing)
//   XENON_UPDATE_DRYRUN=1                    downloads and checks, but installs nothing (for testing)
const { app, net, Notification, shell } = require('electron');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const FEED = (process.env.XENON_UPDATE_URL || 'https://github.com/whimsyman/Xenon/releases/latest/download').replace(/\/$/, '');
const PAGE = 'https://github.com/whimsyman/Xenon/releases/latest';
const EVERY = 4 * 60 * 60 * 1000;
const DRY = process.env.XENON_UPDATE_DRYRUN === '1';

let state = { phase: 'idle' };      // idle | checking | available | downloading | ready | installing | error | none
let broadcast = () => {};
let notified = '';
let electronUpdater = null;
let beforeInstall = async () => true;
let staged = null;

const set = patch => { state = { ...state, ...patch }; broadcast(state); };

/** Which way this copy of the app is updated. */
function route() {
  if (!app.isPackaged && !process.env.XENON_UPDATE_URL) return 'off';
  if (process.platform === 'win32') return process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'nsis';
  if (process.platform === 'darwin') return 'mac';
  return 'linux';
}

/* ---------- reading the release ---------- */

function newer(a, b) {
  if (!/^\d+\.\d+\.\d+$/.test(a)) throw new Error('The release version is missing or invalid.');
  const x = a.split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The small part of a latest*.yml this needs: the version and each file's name, checksum and size. */
function parseYml(text) {
  const version = (/^version:\s*['"]?([^'"\s]+)/m.exec(text) || [])[1] || '';
  const files = [];
  const re = /-\s+url:\s*['"]?([^'"\n]+?)['"]?\s*\n\s+sha512:\s*['"]?([^'"\n]+?)['"]?\s*\n\s+size:\s*(\d+)/g;
  let m;
  while ((m = re.exec(text))) files.push({ url: m[1].trim(), sha512: m[2].trim(), size: Number(m[3]) });
  return { version, files };
}

async function getText(url) {
  const res = await net.fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.text();
}

const ymlName = () => (process.platform === 'win32' ? 'latest.yml' : process.platform === 'darwin' ? 'latest-mac.yml' : 'latest-linux.yml');

/* ---------- downloading and checking a file ---------- */

async function download(entry) {
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(entry.url) || !/^[A-Za-z0-9+/]{86}==$/.test(entry.sha512)) {
    throw new Error('This release has no valid checksum. Try again or use the downloads page.');
  }
  const res = await net.fetch(`${FEED}/${entry.url}`, { cache: 'no-store' });
  if (!res.ok || !res.body) throw new Error(`The download failed (${res.status}).`);
  const file = work(entry.url);
  const total = entry.size || Number(res.headers.get('content-length')) || 0;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const hash = crypto.createHash('sha512');
  let got = 0, last = 0;
  try {
    await require('node:stream/promises').pipeline(res.body, async function* (source) {
      for await (const chunk of source) {
        got += chunk.length;
        hash.update(chunk);
        if (total && Date.now() - last > 250) {
          last = Date.now();
          set({ percent: Math.min(99, Math.round(got / total * 100)) });
        }
        yield chunk;
      }
    }, fs.createWriteStream(file));
    if (!got || (total && total !== got) || hash.digest('base64') !== entry.sha512) {
      throw new Error('The download failed its integrity check. Try downloading again.');
    }
    return { file, sha512: entry.sha512 };
  } catch (err) {
    try { fs.unlinkSync(file); } catch { /* no partial file */ }
    throw err;
  }
}

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout))));

/* ---------- checking ---------- */

async function check() {
  const how = route();
  if (how === 'off' || ['checking', 'downloading', 'ready', 'preparing', 'installing'].includes(state.phase)) return;
  set({ phase: 'checking', version: '', error: '', percent: 0 });
  try {
    if (how === 'nsis' || how === 'linux') {
      const updater = loadElectronUpdater();
      const result = await updater.checkForUpdates();
      const version = result && result.updateInfo && result.updateInfo.version;
      if (newer(version, app.getVersion())) available(version);
      else set({ phase: 'none' });
      return;
    }
    const info = parseYml(await getText(`${FEED}/${ymlName()}`));
    if (newer(info.version, app.getVersion())) available(info.version, info);
    else set({ phase: 'none' });
  } catch (err) {
    set({ phase: 'idle', error: String((err && err.message) || err) });       // offline, or no release yet: quiet
  }
}

function available(version, info = null) {
  set({ phase: 'available', version, info, percent: 0, error: '' });
  if (notified === version || !Notification.isSupported()) return;
  notified = version;
  try {
    const note = new Notification({ title: 'Xenon update', body: `Version ${version} is available. Click to download.`, silent: false });
    note.on('click', () => { if (state.version === version && state.phase === 'available') update(); });
    note.show();
  } catch { /* the notice in the window is enough */ }
}

/* ---------- updating ---------- */

function loadElectronUpdater() {
  if (electronUpdater) return electronUpdater;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableDifferentialDownload = true;    // the older release's blockmap is not at the "latest" address
  autoUpdater.setFeedURL({ provider: 'generic', url: FEED });
  if (process.env.XENON_UPDATE_URL) autoUpdater.forceDevUpdateConfig = !app.isPackaged;
  autoUpdater.logger = null;
  autoUpdater.on('download-progress', p => set({ phase: 'downloading', percent: Math.round(p.percent || 0) }));
  // Transition to ready only after downloadUpdate() has fully resolved.
  autoUpdater.on('error', err => set({ phase: 'error', error: String((err && err.message) || err) }));
  electronUpdater = autoUpdater;
  return autoUpdater;
}

const work = name => path.join(app.getPath('userData'), 'update', name);

async function update() {
  if (!['available', 'error', 'ready'].includes(state.phase) || !state.version) return;
  const how = route();
  try {
    if (state.phase === 'ready') {
      if (DRY) return;
      set({ phase: 'preparing', error: '' });
      // The user may have left the file staged for hours. Verify the on-disk bytes again.
      if (staged) {
        const hash = crypto.createHash('sha512');
        for await (const chunk of fs.createReadStream(staged.file)) hash.update(chunk);
        if (hash.digest('base64') !== staged.sha512) throw new Error('The staged download changed. Download it again.');
      }
      if (!await beforeInstall()) {
        set({ phase: 'ready', error: 'A window could not save its changes. Save your work and try restarting again.' });
        return;
      }
      set({ phase: 'installing' });
      if (how === 'portable') return await installPortable(staged.file);
      if (how === 'mac') return await installMac(staged.file);
      return loadElectronUpdater().quitAndInstall(true, true);
    }
    staged = null;
    set({ phase: 'downloading', percent: 0, error: '' });
    if (how === 'nsis' || how === 'linux') {
      await loadElectronUpdater().downloadUpdate();
    } else {
      if (how === 'mac' && !macBundle()) throw new Error('Move Xenon to a writable folder or use the downloads page.');
      const info = parseYml(await getText(`${FEED}/${ymlName()}`));
      if (info.version !== state.version) { set({ phase: 'idle' }); return check(); }
      if (how === 'portable') {
        const url = `Xenon-${info.version}-portable.exe`;
        let entry = info.files.find(f => f.url === url);
        if (!entry) {
          const sha512 = await getText(`${FEED}/${url}.sha512`).catch(() => '');
          entry = { url, sha512: sha512.trim() };
        }
        staged = await download(entry);
      } else {
        const zip = info.files.find(f => /\.zip$/.test(f.url));
        if (!zip) throw new Error('The release has no Mac zip.');
        staged = await download(zip);
      }
    }
    set({ phase: 'ready', percent: 100, error: DRY ? 'Dry run. Verified the update without installing it.' : '' });
  } catch (err) {
    set({ phase: 'error', error: String((err && err.message) || err) });
  }
}

/** Prepare the replacement on the same drive before touching the running portable executable. */
async function installPortable(fresh) {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE;
  const old = exe + '.xenon-previous';
  const next = exe + '.xenon-' + crypto.randomUUID();
  await fs.promises.copyFile(fresh, next, fs.constants.COPYFILE_EXCL);
  try {
    fs.renameSync(exe, old);
    try {
      fs.renameSync(next, exe);
      await new Promise((resolve, reject) => {
        const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
        child.once('error', reject);
        child.once('spawn', () => { child.unref(); resolve(); });
      });
    } catch (err) {
      fs.renameSync(old, exe);
      throw err;
    }
  } finally { try { fs.unlinkSync(next); } catch { /* moved */ } }
  app.exit(0);
}

/** The Xenon.app this is running from, or null when it cannot be replaced from here. */
function macBundle() {
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/')) return null;
  try { fs.accessSync(path.dirname(bundle), fs.constants.W_OK); fs.accessSync(bundle, fs.constants.W_OK); } catch { return null; }
  return bundle;
}

/** macOS: unpack the verified zip, swap in the new bundle and start it. */
async function installMac(zip) {
  const bundle = macBundle();
  if (!bundle) throw new Error('Move Xenon to a writable folder or use the downloads page.');
  const unpack = work('unpacked');
  fs.rmSync(unpack, { recursive: true, force: true });
  fs.mkdirSync(unpack, { recursive: true });
  await run('/usr/bin/ditto', ['-x', '-k', zip, unpack]);
  const fresh = fs.readdirSync(unpack).map(n => path.join(unpack, n)).find(p => p.endsWith('.app'));
  if (!fresh || !fs.existsSync(path.join(fresh, 'Contents', 'Info.plist'))) throw new Error('The update did not contain the app.');
  try { await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh]); } catch { /* nothing to remove */ }
  // Swap: the old app goes next to the download (same disk, so it is a rename), the new one takes its place.
  const aside = work(`previous-${Date.now()}.app`);
  fs.renameSync(bundle, aside);
  try { fs.renameSync(fresh, bundle); } catch (err) {
    try { await run('/usr/bin/ditto', [fresh, bundle]); } catch { fs.renameSync(aside, bundle); throw err; }
  }
  try { fs.unlinkSync(zip); } catch { /* fine */ }
  app.relaunch({ execPath: path.join(bundle, 'Contents', 'MacOS', path.basename(process.execPath)) });
  app.exit(0);
}

/* ---------- start ---------- */

/** Starts checking: now (a few seconds after the window opens), then every few hours. `send` reaches every window. */
function start(send, saveAll) {
  broadcast = send;
  if (saveAll) beforeInstall = saveAll;
  if (route() === 'off') return;
  if (!DRY) {
    try { if (process.env.PORTABLE_EXECUTABLE_FILE) fs.unlinkSync(process.env.PORTABLE_EXECUTABLE_FILE + '.xenon-previous'); } catch { /* none */ }
    try { fs.rmSync(path.join(app.getPath('userData'), 'update'), { recursive: true, force: true }); } catch { /* none */ }
  }
  setTimeout(check, 4000);
  setInterval(check, EVERY).unref();
}

module.exports = { start, check, update, current: () => state, route, PAGE };
