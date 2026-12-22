import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICONS, MAX_NAME, readNotes, setNote, writeNotes } from '../public/day-notes.js';

test('a day gets a name, an icon or both, and loses them when emptied', () => {
  let notes = setNote(new Map(), '2026-7-31', { name: '  Summer picnic ', icon: '⭐' });
  notes = setNote(notes, '2026-8-1', { name: '', icon: '❤️' });
  notes = setNote(notes, '2026-8-2', { name: 'Match day', icon: '' });
  assert.deepEqual(notes.get('2026-7-31'), { name: 'Summer picnic', icon: '⭐' });
  assert.deepEqual([...readNotes(writeNotes(notes))], [...notes]); // kept and read back
  notes = setNote(notes, '2026-8-1', { name: '  ', icon: '' });
  assert.deepEqual([...notes.keys()], ['2026-7-31', '2026-8-2']);
});

test('damaged or foreign kept text is left out', () => {
  assert.equal(readNotes(null).size, 0);
  assert.equal(readNotes('{oops').size, 0);
  assert.equal(readNotes('null').size, 0);
  const got = readNotes(JSON.stringify({ '2026-1-2': { name: 'x'.repeat(200), icon: '<b>' }, folders: { name: 'no' }, '2026-1-3': 5, '2026-1-4': { icon: ICONS[0][0] } }));
  assert.deepEqual([...got], [['2026-1-2', { name: 'x'.repeat(MAX_NAME), icon: '' }], ['2026-1-4', { name: '', icon: '⭐' }]]);
});
