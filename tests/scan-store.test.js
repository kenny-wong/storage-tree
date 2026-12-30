import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { childrenOf } from '../lib/tree.js';
import { fileName, LOCAL_FILE, OLD_PHONE_FILE, readScan } from '../lib/scan-store.js';
import { deps, latest, removeItem } from '../api/scans.js';
import { devices } from '../api/sources.js';
import { phoneId, serialFor } from '../lib/phones.js';
import * as scans from '../lib/scans.js';

const X_FILE = fileName({ source: 'phone', serial: 'X' });

const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'st-kept-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** The scan module as a newly started app has it: nothing in memory. */
let runs = 0;
const startApp = async (folder) => {
  const app = await import(`../lib/scans.js?run=${++runs}`);
  await app.keepScans(folder, { delay: 0 });
  return app;
};

const settled = async (app, scan) => {
  while (scan.finished == null) await new Promise((r) => setTimeout(r, 5));
  await app.saveScansNow();
  return scan;
};

const phoneScan = (app, fill, result = { method: 'stat' }, phone = {}) => settled(app, app.startScan(
  { source: 'phone', path: '/storage/emulated/0', serial: 'X', label: 'My phone', ...phone },
  { scanPhone: async ({ tree, onError }) => { fill(tree, onError); return result; } },
));

const rows = (app, scan) => JSON.stringify(childrenOf(app.getScan(scan.id).tree.root, { depth: 3 }), (k, v) => (k === 'id' ? undefined : v));

test('the last scans come back after a restart, without what was deleted', async (t) => {
  const folder = temp(t);
  const first = await startApp(folder);
  const scan = await phoneScan(first, (tree, onError) => {
    tree.addDir(['DCIM', 'Camera'], 1700000000);
    tree.addFile(['DCIM', 'Camera', 'a "quoted" é.jpg'], 2000, 1700000100);
    tree.addDir(['Old'], 1700000000);
    tree.addFile(['Old', 'gone.bin'], 999, 1);
    tree.addDir(['Empty'], 5);
    tree.addFile(['notes.txt'], 500, 1700000200);
    onError('/storage/emulated/0/Android/data', 'Permission denied');
  });
  scan.tree.removeDir(scan.tree.root.sub.get('Old'));
  first.keepScan(scan);
  await first.saveScansNow();

  const second = await startApp(folder);
  const [back] = await second.latestScans();
  const [was, is] = [first.scanStatus(scan), second.scanStatus(back)];
  for (const key of ['source', 'path', 'serial', 'phone', 'label', 'state', 'method', 'entries', 'errorCount', 'errors', 'asOf', 'seconds', 'canUpdate', 'root']) {
    assert.deepEqual(is[key], was[key], key);
  }
  assert.equal(is.finished, true);
  assert.equal(rows(second, back), rows(first, scan));
  assert.equal(back.tree.root.sub.get('Empty').own, 5, 'folder dates are kept for the quick scan');
  assert.equal(back.tree.root.sub.has('Old'), false);
  assert.deepEqual(readdirSync(folder), [X_FILE]);
});

test('a kept scan of this PC can be quick scanned', async (t) => {
  const [folder, root] = [temp(t), temp(t)];
  mkdirSync(join(root, 'sub'));
  writeFileSync(join(root, 'sub', 'a.txt'), 'hello');
  const first = await startApp(folder);
  await settled(first, first.startScan({ source: 'local', path: root, sep }));

  const second = await startApp(folder);
  const [back] = await second.latestScans();
  writeFileSync(join(root, 'sub', 'b.txt'), 'added while closed');
  await second.updateScan(back);
  await second.saveScansNow();
  assert.equal(back.update.state, 'done', back.update.message);
  assert.equal(back.tree.root.count, 2);
  const kept = await readScan(folder, LOCAL_FILE);
  assert.equal(kept.tree.root.count, 2);
  assert.equal(kept.update.folders, 1);
});

test('a partial or failed scan leaves the kept one as it was', async (t) => {
  const folder = temp(t);
  const app = await startApp(folder);
  await phoneScan(app, (tree) => tree.addFile(['whole.bin'], 100));
  await phoneScan(app, (tree) => tree.addFile(['part.bin'], 1), { method: 'stat', incomplete: true });
  await phoneScan(app, () => { throw new Error('unplugged'); });
  const kept = await readScan(folder, X_FILE);
  assert.deepEqual(kept.tree.root.files.map((f) => f.name), ['whole.bin']);
});

test('a scan started while the kept one is being read is the one shown', async (t) => {
  const folder = temp(t);
  await phoneScan(await startApp(folder), (tree) => tree.addFile(['old.bin'], 1));
  const app = await import(`../lib/scans.js?run=${++runs}`);
  const reading = app.keepScans(folder, { delay: 0 });
  const fresh = await phoneScan(app, (tree) => tree.addFile(['new.bin'], 2));
  await reading;
  assert.deepEqual((await app.latestScans()).map((s) => s.id), [fresh.id]);
});

test('a damaged or missing file is as no kept scan', async (t) => {
  const folder = temp(t);
  writeFileSync(join(folder, X_FILE), 'not gzip');
  t.mock.method(console, 'error', () => {});
  const app = await startApp(folder);
  assert.deepEqual(await app.latestScans(), []);
});

