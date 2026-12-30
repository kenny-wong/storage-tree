// How far a scan has got (no DOM, so it is unit tested). A scan doesn't know
// how much there is until it has read it all, so the bar goes by what is known
// beforehand: the number of items the last scan of the same folder found, or,
// for a whole drive or a phone's whole storage, the space in use. A quick scan
// knows how many folders it has to ask about.

import { isWholeShared, phoneUsed } from './phone-gap.js';

const KEEP = 50;

/** One name per place scanned: PC folders ignore case and a trailing backslash. */
export function placeKey({ source, serial, phone, path }) {
  if (source === 'phone') return `phone|${phone ?? serial}|${path.replace(/(.)\/+$/, '$1')}`;
  return `pc|${path.replace(/\\+$/, '').toLowerCase()}`;
}

/** The remembered sizes with this finished scan added, newest last, the oldest let go. */
export function remember(sizes, scan) {
  if (scan.state !== 'done' || !scan.entries) return sizes;
  const key = placeKey(scan);
  const rest = Object.entries(sizes).filter(([k]) => k !== key);
  return Object.fromEntries([...rest, [key, scan.entries]].slice(-KEEP));
}

/** The space in use a scan of this place should come to, or null when it is only part of a drive or phone. */
function usedSpace(scan, { drives, storage }) {
  if (scan.source !== 'phone') {
    const drive = drives.find((d) => placeKey({ path: d.path }) === placeKey(scan));
    return drive?.total != null ? drive.total - drive.free : null;
  }
  if (!storage || !isWholeShared(scan.path)) return null;
  // Apps and their private data are in the phone's "used" but a scan can't see them.
  const hidden = (storage.categories ?? []).filter((c) => c.key === 'apps' || c.key === 'appData').reduce((n, c) => n + c.size, 0);
  const used = phoneUsed(storage);
  return used == null ? null : used - hidden;
}

/**
 * What the bar shows: { fraction (0 to 0.99, or null when there is nothing to
 * go by), by: 'last' | 'used' | 'folders' | null }, or null when nothing is
 * being scanned. `drives` are this PC's, `storage` the scanned phone's summary.
 */
export function scanProgress(scan, { sizes = {}, drives = [], storage = null } = {}) {
  const share = (part, whole, by) => ({ fraction: Math.min(0.99, Math.max(0, part / whole)), by });
  if (scan.update?.state === 'running') {
    return scan.update.total ? share(scan.update.done, scan.update.total, 'folders') : { fraction: null, by: null };
  }
  if (scan.state !== 'scanning') return null;
  const last = sizes[placeKey(scan)];
  if (last > 0) return share(scan.entries, last, 'last');
  const used = usedSpace(scan, { drives, storage });
  if (used > 0) return share(scan.root?.size ?? 0, used, 'used');
  return { fraction: null, by: null };
}

export const BASIS = {
  last: 'Going by the number of items the last scan here found',
  used: 'Going by the space in use',
  folders: 'Folders checked for changes',
};
