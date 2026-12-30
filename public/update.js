// The bar under the header for the installed app's own updates: "Downloading
// version x", "Version x is ready · Restart now" (lib/app-update.js), and one
// line after it has updated.

const SEEN_KEY = 'storage-tree:seen-version:v1';

export function initUpdate({ $, h, api, store }) {
  const bar = $('update');
  const button = $('check-update');
  let shown = null; // what the bar says now, so a poll doesn't redraw it (and keeps "What's new" open)
  let later = null; // a version put off until the app is opened again
  let installing = false;
  let said = null; // timer for the button's answer
  let soon = null; // the next look while a version downloads

  function show(key, ...kids) {
    shown = key;
    bar.hidden = !key;
    bar.replaceChildren(...kids.filter(Boolean));
  }

  const small = (text, onclick, cls = 'ghost', title = null) => h('button', { type: 'button', class: cls, title, onclick }, text);

  function offer(update) {
    if (installing) return;
    if (!update || update.version === later) {
      if (shown?.startsWith('ready ')) show(null);
      return;
    }
    if (shown === `ready ${update.version}`) return;
    const notes = update.notes?.length ? h('ul', { hidden: 'hidden' }, ...update.notes.map((n) => h('li', {}, n))) : null;
    show(`ready ${update.version}`,
      h('span', {}, `Version ${update.version} is ready. Restart the app to install it (about half a minute).`),
      notes ? small('What’s new', () => { notes.hidden = !notes.hidden; }) : null,
      small('Restart now', () => install(update, false), 'primary'),
      small('Later', () => { later = update.version; show(null); }, 'ghost', 'Hides this until the app is opened again. Closing the app installs the new version too.'),
      notes);
  }

  /** How far a download has got, looked at again every 2 s until it is over. */
  function progress(downloading) {
    clearTimeout(soon);
    if (installing) return;
    if (!downloading) {
      if (shown === 'downloading') show(null);
      return;
    }
    show('downloading', h('span', {}, `Downloading version ${downloading.version}… ${downloading.percent}%`));
    soon = setTimeout(look, 2000);
  }

  async function install(update, force) {
    installing = true;
    for (const b of bar.querySelectorAll('button')) b.disabled = true;
    try {
      await api('/api/update/install', { method: 'POST', body: JSON.stringify({ force }) });
    } catch (err) {
      installing = false;
      if (err.code === 'tasks-running') {
        show('running',
          h('span', {}, `${err.message}.`),
          small('Restart anyway', () => install(update, true), 'primary'),
          small('Keep copying', () => { show(null); offer(update); }));
      } else {
        show('failed', h('span', {}, `Version ${update.version} couldn’t be installed: ${err.message}`), small('Close', () => show(null)));
      }
      return;
    }
    show('installing', h('span', {}, `Installing version ${update.version}… The app closes and opens again by itself in about half a minute.`));
  }

  /** Takes what GET /api/version says; one look at start also tells of an update just installed. */
  function read(v, first) {
    button.hidden = !v.updates;
    if (first && v.updates) {
      const seen = store.get(SEEN_KEY);
      if (seen && seen !== v.version) show('updated', h('span', {}, `Updated to version ${v.version}.`), small('Close', () => show(null)));
      store.set(SEEN_KEY, v.version);
    }
    if (shown === 'running') return;
    if (!v.update) progress(v.downloading);
    offer(v.update);
  }

  function label(text) {
    clearTimeout(said);
    button.textContent = text;
    if (text !== 'Check for updates') said = setTimeout(() => label('Check for updates'), 6000);
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    label('Checking…');
    try {
      const r = await api('/api/update/check', { method: 'POST' });
      if (r.update) {
        later = null;
        shown = null;
        offer(r.update);
      } else progress(r.downloading);
      label(r.update ? `Version ${r.update.version} is ready`
        : r.downloading ? `Downloading ${r.downloading.version}`
          : r.error ? 'Couldn’t check' : 'Up to date');
    } catch {
      label('Couldn’t check');
    }
    button.disabled = false;
  });

  const look = () => api('/api/version').then((v) => read(v, false)).catch(() => {});
  api('/api/version').then((v) => {
    read(v, true);
    if (!v.updates) return;
    setInterval(look, 30_000);
    window.addEventListener('focus', look);
  }).catch(() => {});
}
