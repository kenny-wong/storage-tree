// Updating the installed app from inside it (badminton_video's way). `npm run
// dist` puts the new installer and latest.json in the updates folder
// (scripts/offer-update.mjs); the installed app looks there every minute,
// checks the file is whole (size and SHA-256), and the page offers "Restart
// now". Restarting starts the installer silently and closes the app; the
// installer waits for it to close, replaces its files and opens it again.
// Closing the app with an update waiting installs it too, without reopening.
// No Electron code here; tested in tests/app-update.test.js.

import { spawn as spawnProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const OFFER_FILE = 'latest.json';
export const INSTALLER = /^Storage-Tree-Setup-(\d+\.\d+\.\d+)\.exe$/;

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
 * install({ reopen }) starts the installer; the caller closes the app straight after.
 */
export function createUpdater({ dir, current, everyMs = 60_000, spawn = spawnProcess, log = console }) {
  const hashes = new Map();
  let ready = null;
  let installing = null;
  let timer = null;
  let checking = null;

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
    install,
    ready: () => (installing ? null : ready),
    start() {
      check();
      timer = setInterval(check, everyMs);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
    },
  };
}
