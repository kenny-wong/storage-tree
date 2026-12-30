// What can be scanned: this PC's drives and the phones adb can see.

import { findAdb, hostPortParam, mergeDevices, parseConnect, parseDevices, parseDf, parseDiskstats, parseMdns, parsePair, runAdb, serialParam } from '../lib/adb.js';
import { listDrives } from '../lib/scan-local.js';
import { fail, ok } from '../lib/http.js';
import { listed } from '../lib/phones.js';
import { pcPlaces } from '../lib/pc-places.js';
import { pcDrives } from '../lib/drives.js';
import { chooseFolder } from '../lib/pick-folder.js';
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname } from 'node:path';
import { localPath } from './scans.js';

/** This PC's usual folders (Downloads, Pictures, …) and its drives as they are now, drop targets for phone files. */
export async function pcFolders() {
  const [places, drives] = await Promise.all([pcPlaces(), pcDrives()]);
  return ok({ places, drives });
}

const isFolder = (path) => {
  try { return Boolean(path) && statSync(path).isDirectory(); } catch { return false; }
};

/** Windows' folder window, for choosing where phone files go; `path` is null when it was cancelled. */
export async function pickFolder({ body }) {
  // It starts in the folder the page shows, or the nearest one above that exists.
  let start = localPath(body?.start);
  while (start && !isFolder(start)) start = dirname(start) === start ? null : dirname(start);
  try {
    const r = await chooseFolder({ start, title: 'Choose a folder on this PC' });
    if (r.busy) return fail(409, 'picker-open', 'The folder window is already open: choose a folder there, or close it.');
    return ok({ path: r.path });
  } catch (err) {
    return fail(500, 'no-picker', `The folder window couldn’t be opened (${err.message}). Type the folder instead.`);
  }
}

/** Opens a folder on this PC in Explorer. Folders only: Explorer would run a program it is given. */
export function showFolder({ body }) {
  const path = localPath(body?.path);
  if (!isFolder(path)) return fail(404, 'no-folder', `There is no folder ${path ?? ''}.`.trim());
  if (process.platform === 'win32') spawn('explorer.exe', [path], { detached: true, stdio: 'ignore' }).unref();
  return ok({ ok: true, path });
}

export async function drives() {
  return ok({ drives: await listDrives() });
}

// The page asks every few seconds, so each connection's serial number is read once while it stays.
const hardware = new Map(); // adb serial -> ro.serialno

export async function devices(_request, run = runAdb, find = findAdb) {
  const adb = find();
  if (!adb) return ok({ adb: null, devices: [] });
  const r = await run(adb, ['devices', '-l'], { timeout: 15_000 });
  if (r.code !== 0) return ok({ adb, devices: [], error: r.stderr.trim() });
  const list = parseDevices(r.stdout);
  // The phone's own serial number tells a USB and a Wi-Fi connection to the same phone apart from two phones.
  const ready = new Set(list.filter((d) => d.state === 'device').map((d) => d.serial));
  for (const serial of hardware.keys()) if (!ready.has(serial)) hardware.delete(serial);
  await Promise.all([...ready].filter((serial) => !hardware.has(serial)).map(async (serial) => {
    const s = await run(adb, ['-s', serial, 'shell', 'getprop ro.serialno'], { timeout: 8000 });
    if (s.code === 0 && s.stdout.trim()) hardware.set(serial, s.stdout.trim());
  }));
  const hw = Object.fromEntries(hardware);
  const found = mergeDevices(list, hw);
  listed(found); // results are tied to the phones in it
  return ok({ adb, devices: found });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Pairs with a phone for Wi-Fi debugging (Developer options → Wireless
 * debugging → Pair device with pairing code), then connects to it: the phone
 * announces its connect port on the network, so the user doesn't have to type it.
 */
export async function pair({ body }, run = runAdb, pause = wait) {
  const address = hostPortParam(body?.address);
  const code = typeof body?.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!address) return fail(400, 'bad-address', 'Type the IP address and port the phone shows, such as 192.168.1.23:41235.');
  if (!/^\d{6}$/.test(code)) return fail(400, 'bad-code', 'The pairing code is the 6 digits the phone shows.');
  const adb = findAdb();
  if (!adb) return fail(400, 'no-adb', 'adb was not found.');
  const r = await run(adb, ['pair', address, code], { timeout: 30_000 });
  const p = parsePair(`${r.stdout}\n${r.stderr}`);
  if (!p.ok) return fail(400, 'pair-failed', `Pairing failed: ${p.message}`);
  const host = address.replace(/:\d+$/, '');
  for (let i = 0; i < 6; i++) {
    const m = await run(adb, ['mdns', 'services'], { timeout: 10_000 });
    const svc = parseMdns(m.stdout).find((s) => s.service.startsWith('_adb-tls-connect') && ((p.guid && s.name === p.guid) || s.address.startsWith(`${host}:`)));
    if (svc) {
      const c = parseConnect((await run(adb, ['connect', svc.address], { timeout: 20_000 })).stdout);
      return ok({ ok: true, message: c.ok ? `${p.message} Connected over Wi-Fi.` : `${p.message} Now connect with the address under Wireless debugging.`, connected: c.ok ? svc.address : null });
    }
    await pause(1000);
  }
  return ok({ ok: true, message: `${p.message} Now connect with the IP address and port shown under Wireless debugging.`, connected: null });
}

