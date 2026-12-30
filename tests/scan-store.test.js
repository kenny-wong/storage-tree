import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { childrenOf } from '../lib/tree.js';
import { readScan } from '../lib/scan-store.js';
import { deps, latest, removeItem } from '../api/scans.js';
import * as scans from '../lib/scans.js';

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

const phoneScan = (app, fill, result = { method: 'stat' }) => settled(app, app.startScan(
  { source: 'phone', path: '/storage/emulated/0', serial: 'X', label: 'My phone' },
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
  for (const key of ['source', 'path', 'serial', 'label', 'state', 'method', 'entries', 'errorCount', 'errors', 'asOf', 'seconds', 'canUpdate', 'root']) {
    assert.deepEqual(is[key], was[key], key);
  }
  assert.equal(is.finished, true);
  assert.equal(rows(second, back), rows(first, scan));
  assert.equal(back.tree.root.sub.get('Empty').own, 5, 'folder dates are kept for the quick scan');
  assert.equal(back.tree.root.sub.has('Old'), false);
  assert.deepEqual(readdirSync(folder), ['phone.jsonl.gz']);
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
  const kept = await readScan(folder, 'local');
  assert.equal(kept.tree.root.count, 2);
  assert.equal(kept.update.folders, 1);
});

test('a partial or failed scan leaves the kept one as it was', async (t) => {
  const folder = temp(t);
  const app = await startApp(folder);
  await phoneScan(app, (tree) => tree.addFile(['whole.bin'], 100));
  await phoneScan(app, (tree) => tree.addFile(['part.bin'], 1), { method: 'stat', incomplete: true });
  await phoneScan(app, () => { throw new Error('unplugged'); });
  const kept = await readScan(folder, 'phone');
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
  writeFileSync(join(folder, 'phone.jsonl.gz'), 'not gzip');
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
  assert.equal((await readScan(folder, 'phone')).tree.root.size, 10);
});
