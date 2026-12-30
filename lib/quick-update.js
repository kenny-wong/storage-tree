// Bringing a finished scan up to date without reading everything again. Every
// folder the scan knows is asked for its modified time, which changes when
// something in it is added, removed or renamed; only those folders are listed
// again. Big files are also asked for their size, since writing to a file
// doesn't change its folder. A smaller file changed in place is not noticed:
// that takes a full scan. Asking about known paths is far quicker than listing
// them (measured: 2 s against 54 s for 1.6 million files on a PC, 1-7 s
// against 70 s for a phone).

import { spawn } from 'node:child_process';
import { lstat, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseStatLine, relSegments } from './adb.js';
import { scanLocal } from './scan-local.js';
import { LIST_END, LIST_NOW } from './scan-phone.js';

/** Files from this size are asked about even when their folder hasn't changed. */
export const BIG_FILE = 50 * 1024 * 1024;

const GONE = new Set(['ENOENT', 'ENOTDIR']);
const SLACK_MS = 2000;

/** The folders still in the tree, parents first. Folders read as administrator are left as they are. */
function knownDirs(tree) {
  const out = [];
  const stack = [tree.root];
  while (stack.length) {
    const d = stack.pop();
    if (d.locked) continue;
    out.push(d);
    for (const s of d.sub.values()) stack.push(s);
  }
  return out;
}

async function pool(items, size, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

const empty = () => ({ gone: [], listed: [], resized: [], added: [] });

/** A stand-in tree for the scanners that only notes what they find, below `base`. */
const collector = (base, added) => ({
  addDir: (segs) => added.push({ dir: true, segs: [...base, ...segs] }),
  addFile: (segs, size, mtime) => added.push({ dir: false, segs: [...base, ...segs], size, mtime }),
});

const segsOf = (d) => {
  const out = [];
  for (let n = d; n.parent; n = n.parent) out.push(n.name);
  return out.reverse();
};

/**
 * What changed in a folder of this PC since `since` (ms). isKnownBad(path)
 * says a folder already failed to read, so it isn't tried again.
 */
export async function localChanges({ tree, since, isKnownBad = () => false, onError = () => {}, isCancelled = () => false, onProgress = () => {} }) {
  const changes = empty();
  const dirs = knownDirs(tree);
  const changed = new Set();
  const gone = new Set();
  let checked = 0;

  await pool(dirs, 64, async (d) => {
    try {
      // The scanned folder itself may be a link, which the scan followed.
      const s = d.parent ? await lstat(tree.pathOf(d)) : await stat(tree.pathOf(d));
      if (!s.isDirectory()) gone.add(d);
      else if (s.mtimeMs >= since - SLACK_MS) changed.add(d);
    } catch (err) {
      if (GONE.has(err.code)) gone.add(d); // anything else: left as it was
    }
    onProgress(++checked, dirs.length);
  });
  if (gone.has(tree.root)) throw new Error(`${tree.root.name} is no longer there.`);
  changes.gone = [...gone];

  const fresh = [];
  await pool([...changed], 16, async (d) => {
    const abs = tree.pathOf(d);
    let entries;
    try {
      entries = await readdir(abs, { withFileTypes: true });
    } catch {
      return; // can't be read now: left as it was
    }
    const before = new Map(d.files.map((f) => [f.name, f]));
    const files = [];
    const subs = new Set();
    const names = [];
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) subs.add(e.name);
      else if (e.isFile()) names.push(e.name);
    }
    for (let i = 0; i < names.length && !isCancelled(); i += 256) {
      await Promise.all(names.slice(i, i + 256).map(async (name) => {
        try {
          const s = await lstat(join(abs, name));
          files.push({ name, size: s.size, mtime: Math.floor(s.mtimeMs / 1000) });
        } catch {
          if (before.has(name)) files.push(before.get(name)); // locked by Windows: its size from the scan
        }
      }));
    }
    changes.listed.push({ dir: d, files, subs });
    for (const name of subs) {
      const path = join(abs, name);
      if (!d.sub.has(name) && !isKnownBad(path)) fresh.push({ path, segs: [...segsOf(d), name] });
    }
  });

  for (const f of fresh) {
    if (isCancelled()) break;
    await scanLocal({ root: f.path, tree: collector(f.segs, changes.added), onError, isCancelled });
  }

  const big = [];
  for (const d of dirs) {
    if (changed.has(d) || gone.has(d)) continue;
    for (const file of d.files) if (file.size >= BIG_FILE) big.push({ dir: d, file });
  }
  await pool(big, 64, async ({ dir, file }) => {
    try {
      const s = await lstat(tree.pathOf(dir, file.name));
      const mtime = Math.floor(s.mtimeMs / 1000);
      if (s.size !== file.size || mtime !== file.mtime) changes.resized.push({ dir, name: file.name, size: s.size, mtime });
    } catch { /* locked: keep the scan's size */ }
  });
  return changes;
}

