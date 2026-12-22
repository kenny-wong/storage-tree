import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersions, createUpdater, installerArgs, installerEnv, readOffer, tidyUpdates, updatesFolder } from '../lib/app-update.js';
import { checkUpdate, installUpdate, setUpdates, updateState } from '../api/update.js';
import { startTask } from '../lib/tasks.js';
import { offerNotes } from '../scripts/release-lib.mjs';

const quiet = { log() {}, error() {} };

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'storage-tree-update-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function offer(dir, version, { data = `installer ${version}`, ...change } = {}) {
  const file = `Storage-Tree-Setup-${version}.exe`;
  writeFileSync(join(dir, file), data);
  writeFileSync(join(dir, 'latest.json'), JSON.stringify({ version, file, size: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex'), notes: ['Something new', 5], ...change }));
  return file;
}

/** Stands in for child_process.spawn; `fails` = Windows won't run the file. */
function fakeSpawn(started, { fails = false } = {}) {
  return (path, args, options) => {
    started.push({ path, args, options });
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit(fails ? 'error' : 'spawn', fails ? new Error('blocked') : undefined));
    return child;
  };
}

test('versions compare by number, not by text', () => {
  assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
  assert.ok(compareVersions('1.12.0', '1.12.1') < 0);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('the updates folder is in the app’s own data, and the installer is silent and keeps shortcuts', () => {
  assert.equal(updatesFolder({ LOCALAPPDATA: 'C:\\A' }), join('C:\\A', 'Storage Tree', 'updates'));
  assert.equal(updatesFolder({ LOCALAPPDATA: 'C:\\A', STORAGE_TREE_UPDATES: 'D:\\u' }), 'D:\\u');
  assert.equal(updatesFolder({}), null);
  assert.deepEqual(installerArgs({ reopen: true }), ['/S', '/currentuser', '--updated', '--force-run']);
  assert.deepEqual(installerArgs({ reopen: false }), ['/S', '/currentuser', '--updated']);
  assert.deepEqual(installerEnv({ PATH: 'p', ELECTRON_RUN_AS_NODE: '1', STORAGE_TREE_INSTALLED: '1', STORAGE_TREE_BUNDLED_ADB: 'x' }), { PATH: 'p' });
});

test('only a newer version whose installer is whole is offered', async (t) => {
  const dir = folder(t);
  assert.equal(await readOffer(dir, '1.0.0'), null); // nothing there
  offer(dir, '1.13.0');
  const found = await readOffer(dir, '1.12.0');
  assert.deepEqual([found.version, found.notes], ['1.13.0', ['Something new']]);
  assert.equal(await readOffer(dir, '1.13.0'), null);
  assert.equal(await readOffer(dir, '1.14.0'), null);
  offer(dir, '1.13.0', { size: 3 });
  assert.equal(await readOffer(dir, '1.12.0'), null); // half copied
  offer(dir, '1.13.0', { sha256: '0'.repeat(64) });
  assert.equal(await readOffer(dir, '1.12.0'), null); // not the file it says
  offer(dir, '1.13.0', { file: '..\\Storage-Tree-Setup-1.13.0.exe' });
  assert.equal(await readOffer(dir, '1.12.0'), null);
  offer(dir, '1.13.0', { version: '1.99.0' });
  assert.equal(await readOffer(dir, '1.12.0'), null);
});

test('installers already installed are tidied away with their offer; a newer one stays', async (t) => {
  const dir = folder(t);
  const old = offer(dir, '1.12.0');
  assert.deepEqual(await tidyUpdates(dir, '1.12.0'), [old]);
  assert.equal(existsSync(join(dir, 'latest.json')), false);
  const next = offer(dir, '1.13.0');
  assert.deepEqual(await tidyUpdates(dir, '1.12.0'), []);
  assert.ok(existsSync(join(dir, next)));
});

test('installing starts the installer once, and a blocked one can be tried again', async (t) => {
  const dir = folder(t);
  offer(dir, '1.13.0');
  const started = [];
  const blocked = createUpdater({ dir, current: '1.12.0', spawn: fakeSpawn(started, { fails: true }), log: quiet });
  await blocked.check();
  await assert.rejects(blocked.install({ reopen: true }), /blocked/);
  assert.equal(blocked.ready().version, '1.13.0');

  started.length = 0;
  const updater = createUpdater({ dir, current: '1.12.0', spawn: fakeSpawn(started), log: quiet });
  await updater.check();
  const [a, b] = await Promise.all([updater.install({ reopen: true }), updater.install({ reopen: false })]);
  assert.equal(a, b);
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].args, ['/S', '/currentuser', '--updated', '--force-run']);
  assert.equal(started[0].options.detached, true);
  assert.equal(updater.ready(), null);
});

test('the page is told of a version, asked before copies are stopped, and the app quits after installing', async (t) => {
  setUpdates(null);
  assert.deepEqual(updateState(), { updates: false, update: null });
  assert.deepEqual((await checkUpdate()).body, { supported: false, update: null });
  assert.equal((await installUpdate({ body: {} })).status, 404);

  const ready = { version: '1.13.0', notes: ['n'], path: 'secret' };
  let installed = 0;
  let quit;
  const quitted = new Promise((ok) => { quit = ok; });
  setUpdates({ ready: () => ready, check: async () => ready, install: async () => { installed++; return ready; }, quit });
  t.after(() => setUpdates(null));
  assert.deepEqual(updateState(), { updates: true, update: { version: '1.13.0', notes: ['n'] } });
  assert.deepEqual((await checkUpdate()).body, { supported: true, update: { version: '1.13.0', notes: ['n'] } });

  let done;
  startTask({ kind: 'pull', label: 'big.mp4' }, () => new Promise((ok) => { done = ok; }));
  await new Promise((ok) => setImmediate(ok));
  const asked = await installUpdate({ body: {} });
  assert.deepEqual([asked.status, asked.body.error, installed], [409, 'tasks-running', 0]);
  assert.match(asked.body.message, /big\.mp4/);
  assert.deepEqual((await installUpdate({ body: { force: true } })).body, { installing: '1.13.0' });
  await quitted;
  done();
});

test('what is new: the release notes, else the commit’s line', () => {
  assert.deepEqual(offerNotes({ version: '1.13.0', written: '## New\n\n- **Faster** copies\n', subject: '' }), ['New', 'Faster copies']);
  assert.deepEqual(offerNotes({ version: '1.13.0', written: null, subject: 'Storage Tree 1.13.0: faster copies' }), ['faster copies']);
  assert.deepEqual(offerNotes({ version: '1.13.0', written: null, subject: 'Fix a typo' }), []);
});
