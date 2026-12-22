// What the page says about this PC's drives, and where a remembered folder is
// now. No DOM here.

/** "i:\\Video" -> "I:"; null for anything without a drive letter. */
export const letterOf = (path) => /^[a-z]:/i.exec(path ?? '')?.[0].toUpperCase() ?? null;

export function driveLabel(drive) {
  const kind = { removable: 'Removable drive', network: 'Network drive', cd: 'Disc' }[drive.type] ?? 'Local disk';
  return `${drive.name || kind} (${letterOf(drive.path)})`;
}

/**
 * Where a folder saved on the drive numbered `serial` is now: under the drive's
 * new letter if that changed, and `missing` when the drive isn't connected (even
 * if another one has taken its letter).
 */
export function followDrive(path, serial, drives) {
  const letter = letterOf(path);
  if (!letter || !drives.length) return { path, missing: false }; // a network path, or the drives aren't known
  const here = drives.find((d) => letterOf(d.path) === letter);
  if (!serial || here?.serial === serial) return { path, missing: !here };
  const moved = drives.find((d) => d.serial === serial);
  return moved ? { path: letterOf(moved.path) + path.slice(2), missing: false } : { path, missing: true };
}
