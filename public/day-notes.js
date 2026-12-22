// A name and an icon given to a day in Browse, kept on this PC by date (no DOM,
// so they are unit tested). A day is its heading's key: "2026-7-31".

export const ICONS = [['⭐', 'Favourite'], ['❤️', 'Heart'], ['🎂', 'Birthday'], ['🎉', 'Party'], ['🏸', 'Badminton'], ['🏆', 'Trophy'], ['✈️', 'Travel'], ['🏖️', 'Holiday'], ['🎓', 'School'], ['🏠', 'Home']];
export const MAX_NAME = 60;

const DAY = /^\d{4}-\d{1,2}-\d{1,2}$/;

/** A note with only what may be kept, or null when nothing is left of it. */
function clean(note) {
  const name = typeof note?.name === 'string' ? note.name.trim().slice(0, MAX_NAME) : '';
  const icon = ICONS.some(([i]) => i === note?.icon) ? note.icon : '';
  return name || icon ? { name, icon } : null;
}

/** The kept text as a Map of day -> { name, icon }; anything damaged is left out. */
export function readNotes(text) {
  let all;
  try {
    all = JSON.parse(text ?? '{}');
  } catch {
    return new Map();
  }
  return new Map(Object.entries(all ?? {}).map(([day, note]) => [day, clean(note)]).filter(([day, note]) => DAY.test(day) && note));
}

/** The notes with one day's changed; a day with neither name nor icon is dropped. */
export function setNote(notes, day, note) {
  const next = new Map(notes);
  const kept = clean(note);
  if (kept) next.set(day, kept);
  else next.delete(day);
  return next;
}

export const writeNotes = (notes) => JSON.stringify(Object.fromEntries(notes));
