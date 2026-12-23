// Free and total space of the drive holding a path. Node 18.15 and later has
// fs.statfs. The Windows 8.1 build runs on an older Node (Electron 22), which
// hasn't, so there Windows is asked through PowerShell: one call reads every
// drive, and its answer is reused for a few seconds (the page asks often, and
// starting PowerShell is slow).

import { execFile } from 'node:child_process';
import * as fsp from 'node:fs/promises';

const SCRIPT = 'foreach ($d in [IO.DriveInfo]::GetDrives()) { if ($d.IsReady) { "$($d.Name)|$($d.TotalSize)|$($d.TotalFreeSpace)|$($d.AvailableFreeSpace)" } }';

/** That script's output -> Map of "C:" -> what fs.statfs gives, with blocks of one byte. */
export function parseDriveSpace(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const [name, total, free, available] = line.split('|');
    if (!/^[a-z]:/i.test(name) || available === undefined) continue;
    out.set(name.slice(0, 2).toUpperCase(), { bsize: 1, blocks: Number(total), bfree: Number(free), bavail: Number(available) });
  }
  return out;
}

const readDrives = () => new Promise((resolve, reject) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 15_000, encoding: 'utf8' },
    (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

/** A stand-in for fs.statfs that works for paths on a drive letter; others are rejected (free space unknown). */
export function createStatfs({ read = readDrives, now = Date.now, maxAge = 3000 } = {}) {
  let known = null; // { at, drives: Promise }
  return async (path) => {
    if (!known || now() - known.at > maxAge) {
      const mine = { at: now(), drives: read().then(parseDriveSpace) };
      mine.drives.catch(() => { if (known === mine) known = null; });
      known = mine;
    }
    const space = (await known.drives).get(String(path).replace(/^\\\\\?\\/, '').slice(0, 2).toUpperCase());
    if (!space) throw new Error(`Free space of ${path} is not known`);
    return space;
  };
}

export const statfs = fsp.statfs ?? createStatfs();
