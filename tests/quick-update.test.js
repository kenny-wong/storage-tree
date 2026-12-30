import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { mkdirSync, mkdtempSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { applyChanges, BIG_FILE, localChanges, phoneChanges } from '../lib/quick-update.js';
import { scanLocal } from '../lib/scan-local.js';
import { LIST_END, LIST_NOW, scanPhone } from '../lib/scan-phone.js';
import { createTree } from '../lib/tree.js';
import { ageText, clockText, isStale, STALE_MS } from '../public/staleness.js';

/** Every folder and file with its size, for comparing trees. */
function listing(tree) {
  const out = [];
  const walk = (d) => {
    out.push(`${tree.pathOf(d)}/ ${d.size} ${d.count} ${d.dirCount}`);
    for (const f of d.files) out.push(`${tree.pathOf(d, f.name)} ${f.size}`);
    for (const s of d.sub.values()) walk(s);
  };
  walk(tree.root);
  return out.sort();
}

test('a quick update of a PC folder ends as a full scan would, keeping folder ids', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'st-quick-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const at = (p) => join(root, ...p.split('/'));
  for (const d of ['keep', 'edit', 'gone/inner', 'move', 'big', 'still/deep']) mkdirSync(at(d), { recursive: true });
  for (const f of ['keep/a.txt', 'edit/old.txt', 'edit/stays.txt', 'gone/inner/x.txt', 'move/one.txt', 'still/deep/s.txt']) writeFileSync(at(f), 'hello');
  writeFileSync(at('big/disk.img'), '');
  truncateSync(at('big/disk.img'), BIG_FILE);
  const past = new Date(Date.now() - 3600_000);
  for (const d of ['keep', 'edit', 'gone/inner', 'gone', 'move', 'big', 'still/deep', 'still']) utimesSync(at(d), past, past);
  utimesSync(root, past, past);

  const tree = createTree(root, sep);
  const since = Date.now();
  await scanLocal({ root, tree });
  tree.finish();
  const counts = [];
  const same = await localChanges({ tree, since, onProgress: (done, total) => counts.push([done, total]) });
  assert.ok(counts.length > 1, 'progress is reported');
  assert.deepEqual(counts.at(-1), [counts.length, counts.length]);
  assert.equal(same.listed.length, 0, 'unchanged folders aren’t read again');
  assert.deepEqual(applyChanges(tree, same), { folders: 0, bytes: 0 });
  const keepId = tree.root.sub.get('keep').id;
  const sizeBefore = tree.root.size;

  rmSync(at('edit/old.txt'));
  writeFileSync(at('edit/new.txt'), 'a new file');
  rmSync(at('gone'), { recursive: true });
  renameSync(at('move/one.txt'), at('move/two.txt'));
  mkdirSync(at('fresh/below'), { recursive: true });
  writeFileSync(at('fresh/below/f.txt'), 'made after the scan');
  truncateSync(at('big/disk.img'), BIG_FILE + 1000); // grows without its folder changing

  const changes = await localChanges({ tree, since });
  assert.ok(!changes.listed.some((l) => l.dir.name === 'keep' || l.dir.name === 'deep'), 'only changed folders are read');
  assert.equal(changes.resized.length, 1);
  const done = applyChanges(tree, changes);
  assert.equal(done.folders, 4, 'the root, edit, move and big');

  const full = createTree(root, sep);
  await scanLocal({ root, tree: full });
  full.finish();
  assert.deepEqual(listing(tree), listing(full));
  assert.equal(done.bytes, full.root.size - sizeBefore);
  assert.equal(tree.root.sub.get('keep').id, keepId);

  rmSync(root, { recursive: true, force: true });
  await assert.rejects(localChanges({ tree, since }), /no longer there/);
});

/** A stand-in phone: { path: { dir, size, mtime } }, answering the kinds of command. */
function fakePhone(files, { cut = false } = {}) {
  const asked = [];
  const line = (p) => `${files[p].dir ? '41f8' : '81b0'}|${files[p].size ?? 4096}|${files[p].mtime}|${p}`;
  const spawnAdb = (adb, args) => {
    const command = args.at(-1);
    const scanning = !command.includes('xargs -0 stat -L') && !command.includes('sh -c'); // a scan sends nothing
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    let input = '';
    const answer = () => {
      const paths = input.split('\0').filter(Boolean);
      const out = [`${LIST_NOW} 5000`];
      const err = [];
      if (scanning) out.push(...Object.keys(files).map(line));
      else if (command.includes('-mindepth 1 -maxdepth 1')) {
        asked.push(['list', paths]);
        out.push(...Object.keys(files).filter((p) => paths.includes(p.slice(0, p.lastIndexOf('/')))).map(line));
      } else if (command.includes('exec find')) {
        asked.push(['below', paths]);
        out.push(...Object.keys(files).filter((p) => paths.some((q) => p === q || p.startsWith(`${q}/`))).map(line));
      } else {
        asked.push(['known', paths]);
        for (const p of paths) {
          if (files[p]) out.push(line(p));
          else err.push(`stat: '${p}': No such file or directory`);
        }
      }
      if (!cut) out.push(LIST_END);
      child.stderr.end(err.join('\n'));
      child.stdout.end(out.join('\n'));
      setTimeout(() => child.emit('close', 0, null), 5);
    };
    child.stdin = new Writable({ write(chunk, enc, done) { input += chunk; done(); } });
    child.stdin.on('finish', () => setImmediate(answer));
    if (scanning) setImmediate(answer);
    return child;
  };
  return { spawnAdb, asked };
}

