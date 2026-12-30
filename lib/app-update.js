// Updating the installed app from inside it. A new installer and latest.json
// arrive in the updates folder in one of two ways: `npm run dist` on this PC
// puts them there (scripts/offer-update.mjs), or the app downloads the latest
// release from GitHub, at start, every hour and on "Check for updates". The
// app looks in the folder every minute, checks the file is whole (size and
// SHA-256), and the page offers "Restart now". Restarting starts the installer
// silently and closes the app; the
// installer waits for it to close, replaces its files and opens it again.
// Closing the app with an update waiting installs it too, without reopening.
// No Electron code here; tested in tests/app-update.test.js.

import { spawn as spawnProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const OFFER_FILE = 'latest.json';
export const INSTALLER = /^Storage-Tree-Setup-(\d+\.\d+\.\d+)\.exe$/;
const REPO = 'kenny-wong/storage-tree';
export const LATEST_RELEASE = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`;
const STALLED = 60_000; // a download with nothing arriving for this long is given up

/** Negative, 0 or positive as x.y.z `a` is older than, the same as or newer than `b`. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Where `npm run dist` leaves new versions for the installed app (STORAGE_TREE_UPDATES overrides it). */
export function updatesFolder(env = process.env) {
  if (env.STORAGE_TREE_UPDATES) return env.STORAGE_TREE_UPDATES;
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Storage Tree', 'updates') : null;
}

/** The installer's switches: silent, for this user, keeping shortcuts and the taskbar pin; reopen = start the app when done. */
export const installerArgs = ({ reopen }) => ['/S', '/currentuser', '--updated', ...(reopen ? ['--force-run'] : [])];

export function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path).on('error', reject).on('data', (b) => hash.update(b)).on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * The offer in `dir` when it's newer than `current` and its installer is whole:
 * { version, path, size, notes }. Null otherwise (nothing there, older, half copied,
 * or not what latest.json says). `hashes` remembers checked files by path, size and time.
 */
export async function readOffer(dir, current, { hashes = new Map() } = {}) {
  let offer;
  try {
    offer = JSON.parse(await readFile(join(dir, OFFER_FILE), 'utf8'));
  } catch {
    return null;
  }
  const name = typeof offer?.file === 'string' ? offer.file : '';
  const m = INSTALLER.exec(name);
  if (!m || basename(name) !== name || m[1] !== offer.version) return null;
  if (compareVersions(offer.version, current) <= 0) return null;
  if (!/^[0-9a-f]{64}$/.test(offer.sha256 ?? '') || !Number.isSafeInteger(offer.size)) return null;
  const path = join(dir, name);
  try {
    const st = await stat(path);
    if (st.size !== offer.size) return null;
    const key = `${path}|${st.size}|${st.mtimeMs}`;
    if (!hashes.has(key)) hashes.set(key, await sha256File(path));
    if (hashes.get(key) !== offer.sha256) return null;
  } catch {
    return null;
  }
  const notes = Array.isArray(offer.notes) ? offer.notes.filter((n) => typeof n === 'string').slice(0, 20) : [];
  return { version: offer.version, path, size: offer.size, notes };
}

/** Deletes installers in `dir` for `current` or older (left behind once installed). */
export async function tidyUpdates(dir, current) {
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const gone = [];
  for (const name of names) {
    const m = INSTALLER.exec(name);
    if (m && compareVersions(m[1], current) <= 0) await rm(join(dir, name), { force: true }).then(() => gone.push(name), () => {});
  }
  if (gone.length) {
    const offer = await readFile(join(dir, OFFER_FILE), 'utf8').then(JSON.parse).catch(() => null);
    if (offer && gone.includes(offer.file)) await rm(join(dir, OFFER_FILE), { force: true }).catch(() => {});
  }
  return gone;
}

/** What a release says is new: the list at the top of its text, above the parts every release has. */
export function releaseLines(body) {
  const top = String(body ?? '').split(/^## /m)[0];
  const lines = top.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const list = lines.filter((l) => /^[-*] /.test(l));
  return (list.length ? list : lines).map((l) => l.replace(/^[-*] /, '').replace(/\*\*|`/g, '')).slice(0, 20);
}

/**
 * GitHub's latest release when it is newer than `current` and has an installer
 * with a SHA-256: { version, file, url, size, sha256, notes }. Null otherwise;
 * throws when GitHub can't be asked.
 */
export async function findRelease(current, { fetch }) {
  const res = await fetch(LATEST_RELEASE, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'storage-tree' }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return null; // nothing published
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const release = await res.json();
  const version = /^v(\d+\.\d+\.\d+)$/.exec(release?.tag_name ?? '')?.[1];
  if (!version || release.draft || release.prerelease || compareVersions(version, current) <= 0) return null;
  const file = `Storage-Tree-Setup-${version}.exe`;
  const asset = release.assets?.find((a) => a.name === file);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
  const url = asset?.browser_download_url;
  if (!sha256 || !Number.isSafeInteger(asset.size) || !url?.startsWith(DOWNLOADS)) return null;
  return { version, file, url, size: asset.size, sha256, notes: releaseLines(release.body) };
}

/**
 * Downloads a release's installer into `dir` and writes latest.json for it, so
 * it is offered like one built here. Nothing is offered unless the bytes have
 * the release's size and SHA-256. Older installers in `dir` are removed.
 */
