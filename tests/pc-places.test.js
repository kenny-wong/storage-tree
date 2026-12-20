import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShellFolders, placesFrom } from '../lib/pc-places.js';

const REG = [
  '',
  'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
  '    {374DE290-123F-4565-9164-39C4925E467B}    REG_EXPAND_SZ    %USERPROFILE%\\Downloads',
  '    My Pictures    REG_EXPAND_SZ    D:\\Photos and videos',
  '    Desktop    REG_EXPAND_SZ    %OneDrive%\\Desktop',
  '    Personal    REG_SZ    %NOPE%\\Documents',
  '    My Video    REG_EXPAND_SZ    %userprofile%\\Videos',
  '',
].join('\r\n');

test('shell folders are read from reg output with variables filled in, any case', () => {
  const v = parseShellFolders(REG, { USERPROFILE: 'C:\\Users\\me', OneDrive: 'C:\\Users\\me\\OneDrive' });
  assert.equal(v.get('{374DE290-123F-4565-9164-39C4925E467B}'), 'C:\\Users\\me\\Downloads');
  assert.equal(v.get('My Pictures'), 'D:\\Photos and videos'); // spaces kept
  assert.equal(v.get('Desktop'), 'C:\\Users\\me\\OneDrive\\Desktop');
  assert.equal(v.get('My Video'), 'C:\\Users\\me\\Videos');
  assert.equal(v.has('Personal'), false); // an unknown variable: not guessed
});

test('places keep their order, fall back to the home folder and leave out what is missing', () => {
  const v = parseShellFolders(REG, { USERPROFILE: 'C:\\Users\\me', OneDrive: 'C:\\Users\\me\\OneDrive' });
  const there = new Set(['C:\\Users\\me\\Downloads', 'D:\\Photos and videos', 'C:\\home\\Documents', 'C:\\Users\\me\\OneDrive\\Desktop']);
  const places = placesFrom(v, { home: 'C:\\home', isDir: (p) => there.has(p) });
  assert.deepEqual(places, [
    { label: 'Downloads', path: 'C:\\Users\\me\\Downloads' },
    { label: 'Pictures', path: 'D:\\Photos and videos' },
    { label: 'Desktop', path: 'C:\\Users\\me\\OneDrive\\Desktop' },
    { label: 'Documents', path: 'C:\\home\\Documents' },
  ]);
  assert.deepEqual(placesFrom(new Map(), { home: 'C:\\x', isDir: () => false }), []);
});