const dir = (mtime) => ({ dir: true, mtime });
const file = (size, mtime) => ({ size, mtime });

test('a quick update of a phone folder asks only about what changed', async () => {
  const files = {
    '/s': dir(100), '/s/DCIM': dir(100), '/s/DCIM/a.jpg': file(10, 90), '/s/old': dir(100), '/s/old/x': file(5, 90),
    '/s/Movies': dir(100), '/s/Movies/film.mp4': file(BIG_FILE, 90), '/s/Music': dir(100), '/s/Music/m.mp3': file(7, 90),
  };
  const tree = createTree('/s');
  const scan = await scanPhone({ adb: 'adb', serial: 'P', root: '/s', tree, spawnAdb: fakePhone(files).spawnAdb });
  tree.finish();
  assert.equal(scan.phoneStarted, 5000);
  assert.equal(tree.root.sub.get('DCIM').own, 100);

  delete files['/s/old'];
  delete files['/s/old/x'];
  files['/s'] = dir(200);
  files['/s/DCIM'] = dir(200);
  files['/s/DCIM/b.jpg'] = file(20, 190);
  files['/s/New'] = dir(200);
  files['/s/New/deep'] = dir(200);
  files['/s/New/deep/n.txt'] = file(3, 190);
  files['/s/Movies/film.mp4'] = file(BIG_FILE + 5, 190); // written to: its folder keeps its date

  const phone = fakePhone(files);
  const counts = [];
  const changes = await phoneChanges({ adb: 'adb', serial: 'P', root: '/s', tree, since: 5000, spawnAdb: phone.spawnAdb, onProgress: (done, total) => counts.push([done, total]) });
  assert.deepEqual(counts.at(-1), [counts.length, counts.length], 'every path asked about is counted once');
  assert.deepEqual(phone.asked.map(([what, p]) => [what, what === 'known' ? p.length : [...p].sort()]), [['known', 6], ['list', ['/s', '/s/DCIM']], ['below', ['/s/New']]]);
  assert.equal(changes.phoneNow, 5000);
  assert.deepEqual(applyChanges(tree, changes), { folders: 3, bytes: 20 + 3 + 5 - 5 });

  const full = createTree('/s');
  await scanPhone({ adb: 'adb', serial: 'P', root: '/s', tree: full, spawnAdb: fakePhone(files).spawnAdb });
  full.finish();
  assert.deepEqual(listing(tree), listing(full));
});

test('a phone that stops answering or loses the folder gives an error, not an empty result', async () => {
  const files = { '/s': dir(100), '/s/a': file(1, 90) };
  const tree = createTree('/s');
  tree.addDir([], 100);
  tree.addFile(['a'], 1, 90);
  tree.finish();
  await assert.rejects(phoneChanges({ adb: 'adb', serial: 'P', root: '/s', tree, spawnAdb: fakePhone(files, { cut: true }).spawnAdb }), /stopped answering/);
  delete files['/s'];
  await assert.rejects(phoneChanges({ adb: 'adb', serial: 'P', root: '/s', tree, spawnAdb: fakePhone(files).spawnAdb }), /no longer on the phone/);
});

test('the age of a result in words, and when it is old', () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime();
  assert.equal(ageText(20_000), 'just now');
  assert.equal(ageText(60_000), '1 minute ago');
  assert.equal(ageText(3 * 3600_000 + 5), '3 hours ago');
  assert.equal(ageText(50 * 3600_000), '2 days ago');
  assert.equal(clockText(new Date(2026, 11, 30, 14, 32).getTime(), now), '14:32');
  assert.equal(clockText(new Date(2026, 11, 29, 9, 5).getTime(), now), '29 Dec, 09:05');
  assert.equal(STALE_MS, 3600_000);
  assert.equal(isStale(now - STALE_MS + 1, now), false);
  assert.equal(isStale(now - STALE_MS, now), true);
  assert.equal(isStale(null, now), false);
});
