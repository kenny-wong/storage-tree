// A phone file dragged into Explorer keeps its own date. Chromium downloads it
// to %TEMP%\chrome_drag<process id>_<random>\<name>, dated now, and Explorer
// then copies that file together with its date. So the date the server sends
// (Last-Modified) is put on the temporary file as soon as the download is
// done, before Explorer is told about it. No Electron here, so it can be tested.

import { readdirSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

/** This process's newest dragged file with that name and size, or null. */
export function draggedFile(name, size, { temp = tmpdir(), pid = process.pid } = {}) {
  let found = null;
  for (const dir of readdirSync(temp)) {
    if (!dir.startsWith(`chrome_drag${pid}_`)) continue;
    const path = join(temp, dir, basename(name));
    const s = statSync(path, { throwIfNoEntry: false });
    if (s?.isFile() && s.size === size && !(found?.at >= s.mtimeMs)) found = { path, at: s.mtimeMs };
  }
  return found?.path ?? null;
}

/** For a session's `will-download`: dates the finished file as the phone's. `where` is for tests. */
export function keepDate(item, where) {
  item.once('done', (event, state) => {
    if (state !== 'completed') return;
    const date = new Date(item.getLastModifiedTime());
    if (!(date.getTime() > 0)) return; // no date sent
    try {
      // Synchronous on purpose: Explorer gets the file right after this event.
      // A dragged file has no save path, so it is looked for.
      const path = item.getSavePath() || draggedFile(item.getFilename(), item.getReceivedBytes(), where);
      if (path) utimesSync(path, date, date);
    } catch (err) {
      console.error('Keeping the date of a dragged file', err); // the file itself is fine
    }
  });
}