/** Connects to a phone over Wi-Fi (the IP address & port under Wireless debugging; it must have been paired once). */
export async function connect({ body }, run = runAdb) {
  const address = hostPortParam(body?.address);
  if (!address) return fail(400, 'bad-address', 'Type the IP address and port shown under Wireless debugging, such as 192.168.1.23:37000.');
  const adb = findAdb();
  if (!adb) return fail(400, 'no-adb', 'adb was not found.');
  const r = await run(adb, ['connect', address], { timeout: 20_000 });
  const c = parseConnect(`${r.stdout}\n${r.stderr}`);
  return c.ok ? ok({ ok: true, message: c.message }) : fail(400, 'connect-failed', `${c.message}. Is the phone on the same Wi-Fi with Wireless debugging on, and paired with this PC?`);
}

/** Ends a Wi-Fi connection. */
export async function disconnect({ body }, run = runAdb) {
  const serial = serialParam(body?.serial);
  if (!serial) return fail(400, 'bad-serial', 'That is not a device id adb would give.');
  const adb = findAdb();
  if (!adb) return fail(400, 'no-adb', 'adb was not found.');
  const r = await run(adb, ['disconnect', serial], { timeout: 15_000 });
  return r.code === 0 ? ok({ ok: true }) : fail(400, 'disconnect-failed', (r.stderr || r.stdout).trim() || 'adb could not disconnect.');
}

/** The phone's storage: total and free space, Android's own counts by kind, and per app. */
export async function storage({ params }) {
  const serial = serialParam(params.serial);
  if (!serial) return fail(400, 'bad-serial', 'That is not a device id adb would give.');
  const adb = findAdb();
  if (!adb) return fail(400, 'no-adb', 'adb was not found.');
  const [df, stats, model] = await Promise.all([
    runAdb(adb, ['-s', serial, 'shell', 'df -k /data /storage/emulated/0'], { timeout: 20_000 }),
    runAdb(adb, ['-s', serial, 'shell', 'dumpsys diskstats'], { timeout: 30_000 }),
    runAdb(adb, ['-s', serial, 'shell', 'getprop ro.product.marketname; getprop ro.product.model; getprop ro.build.version.release'], { timeout: 10_000 }),
  ]);
  if (df.code !== 0 && stats.code !== 0) return fail(502, 'adb', (df.stderr || stats.stderr).trim() || 'The phone did not answer.');
  const [marketName, modelName, android] = model.stdout.split(/\r?\n/).map((s) => s.trim());
  return ok({
    name: marketName || modelName || serial,
    android: android || null,
    df: parseDf(df.stdout),
    ...parseDiskstats(stats.stdout),
  });
}