test('the page is given the kept results, and a delete is kept too', async (t) => {
  const folder = temp(t);
  await phoneScan(await startApp(folder), (tree) => {
    tree.addFile(['a.bin'], 10);
    tree.addFile(['b.bin'], 20);
  });
  await scans.keepScans(folder, { delay: 0 });
  const { body } = await latest();
  assert.deepEqual(body.scans.map((s) => [s.source, s.state, s.root.size]), [['phone', 'done', 30]]);

  const real = { ...deps };
  t.after(() => Object.assign(deps, real));
  Object.assign(deps, { findAdb: () => 'adb', removeOnPhone: async () => {} });
  const r = await removeItem({ params: { id: String(body.scans[0].id) }, body: { dir: 0, file: 'b.bin' } });
  assert.equal(r.status, 200);
  await scans.saveScansNow();
  assert.equal((await readScan(folder, X_FILE)).tree.root.size, 10);
});

test('each phone keeps its own result, the same phone over USB or Wi-Fi', async (t) => {
  const folder = temp(t);
  const app = await startApp(folder);
  await phoneScan(app, (tree) => tree.addFile(['a.bin'], 1), undefined, { serial: 'USB-A', phone: 'A' });
  await phoneScan(app, (tree) => tree.addFile(['b.bin'], 2), undefined, { serial: 'USB-B', phone: 'B' });
  await phoneScan(app, (tree) => tree.addFile(['a2.bin'], 3), undefined, { serial: '10.0.0.2:5555', phone: 'A' });
  assert.equal(readdirSync(folder).length, 2);

  const next = await startApp(folder);
  const back = (await next.latestScans()).map((s) => [s.phone, s.serial, s.tree.root.size]).sort();
  assert.deepEqual(back, [['A', '10.0.0.2:5555', 3], ['B', 'USB-B', 2]]);
});

test('only the four phones scanned most recently are kept', async (t) => {
  const folder = temp(t);
  const app = await startApp(folder);
  for (const [i, phone] of ['A', 'B', 'C', 'D', 'E'].entries()) {
    await phoneScan(app, (tree) => tree.addFile(['f'], 1), undefined, { serial: phone, phone });
    const at = new Date(Date.UTC(2026, 0, 1 + i)); // apart, however fast this runs
    utimesSync(join(folder, fileName({ source: 'phone', phone })), at, at);
  }
  await phoneScan(app, (tree) => tree.addFile(['f'], 1), undefined, { serial: 'E', phone: 'E' });
  assert.deepEqual(readdirSync(folder).sort(), ['B', 'C', 'D', 'E'].map((phone) => fileName({ source: 'phone', phone })).sort());
});

test('the scan 1.27.0 kept moves to its phone’s own file', async (t) => {
  const folder = temp(t);
  await phoneScan(await startApp(folder), (tree) => tree.addFile(['old.bin'], 7));
  renameSync(join(folder, X_FILE), join(folder, OLD_PHONE_FILE));
  const app = await startApp(folder);
  const [back] = await app.latestScans();
  assert.deepEqual([back.phone, back.tree.root.size], ['X', 7]);
  assert.deepEqual(readdirSync(folder), [X_FILE]);
  // Left behind again beside a newer one of that phone, it doesn't replace it.
  await phoneScan(app, (tree) => tree.addFile(['new.bin'], 9));
  writeFileSync(join(folder, OLD_PHONE_FILE), readFileSync(join(folder, X_FILE)));
  const [still] = await (await startApp(folder)).latestScans();
  assert.equal(still.tree.root.size, 9);
  assert.equal(existsSync(join(folder, OLD_PHONE_FILE)), false);
});

test('a kept result acts over the connection its phone is on now, never on another phone', async () => {
  let listed = '';
  const hardware = {};
  const run = async (_adb, args) => (args[0] === 'devices'
    ? { code: 0, stdout: `List of devices attached\n${listed}`, stderr: '' }
    : { code: 0, stdout: `${hardware[args[1]]}\n`, stderr: '' });
  const look = async () => {
    await devices({}, run, () => 'adb');
    await devices({}, run, () => 'adb');
  };
  listed = '';
  await look();
  assert.equal(serialFor('HW-A', 'USB-A'), 'USB-A', 'not connected: adb says so');
  Object.assign(hardware, { '10.0.0.2:5555': 'HW-A', 'USB-B': 'HW-B' });
  listed = '10.0.0.2:5555 device model:Fold\nUSB-B device model:Fold\n';
  await look();
  assert.equal(phoneId('10.0.0.2:5555'), 'HW-A');
  assert.equal(serialFor('HW-A', 'USB-A'), '10.0.0.2:5555');
  assert.equal(serialFor('HW-C', 'USB-B'), null, 'that connection is another phone now');
});

test('delete is refused when the result’s connection leads to another phone', async (t) => {
  const scan = await phoneScan(scans, (tree) => tree.addFile(['a.bin'], 10), undefined, { serial: 'USB-Z', phone: 'HW-Z' });
  const real = { ...deps };
  t.after(() => Object.assign(deps, real));
  let deleted = 0;
  Object.assign(deps, { findAdb: () => 'adb', removeOnPhone: async () => { deleted++; }, serialFor: () => null });
  const r = await removeItem({ params: { id: String(scan.id) }, body: { dir: 0, file: 'a.bin' } });
  assert.deepEqual([r.status, r.body.error, deleted], [409, 'other-phone', 0]);
});
