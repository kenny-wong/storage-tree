// The Browse tab's sums (no DOM, so they are unit tested): what is shown in
// which order, what may be opened, and which tiles are on screen.

import { kindOf, KIND_NAMES } from './kinds.js';

export const extOf = (name) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
};

export const kindOfEntry = (e) => (e.dir ? 'dir' : kindOf(extOf(e.name)));

/** "JPG picture" style type names, as a Type column shows them. */
export function typeName(e) {
  if (e.dir) return 'Folder';
  const ext = extOf(e.name);
  const kind = { image: 'picture', video: 'video', audio: 'audio', document: 'document', archive: 'archive', app: 'app', data: 'data' }[kindOf(ext)] ?? 'file';
  return ext ? `${ext.toUpperCase()} ${kind}` : 'File';
}

// Opened in their Windows programs from here: only kinds that can't run anything by being opened.
const OPENABLE = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'dng', 'avif',
  'mp4', 'mov', 'mkv', 'avi', 'wmv', 'webm', 'm4v', '3gp', 'mts', 'm2ts', 'mpg', 'mpeg',
  'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'wma', 'amr', 'pdf', 'txt', 'csv', 'docx', 'xlsx', 'pptx']);
export const canOpen = (name) => OPENABLE.has(extOf(name));

const VIEWABLE = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif']);
/** Pictures shown in the page's own viewer. */
export const canView = (name) => VIEWABLE.has(extOf(name));

/** Videos played in the viewer, with the type they are served as (QuickTime files are MP4 inside, as far as a browser cares). */
export const VIDEO_TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', '3gp': 'video/3gpp', webm: 'video/webm', mkv: 'video/webm' };
export const canPlay = (name) => extOf(name) in VIDEO_TYPES;

/** Which second of a video its preview is taken from: a little in, since many start black or blurred. */
export const frameTime = (seconds) => (Number.isFinite(seconds) && seconds > 0 ? Math.min(1, seconds / 2) : 0);

export const hasPreview = (e) => !e.dir && (['image', 'video'].includes(kindOfEntry(e))) && extOf(e.name) !== 'svg' && extOf(e.name) !== 'ico';

const collator = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.name, b.name) || (a.name < b.name ? -1 : 1);
const pixels = (m) => (m ? m[0] * m[1] : 0);

export const SORTS = {
  name: byName,
  date: (a, b) => a.mtime - b.mtime,
  size: (a, b) => a.size - b.size,
  type: (a, b) => collator.compare(typeName(a), typeName(b)),
  dims: (a, b, media) => pixels(media[a.name]) - pixels(media[b.name]),
  length: (a, b, media) => (media[a.name]?.[2] ?? 0) - (media[b.name]?.[2] ?? 0),
};

/**
 * The entries to show: folders first (by name, or by date when sorting by
 * date), then files in order; filtered by text in the name and by kind
 * ('all', 'image', 'video', 'other').
 */
export function arrange(entries, { sort = 'date', desc = true, text = '', kind = 'all', hidden = false, media = {} } = {}) {
  const t = text.trim().toLowerCase();
  const shown = entries.filter((e) => {
    if (!hidden && e.name.startsWith('.')) return false;
    if (t && !e.name.toLowerCase().includes(t)) return false;
    if (kind === 'all' || e.dir) return true;
    const k = kindOfEntry(e);
    return kind === 'other' ? k !== 'image' && k !== 'video' : k === kind;
  });
  const cmp = SORTS[sort] ?? byName;
  const way = desc ? -1 : 1;
  return shown.sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    const c = a.dir && sort !== 'name' && sort !== 'date' ? 0 : way * cmp(a, b, media);
    return c || byName(a, b);
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * The headings of a list already sorted by date: one for each day, in the
 * order shown, as [{ key, label, year, month, first, count }]. Folders (which
 * come first) and files without a date get their own. Empty when no file has
 * a date, as there is then nothing to group.
 */
export function dayGroups(entries) {
  const groups = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let key = 'folders';
    let label = 'Folders';
    let year = null;
    let month = null;
    if (!e.dir && !e.mtime) {
      key = 'undated';
      label = 'No date';
    } else if (!e.dir) {
      const d = new Date(e.mtime * 1000);
      year = d.getFullYear();
      month = d.getMonth();
      key = `${year}-${month + 1}-${d.getDate()}`;
      label = `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[month]} ${year}`;
    }
    if (groups.at(-1)?.key === key) groups.at(-1).count++;
    else groups.push({ key, label, year, month, first: i, count: 1 });
  }
  return groups.some((g) => g.year != null) ? groups : [];
}

