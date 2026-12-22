import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseFolder, powershellPick, setFolderPicker } from '../lib/pick-folder.js';
import { pickFolder } from '../api/sources.js';

test('the folder window’s answer comes back, null when cancelled', async () => {
  setFolderPicker(async () => 'D:\\Photos');
  assert.deepEqual(await pickFolder({ body: {} }), { status: 200, body: { path: 'D:\\Photos' } });
  setFolderPicker(async () => null);
  assert.deepEqual(await pickFolder({ body: {} }), { status: 200, body: { path: null } });
});

test('it starts in the folder shown, or the nearest one above that exists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'storage-tree-pick-'));
  const starts = [];
  setFolderPicker(async ({ start }) => { starts.push(start); return null; });
  try {
    await pickFolder({ body: { start: dir } });
    await pickFolder({ body: { start: join(dir, 'not', 'there') } });
    await pickFolder({ body: { start: 'not a full path' } });
    assert.deepEqual(starts, [dir, dir, null]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one folder window at a time, and a failure says what to do', async () => {
  let close;
  setFolderPicker(() => new Promise((ok) => { close = ok; }));
  const first = chooseFolder({});
  assert.equal((await pickFolder({ body: {} })).status, 409);
  close(null);
  assert.deepEqual(await first, { path: null });
  setFolderPicker(async () => { throw new Error('no window'); });
  const failed = await pickFolder({ body: {} });
  assert.equal(failed.status, 500);
  assert.match(failed.body.message, /no window.*Type the folder/);
  setFolderPicker(async () => 'C:\\');
  assert.equal((await pickFolder({ body: {} })).status, 200); // not left busy
});

test('PowerShell is given the folder outside the script, and no output means cancelled', async () => {
  let seen;
  const exec = (out) => (file, args, options, done) => { seen = { file, args, options }; done(null, out); };
  const start = 'C:\\it’s $here';
  assert.equal(await powershellPick({ start, title: 'T' }, { exec: exec('D:\\Sam’s é\r\n') }), 'D:\\Sam’s é');
  assert.equal(seen.options.env.STORAGE_TREE_PICK_START, start);
  assert.ok(!Buffer.from(seen.args.at(-1), 'base64').toString('utf16le').includes(start));
  assert.ok(!seen.options.windowsHide);
  assert.equal(await powershellPick({ title: 'T' }, { exec: exec('') }), null);
});
