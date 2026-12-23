import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStatfs, parseDriveSpace } from '../lib/statfs.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the description fits a Windows shortcut, or the desktop icon goes blank', () => {
  // The installer puts it in the shortcut; past 259 characters the fields after it are misread.
  assert.ok(pkg.description.length <= 200, `${pkg.description.length} characters`);
});

test('drive space read through PowerShell', () => {
  const map = parseDriveSpace('C:\\|1000|300|200\r\nd:\\|50|10|10\r\n\r\nnonsense\r\n');
  assert.deepEqual([...map.keys()], ['C:', 'D:']);
  assert.deepEqual(map.get('C:'), { bsize: 1, blocks: 1000, bfree: 300, bavail: 200 });
});

test('the statfs stand-in reads the drives once for a few seconds and rejects what it does not know', async () => {
  let reads = 0;
  let time = 0;
  const statfs = createStatfs({ read: async () => `C:\\|1000|300|${200 + ++reads}`, now: () => time, maxAge: 3000 });
  assert.equal((await statfs('C:\\Users')).bavail, 201);
  assert.equal((await statfs('\\\\?\\c:\\x')).bavail, 201);
  await assert.rejects(statfs('\\\\server\\share'));
  await assert.rejects(statfs('Z:\\'));
  time = 3001;
  assert.equal((await statfs('C:\\')).bavail, 202);
});

test('a failed drive read is tried again', async () => {
  let fail = true;
  const statfs = createStatfs({ read: async () => { if (fail) throw new Error('no PowerShell'); return 'C:\\|1|1|1'; }, now: () => 0 });
  await assert.rejects(statfs('C:\\'));
  fail = false;
  assert.equal((await statfs('C:\\')).blocks, 1);
});
