import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEEP_MS, createDragCopies } from '../electron/drag-copies.js';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'st-copies-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const temp = join(root, 'temp');
  const ledger = join(root, 'drag-copies.json');
  mkdirSync(temp);
  const clock = { late: 0 };
  return {
    root, temp, ledger, clock,
    put(dir, file = 'a.jpg') {
      mkdirSync(join(temp, dir));
      if (file) writeFileSync(join(temp, dir, file), 'data');
    },
    has: (dir) => existsSync(join(temp, dir)),
    start: (o = {}) => createDragCopies({ ledger, temp, pid: 77, since: Date.now() - 60_000, now: () => Date.now() + clock.late, ...o }),
    written: () => JSON.parse(readFileSync(ledger, 'utf8')),
  };
}

test('a dragged copy is kept for Explorer first, then deleted; other programs’ folders stay', (t) => {
  const s = setup(t);
  const copies = s.start();
  s.put('chrome_drag77_1');
  s.put('chrome_drag77_2', null); // a drag that was let go
  s.put('chrome_drag770_1');
  s.put('chrome_drag5_1');
  s.put('chrome_drag77_x');
  copies.sweep();
  assert.ok(s.has('chrome_drag77_1') && s.has('chrome_drag77_2'));
  s.clock.late = KEEP_MS + 1000;
  copies.sweep();
  assert.deepEqual(['chrome_drag77_1', 'chrome_drag77_2', 'chrome_drag770_1', 'chrome_drag5_1', 'chrome_drag77_x'].map(s.has), [false, false, true, true, true]);
  assert.deepEqual(s.written(), []);
});

test('nothing is deleted while a file is still coming from the phone', (t) => {
  const s = setup(t);
  const copies = s.start();
  const item = new EventEmitter();
  s.put('chrome_drag77_1');
  copies.watch(item);
  s.clock.late = KEEP_MS + 1000;
  copies.sweep();
  assert.ok(s.has('chrome_drag77_1'));
  item.emit('done', {}, 'completed');
  copies.sweep();
  assert.ok(!s.has('chrome_drag77_1'));
});

test('the next run clears what the last one left, by name', (t) => {
  const s = setup(t);
  const item = new EventEmitter();
  s.put('chrome_drag77_1');
  s.start().watch(item);
  assert.deepEqual(s.written(), ['chrome_drag77_1']);
  s.put('chrome_drag77_2'); // never written down
  s.clock.late = KEEP_MS + 1000;
  s.start({ pid: 88 }).sweep();
  assert.deepEqual([s.has('chrome_drag77_1'), s.has('chrome_drag77_2')], [false, true]);
});

test('a folder from before this run with the same process id is not ours', (t) => {
  const s = setup(t);
  s.put('chrome_drag77_1');
  s.clock.late = KEEP_MS + 1000;
  s.start({ since: Date.now() + 5000 }).sweep();
  assert.ok(s.has('chrome_drag77_1'));
});

test('a ledger that is broken or names other places deletes nothing', (t) => {
  const s = setup(t);
  mkdirSync(join(s.root, 'mine'));
  writeFileSync(join(s.root, 'mine', 'keep.txt'), 'x');
  s.clock.late = KEEP_MS + 1000;
  for (const text of ['{oops', '{"a":1}', '["../mine","mine",5]']) {
    writeFileSync(s.ledger, text);
    s.start().sweep();
  }
  // A link in place of the folder is not followed, and a folder inside one stops the delete.
  symlinkSync(join(s.root, 'mine'), join(s.temp, 'chrome_drag5_1'), 'junction');
  s.put('chrome_drag5_2', null);
  mkdirSync(join(s.temp, 'chrome_drag5_2', 'sub'));
  writeFileSync(s.ledger, '["chrome_drag5_1","chrome_drag5_2"]');
  s.start().sweep();
  assert.ok(existsSync(join(s.root, 'mine', 'keep.txt')));
  assert.ok(s.has('chrome_drag5_2'));
});