/**
 * Where items go in a scrolling area `width` wide, and which of them are near
 * the part on screen. With `groups` (dayGroups), each starts on a new row
 * under a heading `headH` high.
 */
export function windowOf({ count, width, height, scrollTop, cellW, cellH, groups = null, headH = 0, over = 2 }) {
  const cols = Math.max(1, Math.floor(width / cellW));
  const head = groups?.length ? headH : 0;
  let total = 0;
  let rows = 0;
  const sections = (groups?.length ? groups : count ? [{ first: 0, count }] : []).map((g) => {
    const s = { ...g, rows: Math.ceil(g.count / cols), top: total };
    s.height = head + s.rows * cellH;
    total += s.height;
    rows += s.rows;
    return s;
  });
  const from = scrollTop - over * cellH;
  const to = scrollTop + height + over * cellH;
  const near = sections.filter((s) => s.top + s.height > from && s.top < to);
  const rowsIn = (s, y, round) => Math.min(s.rows, Math.max(0, round((y - s.top - head) / cellH)));
  const first = near.length ? near[0].first + Math.min(near[0].count, rowsIn(near[0], from, Math.floor) * cols) : count;
  const end = near.at(-1);
  const last = end ? end.first + Math.min(end.count, rowsIn(end, to, Math.ceil) * cols) : count;
  return { cols, rows, total, first, last, cellW: width / cols, cellH, head, sections, near };
}

const sectionAt = (w, i) => w.sections.findLastIndex((s) => s.first <= i);

/** The top left corner of item `i` in a windowOf() layout. */
export function placeOf(w, i) {
  const s = w.sections[sectionAt(w, i)];
  const k = i - s.first;
  return { x: (k % w.cols) * w.cellW, y: s.top + w.head + Math.floor(k / w.cols) * w.cellH };
}

/** The item `by` rows down (or up, when negative) from item `i`, in the same column or the nearest there is. */
export function rowStep(w, i, by) {
  const way = Math.sign(by);
  for (let n = Math.abs(by); n > 0; n--) {
    const at = sectionAt(w, i);
    const s = w.sections[at];
    const col = (i - s.first) % w.cols;
    const row = Math.floor((i - s.first) / w.cols) + way;
    if (row >= 0 && row < s.rows) i = s.first + Math.min(s.count - 1, row * w.cols + col);
    else {
      const next = w.sections[at + way];
      if (!next) break;
      i = next.first + Math.min(next.count - 1, (way > 0 ? 0 : (next.rows - 1) * w.cols) + col);
    }
  }
  return i;
}

/** The first heading of each month, leaving out folders and undated files. */
export function monthStarts(sections) {
  const dated = sections.filter((s) => s.year != null);
  return dated.filter((s, i) => s.year !== dated[i - 1]?.year || s.month !== dated[i - 1]?.month);
}

/**
 * The year and month marks beside the list (one for each month, at its first
 * heading), for a rail `height` high that stands for `span` of scrolling. Labels that would sit on one another are
 * left out (a month then shows as a dot); the first month of a year goes first.
 */
