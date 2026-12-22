import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draggedFile, keepDate } from '../electron/drag-date.js';

const DATE = 'Mon, 21 Dec 2026 18:42:03 GMT';

function setup(t) {
  const temp = mkdtempSync(join(tmpdir(), 'st-drag-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const put = (dir, name, text, seconds) => {
    mkdirSync(join(temp, dir), { recursive: true });
    const path = join(temp, dir, name);
    writeFileSync(path, text);
    if (seconds) utimesSync(path, seconds, seconds);
    return path;
  };
  return { put, where: { temp, pid: 77 } };
}

const download = ({ name = 'a.jpg', size = 4, date = DATE, savePath = '' } = {}) => Object.assign(new EventEmitter(), {
  getFilename: () => name, getReceivedBytes: () => size, getLastModifiedTime: () => date, getSavePath: () => savePath,
});

test('the dragged file is this process’s newest with that name and size', (t) => {
  const { put, where } = setup(t);
  mkdirSync(join(where.temp, 'chrome_drag77_9')); // an abandoned drag
  put('chrome_drag77_1', 'a.jpg', 'old!', 1000);
  const newest = put('chrome_drag77_2', 'a.jpg', 'new!', 2000);
  put('chrome_drag77_3', 'a.jpg', 'another size', 3000);
  put('chrome_drag770_1', 'a.jpg', 'app2', 3000); // another process
  assert.equal(draggedFile('a.jpg', 4, where), newest);
  assert.equal(draggedFile('b.jpg', 4, where), null);
});

test('a finished drag gets the phone’s date before the event returns', (t) => {
  const { put, where } = setup(t);
  const path = put('chrome_drag77_1', 'a.jpg', 'data');
  const item = download();
  keepDate(item, where);
  item.emit('done', {}, 'completed');
  assert.equal(statSync(path).mtimeMs, Date.parse(DATE));
  const saved = put('elsewhere', 'b.jpg', 'data');
  const other = download({ name: 'b.jpg', savePath: saved });
  keepDate(other, where);
  other.emit('done', {}, 'completed');
  assert.equal(statSync(saved).mtimeMs, Date.parse(DATE));
});

test('a cancelled drag, or one without a date, is left alone', (t) => {
  const { put, where } = setup(t);
  const path = put('chrome_drag77_1', 'a.jpg', 'data', 5000);
  for (const [item, state] of [[download(), 'cancelled'], [download({ date: '' }), 'completed']]) {
    keepDate(item, where);
    item.emit('done', {}, state);
    assert.equal(statSync(path).mtimeMs, 5000 * 1000);
  }
});
