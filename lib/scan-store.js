// The last complete scan of this PC and of a phone, kept on this PC so they come
// back after the app is closed, restarted or updated. One gzipped file each: a
// line describing the scan, then a line per folder (parents first):
// [parent's line, name, own date, locked, [[file name, size, date]…]].

import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGzip, gunzip } from 'node:zlib';
import { createTree } from './tree.js';

export const SOURCES = ['local', 'phone'];
const VERSION = 1;
const CHUNK = 64 * 1024;
const unzip = promisify(gunzip);
const breathe = () => new Promise((r) => setImmediate(r));

/** Development copies keep their own, so trying one out never replaces the installed app's results. */
export const scansDir = () => process.env.STORAGE_TREE_SCANS_DIR
  || join(process.env.LOCALAPPDATA || tmpdir(), process.env.STORAGE_TREE_INSTALLED ? 'Storage Tree' : 'Storage Tree (development)', 'scans');

const fileOf = (folder, source) => join(folder, `${source}.jsonl.gz`);

/** What is kept about a scan besides its folders. */
function header(scan) {
  const { source, path, serial, label, method, started, finished, checked, phoneStarted, phoneChecked, errors, errorCount } = scan;
  return {
    v: VERSION, source, path, serial, label, sep: scan.tree.sep, method, started, finished, checked, phoneStarted, phoneChecked, errors, errorCount,
    admin: scan.admin?.state === 'done' ? scan.admin : undefined,
    update: scan.update?.state === 'done' ? scan.update : undefined,
    entries: scan.tree.entries,
  };
}

function* lines(scan) {
  const { tree } = scan;
  const line = new Map(); // folder -> its number in the file
  let chunk = `${JSON.stringify(header(scan))}\n`;
  for (let i = 0; i < tree.dirs.length; i++) {
    const d = tree.dirs[i];
    if (!tree.alive(d)) continue; // deleted
    line.set(d, line.size);
    chunk += `${JSON.stringify([d.parent ? line.get(d.parent) : -1, d.name, d.own, d.locked ? 1 : 0, d.files.map((f) => [f.name, f.size, f.mtime])])}\n`;
    if (chunk.length >= CHUNK) {
      yield chunk;
      chunk = '';
    }
  }
  if (chunk) yield chunk;
}

/** Writes beside the old file and renames, so a half-written one never replaces it. */
export async function writeScan(folder, scan) {
  await mkdir(folder, { recursive: true });
  const file = fileOf(folder, scan.source);
  const part = `${file}.${process.pid}.tmp`;
  try {
    await pipeline(Readable.from(lines(scan)), createGzip({ level: 1 }), createWriteStream(part));
    await rename(part, file);
  } catch (err) {
    await unlink(part).catch(() => {});
    throw err;
  }
}

/** The kept scan of a source as { …header, tree }, or null when there is none or it can't be read. */
export async function readScan(folder, source) {
  try {
    const data = await unzip(await readFile(fileOf(folder, source)));
    let at = 0;
    const next = () => {
      const end = data.indexOf(10, at);
      if (end < 0) return null;
      const value = JSON.parse(data.toString('utf8', at, end));
      at = end + 1;
      return value;
    };
    const head = next();
    if (head?.v !== VERSION || head.source !== source) return null;
    const tree = createTree(head.path, head.sep);
    const dirs = [];
    for (let row = next(); row; row = next()) {
      const [parent, name, own, locked, files] = row;
      dirs.push(tree.restoreDir(parent < 0 ? null : dirs[parent], name, own, locked, files));
      if (dirs.length % 5000 === 0) await breathe(); // a big drive: keep answering the page
    }
    if (!dirs.length) return null;
    tree.restored(head.entries);
    return { ...head, tree };
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`The kept ${source} scan can’t be read:`, err.message);
    return null;
  }
}

/** Removes files a save that was cut off left behind. */
async function tidy(folder) {
  for (const name of await readdir(folder).catch(() => [])) {
    const f = join(folder, name);
    if (name.endsWith('.tmp') && Date.now() - (await stat(f).then((s) => s.mtimeMs, () => Date.now())) > 3_600_000) await unlink(f).catch(() => {});
  }
}

/** Saves in the background, a moment after being asked, so several deletes in a row are one write. */
export function createScanStore(folder, { delay = 1000 } = {}) {
  const waiting = new Map(); // source -> the scan to write next
  let timer = null;
  let writing = 0;
  let chain = Promise.resolve();
  tidy(folder);

  const flush = () => {
    clearTimeout(timer);
    timer = null;
    for (const scan of waiting.values()) {
      writing++;
      chain = chain.then(() => writeScan(folder, scan))
        .catch((err) => console.error(`The ${scan.source} scan couldn’t be kept:`, err.message))
        .finally(() => { writing--; });
    }
    waiting.clear();
    return chain;
  };

  return {
    save(scan) {
      waiting.set(scan.source, scan);
      timer ??= setTimeout(flush, delay);
    },
    /** Writes what is waiting now; resolves when everything is on the disk. */
    flush,
    unsaved: () => waiting.size > 0 || writing > 0,
    load: (source) => readScan(folder, source),
  };
}
