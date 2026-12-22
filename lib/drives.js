// This PC's drives as they are now, with each one's name and serial number, so
// the page can list them as drop targets and recognise a drive that has come
// back under another letter.

import { execFile } from 'node:child_process';
import { listDrives } from './scan-local.js';

const SCRIPT = '[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, VolumeName, VolumeSerialNumber, DriveType | ConvertTo-Json -Compress';
const TYPES = { 2: 'removable', 4: 'network', 5: 'cd' };

/** That script's output -> Map of "C:" -> { name, serial, type }. */
export function parseVolumes(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return new Map();
  }
  return new Map([data].flat().filter((v) => typeof v?.DeviceID === 'string')
    .map((v) => [v.DeviceID.toUpperCase(), { name: v.VolumeName ?? '', serial: v.VolumeSerialNumber ?? '', type: TYPES[v.DriveType] ?? 'fixed' }]));
}

const readVolumes = () => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve('');
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 15_000, encoding: 'utf8' }, (err, stdout) => resolve(err ? '' : stdout));
});

/**
 * A function giving the drives as [{ path, name, serial, type, total, free }].
 * Seeing which letters are there is quick and done each time; names and serial
 * numbers take PowerShell, so they are read again only when the drives have
 * changed (or after `maxAge`).
 */
export function createPcDrives({ list = listDrives, read = readVolumes, now = Date.now, maxAge = 5 * 60_000 } = {}) {
  let known = null; // { key, at, volumes: Promise }
  return async () => {
    const drives = (await list()).filter((d) => d.total); // an empty card reader has none
    const key = drives.map((d) => `${d.path}${d.total}`).join('|');
    if (!known || known.key !== key || now() - known.at > maxAge) known = { key, at: now(), volumes: read().then(parseVolumes) };
    const mine = known;
    const volumes = await mine.volumes;
    if (!volumes.size && known === mine) known = null; // not read: try again next time
    return drives.map((d) => {
      const v = volumes.get(d.path.slice(0, 2).toUpperCase());
      return { path: d.path, name: v?.name ?? '', serial: v?.serial ?? '', type: v?.type ?? 'fixed', total: d.total, free: d.free };
    });
  };
}

export const pcDrives = createPcDrives();
