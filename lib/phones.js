// The phones as last listed, so a scan can be tied to the phone itself (its own
// serial number) rather than to the connection it happened to come over.

let seen = [];

/** Keeps the list just read (mergeDevices' entries). */
export function listed(devices) {
  seen = devices;
}

/** The phone behind a connection: its own serial number, the same over USB and Wi-Fi. */
export const phoneId = (serial) => seen.find((d) => d.serials.includes(serial))?.id ?? serial;

/**
 * The connection to use for a phone's result: the one that phone is on now,
 * else the one it was read over (adb then says it isn't there). null when that
 * one now leads to another phone, which must not be touched.
 */
export function serialFor(phone, serial) {
  const ready = seen.filter((d) => d.state === 'device');
  const mine = ready.find((d) => d.id === phone);
  if (mine) return mine.serial;
  return ready.some((d) => d.serials.includes(serial)) ? null : serial;
}