const STAT = "stat -c '%f|%s|%Y|%n'";
const missing = /^(?:find|stat): '?(.+?)'?: (No such file or directory|Not a directory)/;
const denied = /^(?:find|stat): '?(.+?)'?: (Permission denied|Operation not permitted)/;

/**
 * Runs a command on the phone with `paths` on its input (NUL separated, so no
 * path needs quoting and there is no limit on their number).
 */
function ask({ adb, serial, command, paths, spawnAdb, onChild, onAnswer = () => {} }) {
  return new Promise((resolve, reject) => {
    const child = spawnAdb(adb, ['-s', serial, 'shell', '-T', `echo ${LIST_NOW} $(date +%s); ${command}; echo ${LIST_END}`], { windowsHide: true });
    onChild(child);
    const out = { entries: new Map(), gone: new Set(), denied: new Set(), now: 0 };
    let ended = false;
    let said = '';
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (line === LIST_END) ended = true;
      else if (line.startsWith(`${LIST_NOW} `)) out.now = Number(line.slice(LIST_NOW.length + 1)) || 0;
      else {
        const e = parseStatLine(line);
        if (e) {
          out.entries.set(e.path, e);
          onAnswer();
        }
      }
    });
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', (line) => {
      const no = missing.exec(line);
      const not = denied.exec(line);
      if (no) out.gone.add(no[1]);
      else if (not) out.denied.add(not[1]);
      else if (said.length < 2000) said += `${line}\n`;
      if (no || not) onAnswer();
    });
    child.on('error', reject);
    child.on('close', () => {
      if (ended) resolve(out);
      else reject(new Error(said.trim() || 'The phone stopped answering. Is it still connected?'));
    });
    child.stdin.on('error', () => {}); // adb gone: 'close' says why
    child.stdin.end(paths.map((p) => `${p}\0`).join(''));
  });
}

const findThen = (depth) => `xargs -0 sh -c 'exec find -H "$@" ${depth}-print0' sh | xargs -0 ${STAT}`;

/**
 * What changed in a phone folder. `since` is the phone's clock (seconds) when
 * the scan or the last update began, so what changed while it ran is looked at
 * again.
 */