export function railMarks(sections, span, height, gap = 15) {
  const marks = monthStarts(sections).map((s) => ({ top: s.top, y: Math.max(0, Math.min(height - gap, (s.top / span) * height)), year: s.year, month: MONTHS[s.month].slice(0, 3), title: `${MONTHS[s.month]} ${s.year}` }));
  const startsYear = marks.filter((m, i) => m.year !== marks[i - 1]?.year);
  const fitting = (list) => {
    const kept = [];
    for (const m of list) if (kept.every((k) => Math.abs(k.y - m.y) >= gap)) kept.push(m);
    return new Set(kept);
  };
  const months = fitting([...startsYear, ...marks.filter((m) => !startsYear.includes(m))]);
  const years = fitting(startsYear);
  // A dot only where it doesn't run into a label or another dot.
  const dots = [];
  for (const m of marks) {
    if (!months.has(m) && [...months].every((k) => Math.abs(k.y - m.y) >= 10) && dots.every((d) => Math.abs(d.y - m.y) >= 6)) dots.push(m);
  }
  return {
    months: marks.filter((m) => months.has(m) || dots.includes(m)).map((m) => ({ y: m.y, top: m.top, title: m.title, label: months.has(m) ? m.month : '' })),
    years: startsYear.filter((m) => years.has(m)).map((m) => ({ y: m.y, top: m.top, title: m.title, label: String(m.year) })),
  };
}

/**
 * The selection after a click: plain = just this one, ctrl = this one on or
 * off, shift = from the anchor to this one (ctrl too = added). `names` is the
 * order shown.
 */
export function select({ names, selected, anchor }, name, { ctrl = false, shift = false } = {}) {
  if (shift && anchor != null && names.includes(anchor)) {
    const [a, b] = [names.indexOf(anchor), names.indexOf(name)].sort((x, y) => x - y);
    return { selected: new Set([...(ctrl ? selected : []), ...names.slice(a, b + 1)]), anchor };
  }
  if (ctrl) {
    const next = new Set(selected);
    if (!next.delete(name)) next.add(name);
    return { selected: next, anchor: name };
  }
  return { selected: new Set([name]), anchor: name };
}

/** The folder path's parts as [label, path], with shared storage as one part. */
export function crumbsOf(path) {
  const shared = /^\/storage\/(emulated\/\d+|[\w-]+)(?=\/|$)/.exec(path);
  const out = [];
  let rest = path;
  let at = '';
  if (shared) {
    at = shared[0];
    out.push([shared[1].startsWith('emulated') ? 'Internal storage' : `Memory card ${shared[1]}`, at]);
    rest = path.slice(at.length);
  } else {
    out.push(['/', '/']);
  }
  for (const s of rest.split('/').filter(Boolean)) {
    at = `${at}/${s}`;
    out.push([s, at]);
  }
  return out;
}

/** 83 000 ms -> "1:23". */
export function formatLength(ms) {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  const two = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Seconds since 1970 -> "14 Nov 2026 09:42". */
export function formatWhen(sec) {
  if (!sec) return '';
  return new Date(sec * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
}

/** "3 pictures, 1 folder" for a delete or save dialog. */
export function countText(items) {
  const n = { dir: 0, image: 0, video: 0, other: 0 };
  for (const e of items) {
    const k = kindOfEntry(e);
    n[k in n ? k : 'other']++;
  }
  const part = (k, one, many) => (n[k] ? `${n[k].toLocaleString('en-GB')} ${n[k] === 1 ? one : many}` : null);
  return [part('dir', 'folder', 'folders'), part('image', 'picture', 'pictures'), part('video', 'video', 'videos'), part('other', n.dir + n.image + n.video ? 'other file' : 'file', n.dir + n.image + n.video ? 'other files' : 'files')].filter(Boolean).join(', ');
}

/** The previews in one answer from the server (packPreviews): [{ name, type, whole, bytes }]. */
export function unpackPreviews(buffer) {
  const len = new DataView(buffer).getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, len)));
  let at = 4 + len;
  return header.map((p) => {
    const bytes = new Uint8Array(buffer, at, p.length);
    at += p.length;
    return { name: p.name, type: p.type, whole: p.whole, bytes };
  });
}

export { KIND_NAMES };
