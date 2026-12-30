// POST /api/update/check: looks for a new version now, in the updates folder
// and on GitHub; a newer release starts downloading.
// POST /api/update/install { force? }: installs the new version that is waiting
// and reopens the app (409 while copies run, unless force; 404 when there's
// none). The desktop app hands in the updater (electron/main.js); without one,
// a development copy, there is never anything to install. See lib/app-update.js.

import { fail, ok } from '../lib/http.js';
import { runningTasks } from '../lib/tasks.js';

let updates = null; // { ready(), look(), downloading(), install({ reopen }), quit() }

export function setUpdates(value) {
  updates = value;
}

const shown = (offer) => (offer ? { version: offer.version, notes: offer.notes } : null);

/** Parts of GET /api/version: whether this copy can update itself, the newer version waiting, and the one downloading. */
export const updateState = () => ({ updates: Boolean(updates), update: shown(updates?.ready()), downloading: updates?.downloading() ?? null });

export async function checkUpdate() {
  if (!updates) return ok({ supported: false, update: null });
  const { update, error } = await updates.look();
  return ok({ supported: true, update: shown(update), downloading: updates.downloading(), error });
}

export async function installUpdate({ body }) {
  if (!updates?.ready()) return fail(404, 'no-update', 'There’s no new version to install.');
  const running = runningTasks();
  if (running.length && body?.force !== true) {
    return fail(409, 'tasks-running', `${running.length} ${running.length === 1 ? 'copy is' : 'copies are'} still running and would stop: ${running.map((t) => t.label).join('; ')}`);
  }
  let offer;
  try {
    offer = await updates.install({ reopen: true });
  } catch (err) {
    console.error('Installing the new version', err);
    return fail(err.code === 'noUpdate' ? 404 : 500, 'install-failed', err.message);
  }
  setTimeout(updates.quit, 500); // after this answer has gone
  return ok({ installing: offer.version });
}
