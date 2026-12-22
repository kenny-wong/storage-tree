import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPcDrives, parseVolumes } from '../lib/drives.js';
import { driveLabel, followDrive, letterOf } from '../public/pc-drives.js';
import { noDrive } from '../api/scans.js';

const volume = (letter, name, serial, type = 3) => ({ DeviceID: letter, VolumeName: name, VolumeSerialNumber: serial, DriveType: type });

test('volume names and serial numbers, from one drive or several', () => {
  assert.deepEqual([...parseVolumes(JSON.stringify(volume('c:', 'Win 11', 'AA')))], [['C:', { name: 'Win 11', serial: 'AA', type: 'fixed' }]]);
  const two = parseVolumes(JSON.stringify([volume('C:', null, null), volume('E:', 'Card', 'BB', 2)]));
  assert.deepEqual(two.get('C:'), { name: '', serial: '', type: 'fixed' });
  assert.equal(two.get('E:').type, 'removable');
  assert.equal(parseVolumes('').size, 0);
});

test('names are read again only when the drives change, and a failed read is tried again', async () => {
  let drives = [{ path: 'C:\\', total: 100, free: 40 }, { path: 'E:\\', total: null, free: null }];
  let answer = '';
  let reads = 0;
  let time = 0;
  const pc = createPcDrives({ list: async () => drives, read: async () => { reads++; return answer; }, now: () => time, maxAge: 1000 });
  assert.deepEqual(await pc(), [{ path: 'C:\\', name: '', serial: '', type: 'fixed', total: 100, free: 40 }]); // the empty reader is left out
  answer = JSON.stringify([volume('C:', 'Win', 'AA'), volume('I:', 'Video', 'BB')]);
  assert.equal((await pc())[0].name, 'Win');
  assert.equal(reads, 2);
  drives = [{ path: 'C:\\', total: 100, free: 10 }];
  assert.equal((await pc())[0].free, 10); // free space is always fresh
  assert.equal(reads, 2);
  drives = [...drives, { path: 'I:\\', total: 200, free: 200 }]; // plugged in
  assert.equal((await pc())[1].name, 'Video');
  assert.equal(reads, 3);
  time = 5000;
  await pc();
  assert.equal(reads, 4);
});

test('a remembered folder follows its drive to a new letter, and isn’t taken by another drive at the old one', () => {
  const drives = [{ path: 'C:\\', serial: 'AA' }, { path: 'F:\\', serial: 'SSD' }, { path: 'I:\\', serial: 'OTHER' }];
  assert.deepEqual(followDrive('I:\\Video\\new', 'SSD', drives), { path: 'F:\\Video\\new', missing: false });
  assert.deepEqual(followDrive('I:', 'SSD', drives), { path: 'F:', missing: false });
  assert.deepEqual(followDrive('I:\\Video', 'GONE', drives), { path: 'I:\\Video', missing: true });
  assert.deepEqual(followDrive('G:\\x', '', drives), { path: 'G:\\x', missing: true });
  assert.deepEqual(followDrive('C:\\Users', 'AA', drives), { path: 'C:\\Users', missing: false });
  assert.deepEqual(followDrive('c:\\Users', null, drives), { path: 'c:\\Users', missing: false }); // saved before serials were kept
  assert.deepEqual(followDrive('\\\\nas\\share', 'SSD', drives), { path: '\\\\nas\\share', missing: false });
  assert.deepEqual(followDrive('I:\\Video', 'SSD', []), { path: 'I:\\Video', missing: false }); // drives not read
});

test('drives are called by name and letter', () => {
  assert.equal(driveLabel({ path: 'I:\\', name: 'Video', type: 'fixed' }), 'Video (I:)');
  assert.equal(driveLabel({ path: 'E:\\', name: '', type: 'removable' }), 'Removable drive (E:)');
  assert.equal(driveLabel({ path: 'C:\\', name: '', type: 'fixed' }), 'Local disk (C:)');
  assert.equal(letterOf('\\\\nas\\share'), null);
});

test('nothing is copied to a drive that isn’t there', { skip: process.platform !== 'win32' }, () => {
  assert.equal(noDrive('C:\\no\\such\\folder\\yet'), null);
  const missing = 'QRSTUVWXYZ'.split('').map((c) => `${c}:\\Video`).find((p) => noDrive(p));
  assert.match(noDrive(missing).body.message, /isn’t there.*plugged in/);
});