export async function downloadRelease(dir, release, { fetch, onBytes = () => {}, stalled = STALLED }) {
  await mkdir(dir, { recursive: true });
  const partial = join(dir, `${release.file}.download`);
  const stop = new AbortController();
  let timer = null;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(new Error('The download stopped arriving')), stalled);
  };
  try {
    wait();
    const res = await fetch(release.url, { headers: { 'User-Agent': 'storage-tree' }, signal: stop.signal });
    if (!res.ok) throw new Error(`The download was answered ${res.status}`);
    const hash = createHash('sha256');
    let done = 0;
    const out = await open(partial, 'w');
    try {
      for await (const chunk of res.body) {
        wait();
        done += chunk.length;
        if (done > release.size) throw new Error('The download is bigger than the release says');
        hash.update(chunk);
        await out.writeFile(chunk);
        onBytes(done);
      }
    } finally {
      await out.close();
    }
    if (done !== release.size || hash.digest('hex') !== release.sha256) throw new Error('The download is not the installer the release lists');
    await rename(partial, join(dir, release.file));
  } catch (err) {
    await rm(partial, { force: true }).catch(() => {});
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const { version, file, size, sha256, notes } = release;
  const offer = join(dir, OFFER_FILE);
  await writeFile(`${offer}.tmp`, `${JSON.stringify({ version, file, size, sha256, notes }, null, 2)}\n`);
  await rename(`${offer}.tmp`, offer);
  for (const other of await readdir(dir)) {
    if (other !== file && (INSTALLER.test(other) || other.endsWith('.download'))) await rm(join(dir, other), { force: true }).catch(() => {});
  }
}

/** The environment for the installer (and the app it reopens): without what this app set for itself. */
export function installerEnv(env = process.env) {
  const out = { ...env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'STORAGE_TREE_BUNDLED_ADB', 'STORAGE_TREE_INSTALLED']) delete out[k];
  return out;
}

/** Starts the installer on its own; rejects when Windows won't run it. */
function start(spawn, path, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(path, args, { detached: true, stdio: 'ignore', env: installerEnv() });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/**
 * Looks in `dir` now and every `everyMs`. ready() = the offer the page shows.
 * With `fetch`, GitHub is asked too, now and every `onlineMs`: look() answers
 * once it has, and a newer release then downloads on its own (downloading()).
 * install({ reopen }) starts the installer; the caller closes the app straight after.
 */
export function createUpdater({ dir, current, everyMs = 60_000, onlineMs = 3_600_000, fetch = null, spawn = spawnProcess, log = console }) {
  const hashes = new Map();
  let ready = null;
  let installing = null;
  let timer = null;
  let checking = null;
  let onlineTimer = null;
  let asking = null; // GitHub being asked
  let download = null; // { version, done, size, finished }

  function check() {
    if (!dir || installing) return Promise.resolve(installing ? null : ready);
    checking ??= (async () => {
      try {
        const found = await readOffer(dir, current, { hashes });
        if (found && found.version !== ready?.version) log.log(`Version ${found.version} is ready to install (${found.path})`);
        ready = found;
        if (!found) await tidyUpdates(dir, current);
      } catch (err) {
        log.error('Looking for a new version', err);
      } finally {
        checking = null;
      }
      return ready;
    })();
    return checking;
  }

  function fetchInBackground(release) {
    const d = { version: release.version, done: 0, size: release.size };
    download = d;
    log.log(`Downloading version ${release.version}`);
    d.finished = downloadRelease(dir, release, { fetch, onBytes: (n) => { d.done = n; } })
      .then(async () => {
        await checking; // a look that began before the file was there
        await check();
      })
      .catch((err) => log.error(`Downloading version ${release.version}`, err))
      .finally(() => { download = null; });
  }

  /** Asks GitHub (when there is a `fetch`). Answers { update, error } without waiting for a download. */
  function look() {
    asking ??= (async () => {
      let error = false;
      await check();
      if (fetch && dir && !installing && !download) {
        try {
          const release = await findRelease(current, { fetch });
          if (release && !(ready && compareVersions(ready.version, release.version) >= 0)) fetchInBackground(release);
        } catch (err) {
          error = true;
          log.error('Asking GitHub for a new version', err);
        }
      }
      return { update: installing ? null : ready, error };
    })().finally(() => { asking = null; });
    return asking;
  }

  async function install({ reopen }) {
    if (installing) return installing;
    installing = (async () => {
      const offer = await readOffer(dir, current, { hashes }); // still there and whole
      if (!offer) throw Object.assign(new Error('The new version’s installer is no longer there'), { code: 'noUpdate' });
      log.log(`Installing version ${offer.version}${reopen ? ' and reopening' : ' (app closing)'}`);
      await start(spawn, offer.path, installerArgs({ reopen }));
      return offer;
    })();
    installing.catch(() => { installing = null; });
    return installing;
  }

  return {
    check,
    look,
    install,
    ready: () => (installing ? null : ready),
    downloading: () => (download ? { version: download.version, percent: Math.floor((download.done / download.size) * 100) } : null),
    finished: () => download?.finished ?? Promise.resolve(),
    start() {
      look();
      timer = setInterval(check, everyMs);
      timer.unref?.();
      if (!fetch) return;
      onlineTimer = setInterval(look, onlineMs);
      onlineTimer.unref?.();
    },
    stop() {
      clearInterval(timer);
      clearInterval(onlineTimer);
    },
  };
}
