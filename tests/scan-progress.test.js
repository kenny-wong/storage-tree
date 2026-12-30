import test from 'node:test';
import assert from 'node:assert/strict';
import { placeKey, remember, scanProgress } from '../public/scan-progress.js';

const scan = (over) => ({ source: 'local', path: 'C:\\', state: 'scanning', entries: 0, root: { size: 0 }, ...over });
const drives = [{ path: 'C:\\', total: 1000, free: 600 }];

test('a first scan of a whole drive goes by the space in use', () => {
  assert.deepEqual(scanProgress(scan({ root: { size: 100 } }), { drives }), { fraction: 0.25, by: 'used' });
});

test('a first scan of a folder has nothing to go by', () => {
  assert.deepEqual(scanProgress(scan({ path: 'C:\\Users', root: { size: 100 } }), { drives }), { fraction: null, by: null });
});

test('a place scanned before goes by its number of items, and never shows the end early', () => {
  const sizes = remember({}, scan({ path: 'C:\\Users\\', state: 'done', entries: 200 }));
  const again = scan({ path: 'c:\\users', entries: 50 });
  assert.deepEqual(scanProgress(again, { sizes, drives }), { fraction: 0.25, by: 'last' });
  assert.equal(scanProgress({ ...again, entries: 500 }, { sizes }).fraction, 0.99);
});

test('only finished scans are remembered, the newest 50', () => {
  for (const state of ['scanning', 'cancelled', 'incomplete', 'failed']) assert.deepEqual(remember({}, scan({ state, entries: 9 })), {});
  let sizes = {};
  for (let i = 0; i < 60; i++) sizes = remember(sizes, scan({ path: `D:\\${i}`, state: 'done', entries: i + 1 }));
  assert.equal(Object.keys(sizes).length, 50);
  assert.equal(sizes[placeKey({ path: 'D:\\59' })], 60);
  assert.equal(sizes[placeKey({ path: 'D:\\0' })], undefined);
});

test('phones are told apart, and their folder names keep their case', () => {
  const at = (serial, path) => placeKey({ source: 'phone', serial, path });
  assert.notEqual(at('A', '/sdcard'), at('B', '/sdcard'));
  assert.notEqual(at('A', '/sdcard/DCIM'), at('A', '/sdcard/dcim'));
  assert.equal(at('A', '/sdcard/'), at('A', '/sdcard'));
});

test('a whole phone goes by the space used, less the apps and their data', () => {
  const storage = { df: [{ mount: '/data', total: 1000, free: 400 }], categories: [{ key: 'apps', size: 100 }, { key: 'appData', size: 100 }, { key: 'photos', size: 300 }] };
  const whole = scan({ source: 'phone', serial: 'A', path: '/storage/emulated/0', root: { size: 100 } });
  assert.deepEqual(scanProgress(whole, { storage }), { fraction: 0.25, by: 'used' });
  assert.equal(scanProgress({ ...whole, path: '/storage/emulated/0/DCIM' }, { storage }).fraction, null);
  assert.equal(scanProgress(whole, {}).fraction, null);
});

test('a quick scan shows the folders checked; a finished result has no bar', () => {
  const done = scan({ state: 'done' });
  assert.equal(scanProgress(done), null);
  assert.deepEqual(scanProgress({ ...done, update: { state: 'running', done: 30, total: 120 } }), { fraction: 0.25, by: 'folders' });
  assert.equal(scanProgress({ ...done, update: { state: 'running', done: 0, total: 0 } }).fraction, null);
  assert.equal(scanProgress({ ...done, update: { state: 'done' } }), null);
});
