// This PC's usual folders (Downloads, Pictures, …), as drop targets for files
// dragged out of the phone. Windows keeps where each one really is (moved to
// another drive, or into OneDrive) under "User Shell Folders".

import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';

/** In the order shown: [label, registry value name, folder under the user's home if the registry has none]. */
export const PLACES = [
  ['Downloads', '{374DE290-123F-4565-9164-39C4925E467B}', 'Downloads'],
  ['Pictures', 'My Pictures', 'Pictures'],
  ['Videos', 'My Video', 'Videos'],
  ['Desktop', 'Desktop', 'Desktop'],
  ['Documents', 'Personal', 'Documents'],
  ['Music', 'My Music', 'Music'],
];

/** `reg query` output -> Map of value name -> data, with %VARIABLES% filled in from `env`. */
export function parseShellFolders(text, env = process.env) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s+(.+?)\s{2,}REG_(?:EXPAND_)?SZ\s{2,}(.*)$/.exec(line);
    if (!m) continue;
    const data = m[2].trim().replace(/%([^%]+)%/g, (all, name) => {
      const k = Object.keys(env).find((x) => x.toLowerCase() === name.toLowerCase());
      return k ? env[k] : all;
    });
    if (!/%/.test(data)) values.set(m[1], data);
  }
  return values;
}

/** The places that exist, as [{ label, path }], from the registry's values (home folders where it has none). */
export function placesFrom(values, { home = homedir(), isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } } } = {}) {
  const out = [];
  for (const [label, name, fallback] of PLACES) {
    const path = [values.get(name), join(home, fallback)].find((p) => p && isDir(p));
    if (path && !out.some((x) => x.path.toLowerCase() === path.toLowerCase())) out.push({ label, path });
  }
  return out;
}

const readRegistry = () => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve('');
  execFile('reg.exe', ['query', KEY], { windowsHide: true, timeout: 10_000 }, (err, stdout) => resolve(err ? '' : stdout));
});

let cached = null;

/** This PC's usual folders, read once. */
export function pcPlaces({ read = readRegistry } = {}) {
  cached ??= read().then((text) => placesFrom(parseShellFolders(text)));
  return cached;
}
