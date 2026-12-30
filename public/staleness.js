// How old a scan's result is, in words, and when to say so (no DOM, so it is unit tested).

/** A result this old may no longer match the disk or phone. */
export const STALE_MS = 10 * 60_000;
/** After "Keep this result", the reminder stays away this long. */
export const QUIET_MS = 60 * 60_000;

export const isStale = (asOf, now) => Boolean(asOf) && now - asOf >= STALE_MS;

/** Whether to put the reminder in front of the result again. */
export function shouldRemind({ asOf, dismissedAt = null, now }) {
  if (!isStale(asOf, now)) return false;
  return dismissedAt == null || dismissedAt < asOf || now - dismissedAt >= QUIET_MS;
}

/** "just now", "1 minute ago", "3 hours ago", "2 days ago". */
export function ageText(ms) {
  const minutes = Math.floor(ms / 60_000);
  const of = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return of(minutes, 'minute');
  if (minutes < 24 * 60) return of(Math.floor(minutes / 60), 'hour');
  return of(Math.floor(minutes / (24 * 60)), 'day');
}

/** The time of day, with the date when it isn't today: "14:32", "29 Dec, 14:32". */
export function clockText(at, now) {
  const d = new Date(at);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}