export async function phoneChanges({ adb, serial, root, tree, since = 0, onError = () => {}, onChild = () => {}, spawnAdb = spawn, onProgress = () => {} }) {
  const changes = empty();
  const dirs = knownDirs(tree);
  const paths = dirs.map((d) => tree.pathOf(d));
  const big = [];
  dirs.forEach((d, i) => {
    for (const file of d.files) if (file.size >= BIG_FILE) big.push({ dir: d, file, path: tree.pathOf(d, file.name), folder: paths[i] });
  });
  const run = (command, list, onAnswer) => ask({ adb, serial, command, paths: list, spawnAdb, onChild, onAnswer });

  const asked = [...paths, ...big.map((b) => b.path)];
  let answered = 0;
  const now = await run(`xargs -0 stat -L -c '%f|%s|%Y|%n'`, asked, () => onProgress(++answered, asked.length));
  if (!now.entries.has(root)) throw new Error(now.gone.has(root) ? `${root} is no longer on the phone.` : `The phone didn’t answer about ${root}.`);
  changes.phoneNow = now.now;

  const changed = [];
  dirs.forEach((d, i) => {
    const e = now.entries.get(paths[i]);
    if (!e) {
      if (now.gone.has(paths[i])) changes.gone.push(d);
    } else if (!e.dir) changes.gone.push(d);
    else if (e.mtime !== d.own || (since && e.mtime >= since - SLACK_MS / 1000)) changed.push({ dir: d, path: paths[i], own: e.mtime });
  });

  const relisted = new Set();
  if (changed.length) {
    const got = await run(findThen('-mindepth 1 -maxdepth 1 '), changed.map((c) => c.path));
    const inside = new Map(changed.map((c) => [c.path, []]));
    for (const e of got.entries.values()) inside.get(e.path.slice(0, e.path.lastIndexOf('/')) || '/')?.push(e);
    const fresh = [];
    for (const { dir, path, own } of changed) {
      if (got.denied.has(path) || got.gone.has(path)) continue; // left as it was
      const files = [];
      const subs = new Set();
      for (const e of inside.get(path)) {
        const name = e.path.slice(e.path.lastIndexOf('/') + 1);
        if (e.dir) {
          subs.add(name);
          if (!dir.sub.has(name)) fresh.push(e.path);
        } else if (e.file) files.push({ name, size: e.size, mtime: e.mtime });
      }
      relisted.add(dir);
      changes.listed.push({ dir, files, subs, own });
    }
    if (fresh.length) {
      const below = await run(findThen(''), fresh);
      for (const e of below.entries.values()) {
        const segs = relSegments(root, e.path);
        if (!segs) continue;
        if (e.dir) changes.added.push({ dir: true, segs, own: e.mtime });
        else if (e.file) changes.added.push({ dir: false, segs, size: e.size, mtime: e.mtime });
      }
      for (const path of below.denied) onError(path, 'Permission denied');
    }
  }

  for (const b of big) {
    if (relisted.has(b.dir)) continue;
    const e = now.entries.get(b.path);
    if (e?.file && (e.size !== b.file.size || e.mtime !== b.file.mtime)) changes.resized.push({ dir: b.dir, name: b.file.name, size: e.size, mtime: e.mtime });
  }
  return changes;
}

const sameFiles = (a, b) => {
  if (a.length !== b.length) return false;
  const by = new Map(a.map((f) => [f.name, f]));
  return b.every((f) => by.get(f.name)?.size === f.size && by.get(f.name)?.mtime === f.mtime);
};

/**
 * Puts the changes into the tree. Folders that stay keep their ids, so the page
 * can keep them open. Returns how many folders differed and the change in size.
 */
export function applyChanges(tree, changes) {
  const before = tree.root.size;
  const differed = new Set();
  for (const d of changes.gone) {
    const parent = d.parent;
    if (tree.alive(d) && tree.removeDir(d)) differed.add(parent);
  }
  for (const { dir, files, subs, own } of changes.listed) {
    if (!tree.alive(dir)) continue;
    let differs = !sameFiles(dir.files, files);
    dir.files = files;
    for (const [name, sub] of [...dir.sub]) {
      if (subs.has(name) || sub.locked) continue;
      tree.removeDir(sub);
      differs = true;
    }
    if (own) dir.own = own;
    if (differs) differed.add(dir);
  }
  for (const { dir, name, size, mtime } of changes.resized) {
    const file = dir.files.find((f) => f.name === name);
    if (!file || !tree.alive(dir)) continue;
    Object.assign(file, { size, mtime });
    differed.add(dir);
  }
  // Shallowest first, so a folder is met before what is in it.
  const fresh = new Set();
  for (const a of [...changes.added].sort((x, y) => x.segs.length - y.segs.length)) {
    if (!a.dir) {
      tree.addFile(a.segs, a.size, a.mtime);
      continue;
    }
    let parent = tree.root;
    for (let i = 0; parent && i < a.segs.length - 1; i++) parent = parent.sub.get(a.segs[i]);
    const isNew = a.segs.length > 0 && !parent?.sub.has(a.segs.at(-1));
    tree.addDir(a.segs, a.own);
    if (!isNew) continue;
    if (parent && !fresh.has(parent)) differed.add(parent); // a folder that wasn't there
    let made = tree.root;
    for (const s of a.segs) made = made.sub.get(s);
    fresh.add(made);
  }
  tree.finish();
  return { folders: [...differed].filter((d) => tree.alive(d)).length, bytes: tree.root.size - before };
}
