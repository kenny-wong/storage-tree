// Noticing a phone that is plugged in, unplugged or allowed, without Refresh.

export const WATCH_MS = 2000;

/** What the phone list says: the same words again mean there is nothing to redraw. */
export const devicesSignature = ({ adb, devices }) => JSON.stringify([Boolean(adb), devices.map((d) => [d.serial, d.id, d.state, d.model, d.transports])]);

/**
 * Which phone to show from a new list: the one shown before while it is ready
 * (also when it moved between USB and Wi-Fi), else one that is ready.
 */
export function pickDevice(devices, before) {
  const known = before ? [before.serial, ...(before.serials ?? [])] : [];
  const same = devices.find((d) => d.serial === before?.serial)
    ?? devices.find((d) => [d.serial, ...(d.serials ?? [])].some((s) => known.includes(s)));
  if (same?.state === 'device') return same;
  return devices.find((d) => d.state === 'device') ?? same ?? devices[0] ?? null;
}

/** Whether what is shown for the phone has to be read again. */
export const phoneChanged = (before, after) => before?.serial !== after?.serial || before?.id !== after?.id || before?.state !== after?.state;

/**
 * Whether a scan is of this phone of the list: `scan.phone` is the phone's own
 * serial number, or (a result saved by 1.27.0, or a phone that didn't say) the
 * connection it was read over.
 */
export const samePhone = (scan, d) => Boolean(d) && (scan.phone === d.id || (d.serials ?? [d.serial]).includes(scan.phone));
