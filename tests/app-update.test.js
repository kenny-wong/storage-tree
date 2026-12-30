import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersions, createUpdater, findRelease, installerArgs, installerEnv, LATEST_RELEASE, readOffer, releaseLines, tidyUpdates, updatesFolder } from '../lib/app-update.js';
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
  assert.deepEqual(updateState(), { updates: false, update: null, downloading: null });
  assert.deepEqual((await checkUpdate()).body, { supported: false, update: null });
  assert.equal((await installUpdate({ body: {} })).status, 404);

  const ready = { version: '1.13.0', notes: ['n'], path: 'secret' };
  let installed = 0;
  let quit;
  const quitted = new Promise((ok) => { quit = ok; });
  setUpdates({ ready: () => ready, look: async () => ({ update: ready, error: false }), downloading: () => null, install: async () => { installed++; return ready; }, quit });
  t.after(() => setUpdates(null));
  assert.deepEqual(updateState(), { updates: true, update: { version: '1.13.0', notes: ['n'] }, downloading: null });
  assert.deepEqual((await checkUpdate()).body, { supported: true, update: { version: '1.13.0', notes: ['n'] }, downloading: null, error: false });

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

/** GitHub with one release, whose installer is `data`; `served` = what the download really sends. */
function fakeGitHub(version, { data = `installer ${version}`, served = data, change = {}, status = 200 } = {}) {
  const name = `Storage-Tree-Setup-${version}.exe`;
  const url = `https://github.com/kenny-wong/storage-tree/releases/download/v${version}/${name}`;
  const release = {
    tag_name: `v${version}`,
    body: '- **Faster** copies\n- A `new` tab\n\n## Install\n\n- not news\n',
    assets: [{ name, size: Buffer.byteLength(data), digest: `sha256:${createHash('sha256').update(data).digest('hex')}`, browser_download_url: url }],
    ...change,
  };
  const asked = [];
  const fetch = async (at) => {
    asked.push(at);
    if (at === LATEST_RELEASE) return new Response(JSON.stringify(release), { status });
    assert.equal(at, url);
    return new Response(served);
  };
  return { fetch, asked, name };
}

test('a release’s list of what is new, without the parts every release has', () => {
  assert.deepEqual(releaseLines('Intro\r\n\r\n- **One**\r\n- Two\r\n\r\n## Install\r\n- three'), ['One', 'Two']);
  assert.deepEqual(releaseLines('Only words\n## Install'), ['Only words']);
  assert.deepEqual(releaseLines(null), []);
});

test('only a newer release with a checkable installer from this repo counts', async () => {
  const find = (change, current = '1.12.0') => findRelease(current, { fetch: fakeGitHub('1.13.0', { change }).fetch });
  assert.deepEqual((await find()).notes, ['Faster copies', 'A new tab']);
  assert.equal(await find({}, '1.13.0'), null);
  assert.equal(await find({ draft: true }), null);
  assert.equal(await find({ prerelease: true }), null);
  assert.equal(await find({ tag_name: 'nightly' }), null);
  const [asset] = [{ name: 'Storage-Tree-Setup-1.13.0.exe', size: 5, digest: `sha256:${'a'.repeat(64)}`, browser_download_url: 'https://example.test/x.exe' }];
  assert.equal(await find({ assets: [asset] }), null); // from somewhere else
  assert.equal(await find({ assets: [{ ...asset, digest: null }] }), null);
  assert.equal(await findRelease('1.0.0', { fetch: fakeGitHub('1.13.0', { status: 404 }).fetch }), null);
  await assert.rejects(findRelease('1.0.0', { fetch: fakeGitHub('1.13.0', { status: 403 }).fetch }), /403/);
});

test('a newer release is downloaded once, checked and offered', async (t) => {
  const dir = join(folder(t), 'updates'); // not there yet
  const gh = fakeGitHub('1.13.0');
  const updater = createUpdater({ dir, current: '1.12.0', fetch: gh.fetch, log: quiet });
  assert.deepEqual(await updater.look(), { update: null, error: false });
  assert.equal(updater.downloading().version, '1.13.0');
  await updater.finished();
  assert.equal(updater.downloading(), null);
  assert.deepEqual([updater.ready().version, updater.ready().notes], ['1.13.0', ['Faster copies', 'A new tab']]);
  assert.equal(existsSync(join(dir, `${gh.name}.download`)), false);
  assert.equal((await updater.look()).update.version, '1.13.0');
  assert.equal(gh.asked.filter((u) => u !== LATEST_RELEASE).length, 1);
});

test('a download that is not the release’s installer is thrown away', async (t) => {
  for (const served of ['installer 1.13.X', 'short', `installer 1.13.0 and more`]) {
    const dir = folder(t);
    const gh = fakeGitHub('1.13.0', { served });
    const updater = createUpdater({ dir, current: '1.12.0', fetch: gh.fetch, log: quiet });
    await updater.look();
    await updater.finished();
    assert.equal(updater.ready(), null);
    assert.equal(existsSync(join(dir, gh.name)), false);
    assert.equal(existsSync(join(dir, `${gh.name}.download`)), false);
  }
});

test('a version built here that is as new is kept, and being offline is said', async (t) => {
  const dir = folder(t);
  offer(dir, '1.13.0', { data: 'built here' });
  const gh = fakeGitHub('1.13.0');
  const updater = createUpdater({ dir, current: '1.12.0', fetch: gh.fetch, log: quiet });
  await updater.look();
  assert.equal(updater.downloading(), null);
  assert.deepEqual(gh.asked, [LATEST_RELEASE]);
  const offline = createUpdater({ dir, current: '1.12.0', fetch: async () => { throw new Error('offline'); }, log: quiet });
  const r = await offline.look();
  assert.deepEqual([r.error, r.update.version], [true, '1.13.0']);
});
