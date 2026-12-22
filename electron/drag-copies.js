// Clears away the copies that dragging a phone file into Explorer leaves in
// %TEMP%\chrome_drag<process id>_<random>. Chromium never deletes them, and
// Chrome and other programs use the same kind of folder, so only folders this
// app made are touched: those with this process's id made since it started,
// and those an earlier run wrote down in `ledger`. No Electron here, so it can
// be tested.

import { lstatSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Explorer copies from the folder after the drop, and may first ask "Replace or skip?", so a copy stays this long. */
export const KEEP_MS = 15 * 60_000;
const NAME = /^chrome_drag\d+_\d+$/;

/** Deletes a folder's plain files and then the folder. False when something is in use, or isn't a plain file. */
function removeCopy(path) {
  try {
    for (const e of readdirSync(path, { withFileTypes: true })) {
      if (!e.isFile()) return false;
      unlinkSync(join(path, e.name));
    }
    rmdirSync(path);
    return true;
  } catch (err) {
    return err.code === 'ENOENT';
  }
}

export function createDragCopies({ ledger, temp = tmpdir(), pid = process.pid, since = Date.now() - process.uptime() * 1000, now = Date.now }) {
  let running = 0; // drags still being fetched from the phone
  let saved = '[]';
  const names = new Set();
  try {
    saved = readFileSync(ledger, 'utf8');
    for (const n of JSON.parse(saved)) if (typeof n === 'string' && NAME.test(n)) names.add(n);
  } catch { /* none yet, or unreadable: nothing is known to be ours */ }

  const folder = (name) => {
    const s = lstatSync(join(temp, name), { throwIfNoEntry: false });
    return s?.isDirectory() ? s : null;
  };

  /** Finds this run's folders and writes them down, so the next start can clear what is left. */
  function note() {
    for (const n of readdirSync(temp)) {
      // An older folder with our process id belongs to a program that had the id before.
      if (NAME.test(n) && n.startsWith(`chrome_drag${pid}_`) && folder(n)?.birthtimeMs >= since) names.add(n);
    }
    const text = JSON.stringify([...names]);
    if (text === saved) return;
    writeFileSync(ledger, text);
    saved = text;
  }

  function quietly(run) {
    try {
      run();
    } catch (err) {
      console.error('Clearing dragged copies', err);
    }
  }

  /** Deletes the copies that are old enough; one in use is tried again next time. */
  const sweep = () => quietly(() => {
    note();
    if (running) return;
    for (const n of [...names]) {
      const s = folder(n);
      // The folder's own date is when the file was finished; the file has the phone's date.
      if (s && now() - Math.max(s.mtimeMs, s.birthtimeMs) < KEEP_MS) continue;
      if (!s || removeCopy(join(temp, n))) names.delete(n);
    }
    note();
  });

  /** For a session's `will-download`. */
  function watch(item) {
    running++;
    quietly(note);
    item.once('done', () => {
      running--;
      quietly(note);
    });
  }

  return { sweep, watch };
}
