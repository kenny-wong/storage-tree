// The page: choose this PC or a phone, scan, then browse the folder tree,
// treemap, largest files, file types and (phones) apps.

import { errorReason, formatBytes, formatCount, formatDate, formatPercent, formatSeconds } from './format.js';
import { KIND_NAMES, kindOf } from './kinds.js';
import { devicesSignature, phoneChanged, pickDevice, samePhone, WATCH_MS } from './device-watch.js';
import { appDirsSize, isWholeShared, notScanned, phoneUsed } from './phone-gap.js';
import { describePhoneFolder, findIn, GUIDE, KINDS } from './phone-folders.js';
import { squarify } from './treemap.js';
import { initBrowse } from './browse.js';
import { followDrive, letterOf } from './pc-drives.js';
import { initUpdate } from './update.js';
import { ageText, clockText, isStale } from './staleness.js';
import { BASIS, remember, scanProgress } from './scan-progress.js';

const $ = (id) => document.getElementById(id);
const MODE_KEY = 'storage-tree:mode:v1';
const LOCAL_PATH_KEY = 'storage-tree:local-path:v1';
const PHONE_PATH_KEY = 'storage-tree:phone-path:v1';
const SAVE_DEST_KEY = 'storage-tree:save-dest:v1';
const SAVE_VOL_KEY = 'storage-tree:save-vol:v1'; // the serial number of that folder's drive
const WIFI_ADDRESS_KEY = 'storage-tree:wifi-address:v1';
const DAY_MS = 24 * 3_600_000;
const AUTO_ADMIN_KEY = 'storage-tree:auto-admin:v1'; // '1' or '0'; on unless turned off
const TREE_SORT_KEY = 'storage-tree:tree-sort:v1'; // { by: size|date|name|count, desc }
const SCAN_SIZES_KEY = 'storage-tree:scan-sizes:v1'; // items each place held when last scanned, for the progress bar

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

/** Makes an element: h('div', { class: 'x', onclick }, 'text', child). Text is always set as text. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message || body.error || `HTTP ${res.status}`), { status: res.status, code: body.error });
  return body;
}

const caretSvg = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M6 3l5 5-5 5');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2');
  svg.append(p);
  return svg;
};

const meter = (part, whole, full = false) => h('div', { class: `meter${full ? ' full' : ''}` }, h('i', { style: `width:${whole ? Math.min(100, (part / whole) * 100).toFixed(2) : 0}%` }));

/** Column -> [label, first click descending?]. Size, files and dates start with the most; names A to Z. */
const TREE_SORTS = { name: ['Name', false], size: ['Size', true], count: ['Files', true], date: ['Modified', true] };

const state = {
  mode: 'local',
  scan: null, // status from the server
  nodes: new Map(), // folder id -> { …folder, children } (depth 2)
  expanded: new Set([0]),
  selected: 0,
  back: [], // folders opened before this one, for the Back button
  tab: 'tree',
  storage: null, // phone storage summary
  storageSerial: null,
  devices: [],
  pollTimer: null,
  info: { downloads: '', app: false },
  tasks: [],
  taskTimer: null,
  sort: readTreeSort(), // the folder list's order; the server picks and orders each folder's rows by it
  restoring: true, // until the server has said which results it kept
};

function readTreeSort() {
  try {
    const s = JSON.parse(store.get(TREE_SORT_KEY) ?? '{}');
    if (TREE_SORTS[s.by] && typeof s.desc === 'boolean') return { by: s.by, desc: s.desc };
  } catch { /* damaged: the usual order */ }
  return { by: 'size', desc: true };
}

const sortTag = () => `${state.sort.by}:${state.sort.desc ? 1 : 0}`;
/** The query string for a folder's rows in the folder list's order. */
const nodeQuery = () => `depth=3&sort=${state.sort.by}&desc=${state.sort.desc ? 1 : 0}`;

/* ---------- source: this PC / phone ---------- */

// Each source tab keeps the last scan shown on it, so switching tabs shows that tab's own result.
const views = { local: null, phone: null, browse: null };
// The results of the phones not on the Phone tab now, one each.
let otherPhones = [];

const currentView = () => (state.scan ? { scan: state.scan, nodes: state.nodes, expanded: state.expanded, selected: state.selected, back: state.back, sort: sortTag() } : null);
const freshView = (scan) => ({ scan, nodes: new Map(), expanded: new Set([0]), selected: 0, back: [], sort: sortTag() });

function switchView(from, to) {
  views[from] = currentView();
  takeView(views[to]);
}

/** Puts a kept view (or nothing) on the page. */
function takeView(v) {
  clearTimeout(state.pollTimer);
  state.scan = v?.scan ?? null;
  state.nodes = v?.nodes ?? new Map();
  state.expanded = v?.expanded ?? new Set([0]);
  state.selected = v?.selected ?? 0;
  state.back = v?.back ?? [];
  showView(v?.sort);
}

/** Draws the tab's result as the state now has it; `sort` is the order its folders were loaded in. */
function showView(sort) {
  renderBack();
  $('results').hidden = true;
  $('folder-about').hidden = true;
  if (!state.scan) {
    $('status').hidden = true;
    renderProgress();
    $('crumbs').replaceChildren();
    return;
  }
  renderStatus();
  if (state.scan.state === 'scanning') poll(); // it kept running on the server while the other tab was open
  else if (state.scan.root) {
    showResults(state.selected).catch((err) => showStatusError(err.message));
    if (sort !== sortTag()) resort(); // the order was changed on the other tab
  }
  if (state.scan.admin?.state === 'running') pollAdmin(state.scan.id);
  if (state.scan.update?.state === 'running') pollUpdate(state.scan.id);
}

const phoneView = () => (state.mode === 'phone' ? currentView() : views.phone);

function setPhoneView(v) {
  if (state.mode !== 'phone') views.phone = v;
  else {
    closeMenu(); // its items belong to the result that is leaving
    takeView(v);
    renderStart();
  }
}

/** Keeps a phone's view for when it is connected again, in place of an older one of that phone. */
function putAside(v) {
  if (v) otherPhones = [...otherPhones.filter((o) => o.scan.phone !== v.scan.phone), v];
}

/** Takes a phone's kept view, or null. */
function takeAside(d) {
  const found = otherPhones.filter((v) => samePhone(v.scan, d));
  const v = found.sort((a, b) => b.scan.asOf - a.scan.asOf)[0] ?? null;
  otherPhones = otherPhones.filter((o) => o !== v);
  return v;
}

/** The Phone tab shows the connected phone's own result. */
function showPhone(d) {
  const shown = phoneView();
  if (shown && samePhone(shown.scan, d)) {
    shown.scan.serial = d.serial; // it may have moved between USB and Wi-Fi
    return;
  }
  const mine = takeAside(d);
  if (!shown && !mine) return;
  putAside(shown);
  if (mine) mine.scan.serial = d.serial;
  setPhoneView(mine);
}

/** With no phone ready the tab is empty, as Browse is: a result shown then could be taken for what is on a phone now. */
function hidePhone() {
  putAside(phoneView()); // it comes back when that phone does
  setPhoneView(null);
}

/**
 * The last result of each tab, as the app still has it: kept on this PC, so it
 * is there after the app was closed, updated or the page reloaded.
 */
async function restoreScans() {
  try {
    const { scans } = await api('/api/scans');
    for (const scan of scans) {
      if (scan.source === 'phone') putAside(freshView(scan));
      else if (state.mode !== 'local') views.local ??= freshView(scan);
      else if (!state.scan) takeView(freshView(scan)); // not one the user has started meanwhile
    }
    if (chosen?.state === 'device') showPhone(chosen); // a phone's result shows only while it is connected
  } catch { /* nothing kept can be shown: the tabs start empty */ }
  state.restoring = false;
  renderStart();
}

function setMode(mode) {
  const moved = mode !== state.mode;
  if (moved) switchView(state.mode, mode);
  state.mode = mode;
  // The phone may have left while another tab was open: its result comes back once it has been seen.
  if (moved && mode === 'phone') hidePhone();
  store.set(MODE_KEY, mode);
  $('mode-local').setAttribute('aria-selected', String(mode === 'local'));
  $('mode-phone').setAttribute('aria-selected', String(mode === 'phone'));
  $('mode-browse').setAttribute('aria-selected', String(mode === 'browse'));
  $('source-local').hidden = mode !== 'local';
  $('source-phone').hidden = mode === 'local';
  $('phone-form').hidden = mode === 'browse';
  if (mode === 'browse') $('phone-summary').hidden = true;
  $('browse').hidden = mode !== 'browse';
  if (mode !== 'local') loadDevices();
  renderStart();
}

let drivesShown = null; // what the cards say, so an unchanged list isn't redrawn under the pointer
let drives = [];

async function loadDrives() {
  const box = $('drives');
  try {
    ({ drives } = await api('/api/drives'));
    const says = drives.map((d) => `${d.path} ${formatBytes(d.free)} ${formatBytes(d.total)}`).join('|');
    if (says === drivesShown) return;
    drivesShown = says;
    box.replaceChildren(...drives.map((d) => {
      const used = d.total != null ? d.total - d.free : null;
      return h('button', { type: 'button', class: 'drive', title: `Scan ${d.path}`, onclick: () => { $('local-path').value = d.path; scanLocal(); } },
        h('strong', {}, d.path.replace(/\\$/, '')),
        meter(used ?? 0, d.total ?? 0, d.total && used / d.total > 0.9),
        h('small', {}, d.total != null ? `${formatBytes(d.free)} free of ${formatBytes(d.total)}` : 'Not ready'));
    }));
    renderStart();
  } catch (err) {
    drivesShown = null;
    box.replaceChildren(h('span', { class: 'muted' }, `Drives: ${err.message}`));
  }
}

function phoneHelp(kind, extra = '') {
  const help = $('phone-help');
  help.hidden = !kind;
  if (!kind) return;
  const steps = {
    'no-adb': ['adb (Android platform-tools) was not found.', [
      'Install it: ', h('code', {}, 'winget install Google.PlatformTools'), ', or set the ', h('code', {}, 'ADB'), ' environment variable to adb.exe.',
    ], ['It is picked up by itself.']],
    none: ['No phone found.', [
      'On the phone: Settings → About phone → tap ', h('b', {}, 'Build number'), ' 7 times.',
    ], ['Settings → System → Developer options → turn on ', h('b', {}, 'USB debugging'), '.'],
    ['Connect the USB cable and choose "File transfer" if asked. The phone shows here by itself.']],
    unauthorized: ['The phone has not allowed this PC yet.', ['Unlock the phone and tap ', h('b', {}, 'Allow'), ' on "Allow USB debugging?" (tick "Always allow from this computer").']],
    offline: ['The phone is offline to adb.', ['Unplug and reconnect the cable, or turn USB debugging off and on again.']],
  }[kind] ?? [extra];
  const [title, ...items] = steps;
  help.replaceChildren(...[h('b', {}, title), extra && kind !== 'other' ? h('div', {}, extra) : null, items.length ? h('ol', {}, items.map((i) => h('li', {}, i))) : null].filter(Boolean));
}

let deviceTurn = 0; // the newest look for phones; older answers are dropped
let deviceLooking = false;
let devicesSaid = null; // what the list says now
let chosen = null; // the phone shown
let devicesRead = false; // whether the phone list has been answered since it was asked for

/** Reads the phone list. `quiet` is the look made by itself: it changes nothing unless the phones did. */
async function loadDevices({ quiet = false } = {}) {
  const sel = $('device');
  const turn = ++deviceTurn;
  deviceLooking = true;
  if (!quiet) {
    sel.replaceChildren(h('option', { value: '' }, 'Looking for phones…'));
    devicesRead = false;
  }
  try {
    const found = await api('/api/devices');
    if (turn !== deviceTurn || (quiet && found.error)) return;
    const says = devicesSignature(found);
    if (quiet && says === devicesSaid) return;
    devicesSaid = says;
    showDevices(found, quiet);
  } catch (err) {
    if (turn !== deviceTurn || quiet) return;
    devicesSaid = null;
    sel.replaceChildren(h('option', { value: '' }, 'Error'));
    hidePhone();
    phoneHelp('other', err.message);
    devicesRead = true;
    renderStart();
  } finally {
    if (turn === deviceTurn) deviceLooking = false;
  }
}

function showDevices({ adb, devices, error }, quiet) {
  const sel = $('device');
  devicesRead = true;
  const before = chosen;
  state.devices = devices;
  chosen = pickDevice(devices, before);
  if (quiet && phoneChanged(before, chosen)) closeMenu(); // its items may be gone
  if ($('wifi-dialog').open) renderWifiConnected();
  if (!adb || !devices.length) {
    hidePhone();
    sel.replaceChildren(h('option', { value: '' }, adb ? 'No phone connected' : 'adb not found'));
    phoneHelp(adb ? 'none' : 'no-adb', error);
    $('phone-summary').hidden = true;
    if (state.mode === 'browse') browse.setDevice(null);
    renderStart();
    return;
  }
  sel.replaceChildren(...devices.map((d) => h('option', { value: d.serial }, deviceLabel(d))));
  sel.value = chosen.serial;
  renderStart();
  if (!quiet || phoneChanged(before, chosen)) onDeviceChange();
}

/** A phone plugged in, unplugged or allowed shows by itself while a phone tab is in view. */
function watchDevices() {
  if (state.mode !== 'local' && !document.hidden && !deviceLooking) loadDevices({ quiet: true });
}

function currentDevice() {
  return state.devices.find((d) => d.serial === $('device').value) ?? null;
}

async function onDeviceChange() {
  const d = currentDevice();
  renderStart();
  if (!d) return;
  chosen = d;
  if (d.state === 'device') showPhone(d);
  else hidePhone();
  if (state.storageSerial !== d.serial) state.storage = null; // another phone's sizes don't stand for this one's
  if (d.state !== 'device') {
    phoneHelp(d.state === 'unauthorized' ? 'unauthorized' : 'offline');
    $('phone-summary').hidden = true;
    if (state.mode === 'browse') browse.setDevice(null);
    return;
  }
  phoneHelp(null);
  if (state.mode === 'browse') {
    browse.setDevice(d);
    return;
  }
  const box = $('phone-summary');
  box.hidden = false;
  box.replaceChildren(h('span', { class: 'muted' }, 'Reading the phone’s storage…'));
  try {
    const s = await api(`/api/devices/${encodeURIComponent(d.serial)}/storage`);
    state.storage = s;
    state.storageSerial = d.serial;
    renderPhoneSummary(s);
    if (state.scan?.source === 'phone' && samePhone(state.scan, d)) {
      renderApps();
      if (state.scan.state !== 'scanning') renderStatus();
    }
  } catch (err) {
    box.replaceChildren(h('span', { class: 'muted' }, `Could not read storage: ${err.message}`));
  }
}

const CAT_STYLE = {
  apps: ['Apps', '--k-app'], appData: ['App data', '--k-data'], photos: ['Photos', '--k-image'], videos: ['Videos', '--k-video'],
  audio: ['Audio', '--k-audio'], downloads: ['Downloads', '--k-archive'], system: ['System', '--k-other'], other: ['Other files', '--k-document'],
};

function renderPhoneSummary(s) {
  const box = $('phone-summary');
  const data = s.df.find((f) => f.mount === '/data') ?? s.df[0];
  const total = data?.total ?? s.total;
  const free = data?.free ?? s.free;
  const used = phoneUsed(s);
  const cats = s.categories.filter((c) => c.key in CAT_STYLE && c.size > 0);
  const cache = s.categories.find((c) => c.key === 'appCache');
  box.replaceChildren(
    h('div', { class: 'total' },
      h('div', {}, h('b', {}, s.name), s.android ? h('span', { class: 'muted' }, ` · Android ${s.android}`) : null),
      h('div', { class: 'stack', title: 'Space by kind, from Android’s own daily count' },
        cats.map((c) => h('i', { style: `width:${((c.size / total) * 100).toFixed(2)}%;background:var(${CAT_STYLE[c.key][1]})`, title: `${CAT_STYLE[c.key][0]}: ${formatBytes(c.size)}` }))),
      h('div', { class: 'muted' }, used != null ? `${formatBytes(used)} used of ${formatBytes(total)} · ${formatBytes(free)} free` : '')),
    h('div', { class: 'cats' },
      cats.map((c) => h('span', {}, h('i', { class: 'dot', style: `background:var(${CAT_STYLE[c.key][1]})` }), CAT_STYLE[c.key][0], h('b', {}, formatBytes(c.size)))),
      cache?.size ? h('span', {}, 'of which app cache', h('b', {}, formatBytes(cache.size))) : null,
      s.apps.length ? h('button', { type: 'button', class: 'link', onclick: showAppsNow }, `${s.apps.length} apps →`) : null),
  );
}

function showAppsNow() {
  $('results').hidden = false;
  $('tab-apps').hidden = false;
  if (!state.scan) $('crumbs').replaceChildren();
  setTab('apps');
  renderStart();
}

/* ---------- scanning ---------- */

async function startScan(body) {
  clearTimeout(state.pollTimer);
  if (state.scan && state.scan.state === 'scanning') api(`/api/scans/${state.scan.id}/cancel`, { method: 'POST' }).catch(() => {});
  try {
    const scan = await api('/api/scans', { method: 'POST', body: JSON.stringify(body) });
    state.scan = scan;
    state.nodes.clear();
    state.expanded = new Set([0]);
    state.selected = 0;
    state.back = [];
    renderBack();
    $('results').hidden = true;
    renderStart();
    renderStatus();
    poll();
  } catch (err) {
    showStatusError(err.message);
  }
}

function scanLocal() {
  const path = $('local-path').value.trim();
  if (!path) return $('local-path').focus();
  store.set(LOCAL_PATH_KEY, path);
  startScan({ source: 'local', path });
}

function scanPhone() {
  const d = currentDevice();
  if (!d || d.state !== 'device') {
    loadDevices();
    return;
  }
  const path = $('phone-path').value.trim() || '/storage/emulated/0';
  store.set(PHONE_PATH_KEY, path);
  startScan({ source: 'phone', serial: d.serial, path, label: d.model || d.serial });
}

async function poll() {
  const id = state.scan?.id;
  if (!id) return;
  try {
    const s = await api(`/api/scans/${id}`);
    if (state.scan?.id !== id) return;
    state.scan = s;
    if (s.state === 'done') store.set(SCAN_SIZES_KEY, JSON.stringify(remember(scanSizes(), s)));
    renderStatus();
    if (s.state === 'scanning') {
      state.pollTimer = setTimeout(poll, 400);
      if (s.entries) liveRefresh(id);
    } else if (s.root) {
      // Load the open folders again with their final totals, so they stay open.
      state.nodes = (await freshNodes(id)) ?? new Map();
      if (state.scan?.id !== id) return;
      await showResults(state.nodes.has(state.selected) ? state.selected : 0);
      // "Include protected folders": read them as administrator straight away.
      if (s.source === 'local' && s.state === 'done' && s.protectedCount && !s.admin && $('auto-admin').checked && state.scan?.id === id) readProtected(id);
    }
  } catch (err) {
    showStatusError(err.message);
  }
}

// While a scan runs the results are drawn from what has been found so far,
// and drawn again about once a second (folders kept open, nothing scrolled).
let liveBusy = false;
let liveAt = 0;

/** The root, the open folder and every expanded folder, loaded again. */
async function freshNodes(id) {
  const ids = [...new Set([0, state.selected, ...state.expanded].filter((n) => n === 0 || n === state.selected || state.nodes.has(n)))];
  const got = await Promise.all(ids.map((n) => api(`/api/scans/${id}/nodes/${n}?${nodeQuery()}`).catch(() => null)));
  const nodes = new Map();
  ids.forEach((n, i) => { if (got[i]) nodes.set(n, got[i]); });
  return nodes.has(0) ? nodes : null;
}

async function liveRefresh(id) {
  if (liveBusy || Date.now() - liveAt < 1000) return;
  liveBusy = true;
  liveAt = Date.now();
  try {
    const nodes = await freshNodes(id);
    if (!nodes || state.scan?.id !== id || state.scan.state !== 'scanning') return; // finished meanwhile: the final load draws it
    if (!nodes.has(state.selected)) state.selected = 0;
    const n = nodes.get(state.selected);
    if (!n) return;
    state.nodes = nodes;
    $('results').hidden = false;
    $('tab-apps').hidden = state.scan.source !== 'phone';
    renderCrumbs(n);
    renderAbout(n);
    renderTree();
    drawMap();
    if (state.tab === 'largest') renderLargest(true);
    if (state.tab === 'types') renderTypes();
  } finally {
    liveBusy = false;
  }
}

function showStatusError(message) {
  const box = $('status');
  box.hidden = false;
  box.className = 'status failed';
  box.replaceChildren(h('span', {}, message));
  $('scan-progress').hidden = true;
}

/* ---------- the progress bar ---------- */

function scanSizes() {
  try {
    return JSON.parse(store.get(SCAN_SIZES_KEY)) ?? {};
  } catch {
    return {}; // damaged: no estimates until the next scan
  }
}

// The bar is not part of the status box, which is rebuilt on every poll: its movement would start again each time.
function renderProgress() {
  const s = state.scan;
  const p = s && scanProgress(s, { sizes: scanSizes(), drives, storage: state.storageSerial === s.serial ? state.storage : null });
  const box = $('scan-progress');
  const track = $('scan-track');
  const fill = $('scan-fill');
  box.hidden = !p;
  if (!p) {
    fill.style.width = '';
    return;
  }
  const known = p.fraction != null;
  const percent = known ? Math.floor(p.fraction * 100) : null;
  track.classList.toggle('unknown', !known);
  fill.style.width = known ? `${percent}%` : '';
  if (known) track.setAttribute('aria-valuenow', String(percent));
  else track.removeAttribute('aria-valuenow');
  $('scan-percent').textContent = known ? `${p.by === 'folders' ? '' : 'about '}${percent}%` : s.state === 'scanning' ? 'First scan here: no estimate' : '';
  box.title = known ? BASIS[p.by] : '';
}

function renderStatus() {
  const s = state.scan;
  const box = $('status');
  box.hidden = false;
  box.className = `status${s.state === 'failed' || s.state === 'incomplete' ? ' failed' : ''}`;
  const where = s.source === 'phone' ? `${s.label}: ${s.path}` : s.path;
  const parts = [];
  if (s.state === 'scanning') {
    parts.push(h('i', { class: 'spin', 'aria-hidden': 'true' }), h('span', {}, `Scanning ${where} — `, h('b', {}, formatBytes(s.root?.size ?? 0)), ` so far in ${formatCount(s.entries)} items, ${formatSeconds(s.seconds)}`),
      h('button', { type: 'button', class: 'ghost', onclick: () => api(`/api/scans/${s.id}/cancel`, { method: 'POST' }) }, 'Stop'));
  } else if (s.state === 'failed') {
    parts.push(h('span', {}, `Scan of ${where} failed: ${s.error}`));
  } else {
    if (s.state === 'incomplete') parts.push(h('div', { class: 'incomplete' }, h('b', {}, 'Incomplete: '), s.error));
    parts.push(h('span', {}, `${s.state === 'cancelled' ? 'Stopped' : s.state === 'incomplete' ? 'Partly scanned' : 'Scanned'} ${where}: `, h('b', {}, formatBytes(s.root?.size)),
      ` in ${formatCount(s.root?.count)} files and ${formatCount(s.root?.dirCount)} folders, ${formatSeconds(s.seconds)}`,
      s.method === 'du' ? ' (sizes from du, rounded to whole KB)' : ''));
    if (s.update?.state === 'running') {
      parts.push(h('i', { class: 'spin', 'aria-hidden': 'true' }), h('span', {}, 'Checking for changes…'));
    } else {
      if (s.canUpdate && !isOld(s)) parts.push(h('button', { type: 'button', class: 'ghost', onclick: () => quickUpdate(s.id), title: QUICK_ABOUT }, 'Quick scan'));
      parts.push(h('button', { type: 'button', class: 'ghost', onclick: scanAgain }, 'Scan again'));
    }
    // An old result warns at the very top; a newer one just says when it was read.
    if (isOld(s)) {
      parts.unshift(h('div', { class: 'stale-bar', id: 'age', role: 'status' },
        h('span', { id: 'age-text' }, ageParts(s)),
        s.canUpdate ? h('button', { type: 'button', class: 'primary', onclick: () => quickUpdate(s.id), title: QUICK_ABOUT }, 'Quick scan') : null));
    } else parts.push(h('div', { class: 'asof', id: 'age' }, h('span', { id: 'age-text' }, ageParts(s))));
    const gap = phoneGapLine(s);
    if (gap) parts.push(gap);
    const admin = adminLine(s);
    if (admin) parts.push(admin);
  }
  // The box is rebuilt on every poll, so the list's open state and scroll position are carried over.
  const oldList = box.querySelector('details.errors ul');
  const scrollTop = oldList ? oldList.scrollTop : 0;
  if (s.errorCount) {
    parts.push(h('details', {
      class: 'errors',
      open: state.errorsOpenFor === s.id,
      ontoggle: (e) => { state.errorsOpenFor = e.currentTarget.open ? s.id : null; },
    }, h('summary', {}, `${formatCount(s.errorCount)} ${s.errorCount === 1 ? 'place' : 'places'} could not be read${s.source === 'phone' ? ' (Android keeps some folders private to their apps)' : ''}`),
      h('ul', {}, s.errors.map((e) => h('li', { title: e.code }, `${e.path} — ${errorReason(e.code)}`)))));
  }
  box.replaceChildren(...parts);
  renderProgress();
  const newList = box.querySelector('details.errors ul');
  if (newList && scrollTop) newList.scrollTop = scrollTop;
}

/* ---------- how old the result is ---------- */

const QUICK_ABOUT = 'Looks only for what changed: files added, removed or renamed, and changes to files over 50 MB. A smaller file changed in place needs a full scan.';

function scanAgain() {
  const s = state.scan;
  if (s.source !== 'phone') return startScan({ source: 'local', path: s.path });
  const d = state.devices.find((x) => x.state === 'device' && samePhone(s, x));
  if (!d) return toast(`Connect ${s.label} to scan it again.`, true); // and the result stays
  return startScan({ source: 'phone', serial: d.serial, path: s.path, label: s.label });
}

/** A finished result that can be called old or brought up to date. */
const settled = (s) => Boolean(s?.root && s.asOf && s.state !== 'scanning' && s.state !== 'failed' && s.update?.state !== 'running' && s.admin?.state !== 'running');
const isOld = (s) => settled(s) && isStale(s.asOf, Date.now());

/** "Scanned at 14:32, 25 minutes ago.", with what the last quick scan found, or a warning when it is old. */
function ageParts(s) {
  if (!s.asOf) return [];
  const now = Date.now();
  const u = s.update;
  const updated = u?.state === 'done';
  const found = !updated ? '' : !u.folders ? ' Nothing had changed.'
    : ` ${formatCount(u.folders)} ${u.folders === 1 ? 'folder had' : 'folders had'} changed (${u.bytes < 0 ? '−' : '+'}${formatBytes(Math.abs(u.bytes))}).`;
  const when = `${updated ? 'Updated' : 'Scanned'} at ${clockText(s.asOf, now)}, ${ageText(now - s.asOf)}.${found}`;
  return [
    isOld(s) ? h('b', {}, 'This result may be outdated. ') : null,
    when,
    isOld(s) && s.canUpdate ? ' A quick scan checks for changes in a few seconds.' : null,
    u?.state === 'failed' ? h('b', {}, ` Quick scan failed: ${u.message}`) : null,
  ].filter(Boolean);
}

/** Keeps "25 minutes ago" true while the result stays on screen, and brings in the warning when its time comes. */
function tickAge() {
  const s = state.scan;
  const line = $('age');
  if (!s || !line || $('status').hidden) return;
  if (line.classList.contains('stale-bar') !== isOld(s)) renderStatus();
  else $('age-text').replaceChildren(...ageParts(s)); // the button stays, so it doesn't lose the focus
}

/* ---------- before the first scan ---------- */

/** What the middle of the page offers while this tab has no result yet. */
function renderStart() {
  const show = state.mode !== 'browse' && !state.scan && $('results').hidden;
  $('start').hidden = !show;
  if (!show) return;
  const button = (label, primary, run) => h('button', { type: 'button', class: primary ? 'primary' : 'ghost', title: label, onclick: run }, label);
  let title;
  let text;
  let buttons = [];
  if (state.restoring) {
    title = 'Opening your last result…';
    text = '';
  } else if (state.mode === 'local') {
    // The folder scanned last comes first, then the drives.
    const same = (p) => p.replace(/\\+$/, '').toLowerCase();
    const last = store.get(LOCAL_PATH_KEY);
    const paths = [last, ...drives.map((d) => d.path)].filter(Boolean)
      .filter((p, i, all) => all.findIndex((q) => same(q) === same(p)) === i);
    title = 'Start your first scan';
    text = 'See which folders and files take up the space on this PC. Pick one here, or type a folder above. A scan changes nothing.';
    buttons = paths.map((p, i) => button(`Scan ${p.replace(/\\$/, '')}`, i === 0, () => { $('local-path').value = p; scanLocal(); }));
  } else {
    const d = currentDevice();
    if (d?.state === 'device') {
      title = 'Scan your phone';
      text = `See what takes up the space on ${d.model || 'the phone'}. A scan changes nothing.`;
      buttons = [button('Scan phone', true, scanPhone)];
    } else {
      title = devicesRead ? 'Connect your phone to scan it' : 'Looking for your phone…';
      const kept = otherPhones.length ? ' A scan made earlier comes back when its phone is connected.' : '';
      text = devicesRead ? `It shows here by itself once it is connected and allowed. The steps are above.${kept}` : '';
    }
  }
  $('start-title').textContent = title;
  $('start-text').textContent = text;
  $('start-buttons').replaceChildren(...buttons);
}

async function quickUpdate(id) {
  try {
    const s = await api(`/api/scans/${id}/update`, { method: 'POST' });
    if (state.scan?.id !== id) return;
    state.scan = s;
    closeMenu();
    renderStatus();
    pollUpdate(id);
  } catch (err) {
    showStatusError(err.message);
  }
}

async function pollUpdate(id) {
  if (state.scan?.id !== id) return;
  try {
    const s = await api(`/api/scans/${id}`);
    if (state.scan?.id !== id) return;
    state.scan = s;
    if (s.update?.state === 'running') {
      renderStatus();
      state.pollTimer = setTimeout(() => pollUpdate(id), 500);
      return;
    }
    state.nodes = (await freshNodes(id)) ?? new Map(); // open folders that are still there stay open
    if (state.scan?.id !== id) return;
    await showResults(state.nodes.has(state.selected) ? state.selected : 0);
    renderStatus();
    if (s.source === 'phone' && state.mode === 'phone') onDeviceChange(); // the space used has changed too
  } catch (err) {
    showStatusError(err.message);
  }
}

/** The protected-folders line of a PC scan: a button to read them as administrator, progress, or the outcome. */
function adminLine(s) {
  if (s.source !== 'local') return null;
  const a = s.admin;
  const n = (k) => `${formatCount(k)} protected ${k === 1 ? 'folder' : 'folders'}`;
  if (a?.state === 'running') {
    return h('div', { class: 'admin' }, h('i', { class: 'spin', 'aria-hidden': 'true' }),
      h('span', {}, `Reading ${n(a.folders)} as administrator… Windows asks first: if no prompt shows, look for a flashing shield on the taskbar.`));
  }
  const ask = s.protectedCount
    ? h('button', { type: 'button', class: 'ghost', onclick: () => readProtected(s.id), title: 'Windows asks for administrator permission, then the folders are listed with robocopy in backup mode. Nothing is changed.' }, 'Read them as administrator…')
    : null;
  // One span per sentence: the line is a flex row, and loose text nodes would each become a separate item.
  if (a?.state === 'failed') return h('div', { class: 'admin failed' }, h('span', {}, a.message), ask);
  if (a?.state === 'done') {
    const left = s.protectedCount ? `; ${n(s.protectedCount)} still could not be read` : '';
    return h('div', { class: 'admin' }, h('span', {}, `Read ${n(a.read)} as administrator: `, h('b', {}, `+${formatBytes(a.bytes)}`), `${left}. They are tagged “protected”: you can look inside, but Windows won’t let this app delete there.`));
  }
  if (!s.protectedCount) return null;
  return h('div', { class: 'admin' }, h('span', {}, `${n(s.protectedCount)}${s.protectedSample?.length ? ` (such as ${s.protectedSample.join(' and ')})` : ''} can only be opened by an administrator, so their size isn’t counted.`), ask);
}

async function readProtected(id) {
  try {
    state.scan = await api(`/api/scans/${id}/protected`, { method: 'POST' });
    renderStatus();
    pollAdmin(id);
  } catch (err) {
    showStatusError(err.message);
  }
}

async function pollAdmin(id) {
  if (state.scan?.id !== id) return;
  try {
    const s = await api(`/api/scans/${id}`);
    if (state.scan?.id !== id) return;
    state.scan = s;
    if (s.admin?.state === 'running') {
      renderStatus();
      state.pollTimer = setTimeout(() => pollAdmin(id), 800);
      return;
    }
    state.nodes = (await freshNodes(id)) ?? new Map(); // the tree changed: load the open folders again
    if (state.scan?.id !== id) return;
    await showResults(state.nodes.has(state.selected) ? state.selected : 0);
    renderStatus();
  } catch (err) {
    showStatusError(err.message);
  }
}

/** "Not in this scan: …" under a finished scan of a phone's whole shared storage, or null. */
function phoneGapLine(s) {
  const root = state.nodes.get(0);
  if (s.source !== 'phone' || s.state !== 'done' || !isWholeShared(s.path) || !root) return null;
  if (Date.now() - s.asOf > DAY_MS) return null; // today's used space against an old scan would mislead
  if (!state.storage || state.storageSerial !== s.serial) return null;
  const used = phoneUsed(state.storage);
  const g = notScanned({ used, scanned: s.root?.size, categories: state.storage.categories, appDirs: appDirsSize(root) });
  if (!g) return null;
  const parts = [
    ['installed apps', g.apps, ''],
    ['apps’ private data', g.privateData, 'about '],
    ['Android’s own files', g.android, 'about '],
  ].filter(([, n]) => n > 0).map(([what, n, about]) => `${what} ${about}${formatBytes(n)}`);
  return h('div', { class: 'gap', title: 'Phone’s used space minus this scan, split by Android’s own daily count. Android keeps these out of reach without root.' },
    'Not in this scan: ', h('b', {}, formatBytes(g.gap)), ` of the ${formatBytes(used)} used`,
    parts.length ? ` (${parts.join(', ')}), which can’t be read without root.` : ', which can’t be read without root.');
}

/* ---------- results ---------- */

async function fetchNode(nid) {
  const nodes = state.nodes; // the tab's own cache, even if the tab changes while this loads
  if (nodes.has(nid)) return nodes.get(nid);
  const n = await api(`/api/scans/${state.scan.id}/nodes/${nid}?${nodeQuery()}`);
  nodes.set(nid, n);
  return n;
}

async function showResults(nid = 0) {
  $('results').hidden = false;
  $('tab-apps').hidden = state.scan.source !== 'phone';
  if (state.tab === 'apps' && state.scan.source !== 'phone') setTab('tree');
  await select(nid);
  if (state.scan.source === 'phone') renderStatus(); // the root node is loaded now, for the "Not in this scan" line
}

async function select(nid) {
  state.selected = nid;
  const scanId = state.scan?.id;
  const expanded = state.expanded;
  const n = await fetchNode(nid);
  for (const c of n.crumbs.slice(0, -1)) {
    await fetchNode(c.id);
    expanded.add(c.id);
  }
  if (state.selected !== nid || state.scan?.id !== scanId) return;
  renderCrumbs(n);
  renderAbout(n);
  renderTree();
  $('tree').querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' });
  drawMap();
  if (state.tab === 'largest') renderLargest();
  if (state.tab === 'types') renderTypes();
}

/** Opens a folder the user picked, remembering the one left for Back. */
function go(nid) {
  if (nid !== state.selected) {
    state.back.push(state.selected);
    renderBack();
  }
  return select(nid);
}

/** Returns to the folder open before; folders deleted since are passed over. */
async function goBack() {
  const { back } = state;
  const from = state.selected;
  while (back.length && state.back === back) {
    const nid = back.pop();
    if (nid === from) continue;
    try {
      await select(nid);
      break;
    } catch {
      state.selected = from;
    }
  }
  renderBack();
}

function renderBack() {
  $('map-back').disabled = !state.back.length;
}

function renderCrumbs(n) {
  const nav = $('crumbs');
  nav.replaceChildren(...n.crumbs.flatMap((c, i) => [
    i ? h('span', { class: 'sep', 'aria-hidden': 'true' }, '›') : null,
    h('button', { type: 'button', 'aria-current': i === n.crumbs.length - 1 ? 'page' : null, title: c.name, onclick: () => go(c.id) }, c.name),
  ]).filter(Boolean));
}

/** A phone folder's tag, or null (only on phone scans). */
function folderInfo(path) {
  return state.scan?.source === 'phone' ? describePhoneFolder(path) : null;
}

const tagEl = (info) => h('small', { class: `ftag ${info.kind}`, title: `${info.about}\n\n${KINDS[info.kind]}` }, info.tag);

/** The line under the toolbar: what the open phone folder is for, and the guide. */
function renderAbout(n) {
  const box = $('folder-about');
  if (state.scan?.source !== 'phone') {
    box.hidden = true;
    return;
  }
  const info = describePhoneFolder(n.path);
  const guide = h('button', { type: 'button', class: 'link', onclick: openGuide }, 'Phone folders guide');
  box.replaceChildren(...(info
    ? [tagEl(info), h('span', {}, info.about), h('span', { class: 'hint' }, KINDS[info.kind] + '.'), guide]
    : [h('span', { class: 'hint' }, 'Not one of the usual phone folders. The tags beside folders say what the known ones are for.'), guide]));
  box.hidden = false;
}

/** The guide: the usual layout with this phone's sizes, and what lives outside shared storage. */
function openGuide() {
  const root = state.nodes.get(0);
  const whole = root && isWholeShared(state.scan?.path);
  const sizeOf = (rel) => {
    if (!whole) return '';
    const d = findIn(root, rel);
    return d ? formatBytes(d.size) : 'not on this phone';
  };
  const rows = [
    guideRow('/storage/emulated/0', null, '', root && whole ? formatBytes(root.size) : '', 0),
    ...GUIDE.map(([rel, depth]) => guideRow(rel, rel, `/storage/emulated/0/${rel}`, sizeOf(rel), depth)),
  ];
  const gap = whole && state.storage && state.storageSerial === state.scan.serial
    ? notScanned({ used: phoneUsed(state.storage), scanned: state.scan.root?.size, categories: state.storage.categories, appDirs: appDirsSize(root) })
    : null;
  const system = state.storage?.categories.find((c) => c.key === 'system')?.size;
  const outside = [
    ['/data/app', 'Installed apps', 'The apps themselves (APK files). Remove an app to free this.', gap ? formatBytes(gap.apps) : ''],
    ['/data/data', 'Apps’ private data', 'Each app’s settings, databases and caches, private to the app. Clear it in Settings › Apps › the app › Storage.', gap ? `about ${formatBytes(gap.privateData)}` : ''],
    ['/data (other)', 'Android’s own files', 'Compiled app code, system databases and logs on the data partition.', gap ? `about ${formatBytes(gap.android)}` : ''],
    ['system partitions', 'System', 'Android itself, outside the data partition; not part of “used”. Can’t be changed.', system ? formatBytes(system) : ''],
  ].map(([path, tag, about, size]) => h('div', { class: 'guide-row outside' },
    h('div', { class: 'gname' }, h('code', {}, path), h('small', { class: 'ftag info' }, tag)),
    h('div', { class: 'gsize' }, size), h('div', { class: 'gabout' }, about)));
  $('guide-body').replaceChildren(
    h('p', { class: 'intro' }, 'Everything the app can scan lives in shared storage, /storage/emulated/0 (also called /sdcard or “Internal storage”). These are the folders most phones have and what they hold.'),
    h('div', { class: 'kinds' }, ...Object.entries(KINDS).filter(([k]) => k !== 'info').map(([k, text]) => h('span', {}, h('small', { class: `ftag ${k}` }, { yours: 'Your files', app: 'App files', clear: 'Can clear' }[k]), text))),
    h('div', { class: 'guide-list' }, ...rows),
    h('h3', {}, 'Outside shared storage (needs root, so not scanned)'),
    h('div', { class: 'guide-list' }, ...outside),
  );
  const dlg = $('guide-dialog');
  dlg.showModal();
  dlg.scrollTop = 0; // focusing Close would otherwise start it at the bottom
}

function guideRow(label, rel, path, size, depth) {
  const info = describePhoneFolder(path || label);
  return h('div', { class: `guide-row d${depth}` },
    h('div', { class: 'gname' }, h('code', {}, rel ? rel.split('/').pop() : label), info ? tagEl(info) : null),
    h('div', { class: 'gsize' }, size),
    h('div', { class: 'gabout' }, info?.about ?? ''));
}

async function toggle(nid) {
  if (state.expanded.has(nid)) state.expanded.delete(nid);
  else {
    await fetchNode(nid);
    state.expanded.add(nid);
  }
  renderTree();
}

/** Marks the sorted column in the folder list's header. */
function renderSortHead() {
  for (const b of $('tree-head').querySelectorAll('button[data-sort]')) {
    const on = b.dataset.sort === state.sort.by;
    b.textContent = TREE_SORTS[b.dataset.sort][0] + (on ? (state.sort.desc ? ' ▾' : ' ▴') : '');
    b.setAttribute('aria-sort', on ? (state.sort.desc ? 'descending' : 'ascending') : 'none');
    b.title = `Sort by ${TREE_SORTS[b.dataset.sort][0].toLowerCase()}${on ? ' (click again to reverse)' : ''}`;
  }
}

/** Clicking a column: sort by it, or reverse it when it is already the order. */
function sortTreeBy(by) {
  state.sort = state.sort.by === by ? { by, desc: !state.sort.desc } : { by, desc: TREE_SORTS[by][1] };
  store.set(TREE_SORT_KEY, JSON.stringify(state.sort));
  renderSortHead();
  resort();
}

/** Loads the open folders again in the current order, keeping them open. */
async function resort() {
  const id = state.scan?.id;
  if (id == null || !state.scan.root) return;
  const tag = sortTag();
  const nodes = await freshNodes(id).catch(() => null);
  if (!nodes || state.scan?.id !== id || sortTag() !== tag) return;
  state.nodes = nodes;
  renderTree();
  drawMap();
}

function renderTree() {
  const box = $('tree');
  const rows = [];
  const root = state.nodes.get(0);
  if (!root) return;
  const walk = (n, depth, parentSize) => {
    rows.push(dirRow({ kind: 'dir', id: n.id, name: n.name, size: n.size, count: n.count, mtime: n.mtime, isRoot: !n.id }, depth, parentSize, true, n.path));
    if (!state.expanded.has(n.id)) return;
    for (const c of n.children) {
      if (c.kind === 'dir' && state.expanded.has(c.id) && state.nodes.has(c.id)) walk(state.nodes.get(c.id), depth + 1, n.size);
      else if (c.kind === 'dir') rows.push(dirRow(c, depth + 1, n.size, false, joinPath(n.path, c.name)));
      else if (c.kind === 'file') rows.push(fileRow(c, n, depth + 1));
      else rows.push(h('div', { class: 'row tree-cols more-row' }, h('div', { class: 'name', style: `padding-left:${(depth + 1) * 16 + 24}px` }, c.name), h('div', { class: 'num' }, formatBytes(c.size)), h('div'), h('div', { class: 'files-col' }), h('div', { class: 'hide-narrow' })));
    }
  };
  walk(root, 0, root.size);
  box.replaceChildren(...rows);
}

function dirRow(c, depth, parentSize, loaded, path) {
  const open = state.expanded.has(c.id) && loaded;
  const canOpen = !c.empty;
  const item = dirItem(c, path);
  const info = folderInfo(path);
  return h('div', { class: `row tree-cols dir-row${state.selected === c.id ? ' sel' : ''}`, role: 'treeitem', 'aria-expanded': canOpen ? String(open) : null, onclick: () => go(c.id), ondblclick: () => toggle(c.id), oncontextmenu: (e) => openMenu(e, item) },
    h('div', { class: 'name', style: `padding-left:${depth * 16}px` },
      h('button', { type: 'button', class: `caret${canOpen ? '' : ' blank'}`, 'aria-expanded': String(open), 'aria-label': open ? 'Collapse' : 'Expand', onclick: (e) => { e.stopPropagation(); toggle(c.id); } }, caretSvg()),
      h('i', { class: 'dot', style: 'background:var(--k-dir);outline:1px solid var(--line)' }),
      h('span', { class: 'label', title: c.name }, c.name),
      info ? tagEl(info) : null,
      c.locked ? h('small', { class: 'ftag locked', title: 'Read as administrator: Windows doesn’t let this account change it' }, 'protected') : null,
      moreButton(item)),
    h('div', { class: 'num' }, formatBytes(c.size)),
    h('div', { class: 'share' }, meter(c.size, parentSize), h('span', { class: 'pct' }, formatPercent(c.size, parentSize))),
    h('div', { class: 'num muted files-col' }, formatCount(c.count)),
    h('div', { class: 'num muted hide-narrow' }, formatDate(c.mtime)));
}

function fileRow(c, parent, depth) {
  const item = fileItem(c, parent.id, joinPath(parent.path, c.name));
  return h('div', { class: 'row tree-cols file-row', ...dragAttrs(item), oncontextmenu: (e) => openMenu(e, item) },
    h('div', { class: 'name', style: `padding-left:${depth * 16}px` },
      h('span', { class: 'caret blank' }),
      h('i', { class: 'dot', style: `background:var(--k-${kindOf(c.ext)})` }),
      h('span', { class: 'label', title: c.name }, c.name),
      moreButton(item)),
    h('div', { class: 'num' }, formatBytes(c.size)),
    h('div', { class: 'share' }, meter(c.size, parent.size), h('span', { class: 'pct' }, formatPercent(c.size, parent.size))),
    h('div', { class: 'num muted files-col' }),
    h('div', { class: 'num muted hide-narrow' }, formatDate(c.mtime)));
}

async function reveal(dir, file) {
  try {
    await api(`/api/scans/${state.scan.id}/reveal`, { method: 'POST', body: JSON.stringify({ dir, file }) });
  } catch (err) {
    alert(err.message);
  }
}

async function renderLargest(quiet = false) {
  const box = $('largest');
  const nid = state.selected;
  if (!quiet) box.replaceChildren(h('p', { class: 'note' }, 'Finding the largest files…'));
  const { files } = await api(`/api/scans/${state.scan.id}/largest?under=${nid}&n=300`);
  if (state.selected !== nid) return;
  box.replaceChildren(...(files.length ? files.map((f) => {
    const item = fileItem(f, f.dirId, f.path);
    return h('div', { class: 'row file-cols file-row', ...dragAttrs(item), oncontextmenu: (e) => openMenu(e, item) },
      h('div', { class: 'name' },
        h('i', { class: 'dot', style: `background:var(--k-${kindOf(f.ext)})` }),
        h('span', { class: 'label', title: f.path }, f.name),
        h('small', { title: f.path }, f.path.slice(0, f.path.length - f.name.length)),
        moreButton(item)),
      h('div', { class: 'num' }, formatBytes(f.size)),
      h('div', { class: 'num muted hide-narrow' }, formatDate(f.mtime)));
  }) : [h('p', { class: 'note' }, 'No files here.')]));
}

async function renderTypes() {
  const box = $('types');
  const nid = state.selected;
  const { types, size } = await api(`/api/scans/${state.scan.id}/types?under=${nid}`);
  if (state.selected !== nid) return;
  const byKind = new Map();
  for (const t of types) {
    const k = kindOf(t.ext);
    const g = byKind.get(k) ?? { size: 0, count: 0 };
    g.size += t.size;
    g.count += t.count;
    byKind.set(k, g);
  }
  const kindRows = [...byKind].sort((a, b) => b[1].size - a[1].size).map(([k, g]) => h('div', { class: 'row type-cols' },
    h('div', { class: 'name' }, h('i', { class: 'dot', style: `background:var(--k-${k})` }), h('b', {}, KIND_NAMES[k])),
    h('div', { class: 'num' }, formatBytes(g.size)),
    h('div', { class: 'share' }, meter(g.size, size), h('span', { class: 'pct' }, formatPercent(g.size, size))),
    h('div', { class: 'num muted' }, formatCount(g.count))));
  const extRows = types.slice(0, 300).map((t) => h('div', { class: 'row type-cols' },
    h('div', { class: 'name' }, h('i', { class: 'dot', style: `background:var(--k-${kindOf(t.ext)})` }), h('span', { class: 'label' }, t.ext ? `.${t.ext}` : '(no extension)')),
    h('div', { class: 'num' }, formatBytes(t.size)),
    h('div', { class: 'share' }, meter(t.size, size), h('span', { class: 'pct' }, formatPercent(t.size, size))),
    h('div', { class: 'num muted' }, formatCount(t.count))));
  box.replaceChildren(...kindRows, h('div', { class: 'grid-head type-cols' }, h('span', {}, 'By extension'), h('span'), h('span'), h('span')), ...extRows);
}

function renderApps() {
  const box = $('apps');
  const s = state.storage;
  if (!s || !s.apps.length) {
    $('apps-note').textContent = 'Android has no per-app sizes for this phone yet (they come from a daily job; try again later).';
    box.replaceChildren();
    return;
  }
  $('apps-note').textContent = `Sizes from Android’s own daily count on ${s.name}. App data includes its cache. App files live in /data, which a scan over USB can’t read, so they appear here instead of in Folders.`;
  const max = s.apps[0].total;
  box.replaceChildren(...s.apps.map((a) => h('div', { class: 'row app-cols' },
    h('div', { class: 'name' }, h('i', { class: 'dot', style: 'background:var(--k-app)' }), h('span', { class: 'label', title: a.pkg }, a.pkg), h('span', { style: 'flex:1;min-width:30px;max-width:120px' }, meter(a.total, max))),
    h('div', { class: 'num' }, h('b', {}, formatBytes(a.total))),
    h('div', { class: 'num muted' }, formatBytes(a.app)),
    h('div', { class: 'num muted' }, formatBytes(a.data)),
    h('div', { class: 'num muted hide-narrow' }, formatBytes(a.cache)))));
}

function setTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll('.tabs button[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const t of ['tree', 'largest', 'types', 'apps']) $(`view-${t}`).hidden = t !== tab;
  if (!state.scan?.root && tab !== 'apps') return;
  if (tab === 'largest') renderLargest();
  if (tab === 'types') renderTypes();
  if (tab === 'apps') {
    const d = currentDevice();
    if (!state.storage && d) onDeviceChange().then(renderApps);
    else renderApps();
  }
}

/* ---------- actions: menu, delete, save to PC, drag out ---------- */

/** A path inside a scanned folder: "C:\" + "Users" -> "C:\Users", "/storage/emulated/0" + "DCIM" -> "/storage/emulated/0/DCIM". */
function joinPath(parent, name) {
  const sep = state.scan?.source === 'local' ? '\\' : '/';
  return parent.endsWith(sep) ? parent + name : `${parent}${sep}${name}`;
}

const dirItem = (c, path) => ({ kind: 'dir', dirId: c.id, name: c.name, size: c.size, count: c.count, path, isRoot: c.isRoot || c.id === 0 });
const fileItem = (c, dirId, path) => ({ kind: 'file', dirId, name: c.name, size: c.size, path });

function moreButton(item) {
  return h('span', { class: 'actions' }, h('button', { type: 'button', class: 'more', title: 'More actions', 'aria-label': `Actions for ${item.name}`, 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); openMenu(e, item); } }, '⋯'));
}

/** A name Chrome can use in a DownloadURL drag (no colons) and Windows can save. */
const dragName = (name) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'file';

/** Phone files can be dragged into Explorer or onto the desktop; Chrome fetches them from the phone as they drop. */
function dragAttrs(item) {
  if (state.scan?.source !== 'phone' || state.scan.state === 'scanning' || item.kind !== 'file') return {};
  return {
    draggable: 'true',
    title: 'Drag into Explorer to copy it to this PC',
    ondragstart: (e) => {
      const url = `${location.origin}/api/scans/${state.scan.id}/file?dir=${item.dirId}&name=${encodeURIComponent(item.name)}`;
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('DownloadURL', `application/octet-stream:${dragName(item.name)}:${url}`);
      e.dataTransfer.setData('text/plain', item.path);
    },
  };
}

function actionsFor(item) {
  const local = state.scan.source === 'local';
  const scanning = state.scan.state === 'scanning'; // deleting or copying waits until the scan is finished
  const updating = state.scan.update?.state === 'running';
  const out = [];
  if (item.kind === 'dir') out.push({ label: 'Open here', run: () => go(item.dirId) });
  if (local) out.push({ label: 'Show in Explorer', run: () => (item.kind === 'dir' ? reveal(item.dirId) : reveal(item.dirId, item.name)) });
  else if (!scanning) out.push({ label: 'Save to PC…', run: () => openSave(item) });
  if (scanning) out.push({ label: local ? 'Delete: after the scan' : 'Save and delete: after the scan', disabled: true, run: () => {} });
  else if (updating) out.push({ label: 'Delete: after the update', disabled: true, run: () => {} });
  else if (!item.isRoot) out.push({ label: local ? 'Move to Recycle Bin…' : 'Delete from phone…', danger: true, run: () => confirmDelete(item) });
  return out;
}

let menuFor = null;

function openMenu(ev, item) {
  ev.preventDefault();
  ev.stopPropagation();
  if (state.scan?.root) showMenu(ev, item.name, item.path, actionsFor(item));
}

/** A menu at the pointer (or under the pressed button): [{ label, run, danger?, disabled? }]. */
function showMenu(ev, name, path, actions) {
  ev.preventDefault();
  ev.stopPropagation();
  const menu = $('menu');
  menuFor = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
  menu.replaceChildren(
    h('div', { class: 'menu-title', title: path }, name),
    ...actions.map((a) => h('button', { type: 'button', role: 'menuitem', class: a.danger ? 'danger-item' : null, disabled: a.disabled ?? false, onclick: () => { closeMenu(); a.run(); } }, a.label)));
  menu.hidden = false;
  const x = ev.clientX || ev.currentTarget?.getBoundingClientRect?.().left || 0;
  const y = ev.clientY || ev.currentTarget?.getBoundingClientRect?.().bottom || 0;
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, y + menu.offsetHeight > innerHeight ? y - menu.offsetHeight : y)}px`;
  menu.querySelector('button')?.focus();
}

function closeMenu() {
  if ($('menu').hidden) return;
  $('menu').hidden = true;
  menuFor?.focus?.();
  menuFor = null;
}

function onMenuKey(e) {
  const items = [...$('menu').querySelectorAll('button')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') closeMenu();
  else if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
  else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
  else return;
  e.preventDefault();
}

let toastTimer = null;
function toast(text, failed = false) {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast${failed ? ' failed' : ''}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, failed ? 9000 : 5000);
}

const whatText = (item) => (item.kind === 'dir'
  ? `${formatBytes(item.size)} in ${formatCount(item.count)} ${item.count === 1 ? 'file' : 'files'}`
  : formatBytes(item.size));

/** Asks before deleting; the dialog says whether it can be undone. */
function confirmDelete(item) {
  const local = state.scan.source === 'local';
  const id = state.scan.id; // another phone connecting can change what is shown while the dialog is open
  // An old result doesn't show what has been added to the folder since.
  const since = item.kind === 'dir' && isOld(state.scan) ? ` This result was read ${ageText(Date.now() - state.scan.asOf)}: anything added to the folder since then is deleted too.` : '';
  deleteDialog({
    title: local ? `Move this ${item.kind === 'dir' ? 'folder' : 'file'} to the Recycle Bin?` : `Delete this ${item.kind === 'dir' ? 'folder' : 'file'} from the phone?`,
    path: item.path,
    what: whatText(item),
    warn: (local
      ? 'You can restore it from the Recycle Bin. Windows asks first if it is too big for the bin.'
      : `A phone has no Recycle Bin: this can’t be undone.${item.kind === 'dir' ? ' Everything in the folder is deleted.' : ''}`) + since,
    local,
    async run(close) {
      try {
        const r = await api(`/api/scans/${id}/delete`, { method: 'POST', body: JSON.stringify(item.kind === 'dir' ? { dir: item.dirId } : { dir: item.dirId, file: item.name }) });
        close();
        await afterDelete(id, item, r);
        toast(`${r.recycled ? 'Moved to the Recycle Bin' : 'Deleted'}: ${item.name} (${formatBytes(r.size)} freed${r.recycled ? ' once the bin is emptied' : ''})`);
      } catch (err) {
        if (err.code !== 'gone') throw err;
        close();
        await afterDelete(id, item, null);
        toast(err.message, true);
      }
    },
  });
}

/** The delete question. `run(close)` deletes; what it throws is shown in the dialog. */
function deleteDialog({ title, path, what, warn, local = false, run }) {
  const dlg = $('delete-dialog');
  const okText = local ? 'Move to Recycle Bin' : 'Delete for good';
  $('delete-title').textContent = title;
  $('delete-path').textContent = path;
  $('delete-what').textContent = what;
  $('delete-warn').textContent = warn;
  $('delete-warn').className = local ? 'muted' : 'warn';
  $('delete-ok').textContent = okText;
  $('delete-ok').disabled = false;
  $('delete-error').hidden = true;
  dlg.returnValue = '';
  dlg.onclose = null;
  dlg.querySelector('form').onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    $('delete-ok').disabled = true;
    $('delete-ok').textContent = local ? 'Moving…' : 'Deleting…';
    try {
      await run(() => dlg.close());
    } catch (err) {
      $('delete-error').textContent = err.message;
      $('delete-error').hidden = false;
      $('delete-ok').disabled = false;
      $('delete-ok').textContent = okText;
    }
  };
  dlg.showModal();
}

/** The scan's totals changed: reload what is shown, opening the folder above when the open one was deleted. */
async function afterDelete(id, item, r) {
  if (state.scan?.id !== id) { // that result has left the page: load it afresh when it is back
    otherPhones.find((v) => v.scan.id === id)?.nodes.clear();
    return;
  }
  const scan = r?.scan ?? await api(`/api/scans/${id}`);
  if (state.scan?.id !== id) return;
  state.scan = scan;
  const lost = item.kind === 'dir' ? item.dirId : null;
  const openIds = state.nodes.get(state.selected)?.crumbs.map((c) => c.id) ?? [state.selected];
  state.nodes.clear();
  if (lost != null) state.expanded.delete(lost);
  renderStatus();
  const target = lost != null && openIds.includes(lost) ? (r?.parent ?? 0) : state.selected;
  try {
    await select(target);
  } catch {
    await select(r?.parent ?? 0);
  }
  if (state.storage && state.scan.source === 'phone') onDeviceChange();
}

function openSave(item) {
  const id = state.scan.id;
  saveDialog({
    path: item.path,
    what: whatText(item),
    name: item.kind === 'dir' && item.isRoot ? item.path.split('/').filter(Boolean).pop() ?? 'phone' : item.name,
    isDir: item.kind === 'dir',
    start: (dest) => api(`/api/scans/${id}/pull`, { method: 'POST', body: JSON.stringify({ ...(item.kind === 'dir' ? { dir: item.dirId } : { dir: item.dirId, file: item.name }), dest }) }),
  });
}

/** This PC's drives now ([] when they can't be read). */
const drivesNow = () => api('/api/pc-places').then((r) => r.drives ?? [], () => []);

let saveAsk = 0; // which opening of the Save dialog a folder window belongs to

/** Windows' folder window: what is chosen there goes into the Save dialog, if that is still waiting for it. */
async function chooseDest(note) {
  const ask = saveAsk;
  const waiting = () => ask === saveAsk && $('save-dialog').open && !$('save-ok').disabled;
  const button = $('save-browse');
  button.disabled = true;
  let chosen = null;
  try {
    chosen = (await api('/api/pc-places/pick', { method: 'POST', body: JSON.stringify({ start: $('save-dest').value.trim() }) })).path;
  } catch (err) {
    if (waiting()) {
      $('save-error').textContent = err.message;
      $('save-error').hidden = false;
    }
  }
  if (!waiting()) return;
  button.disabled = false;
  if (chosen) {
    $('save-error').hidden = true;
    $('save-dest').value = chosen;
    note();
  }
  (chosen ? $('save-ok') : button).focus();
}

/** Asks where to save, with Windows' folder window open over it; `start(dest)` starts the copy and gives its task. `name` is null when several items are saved. `move`: the words of a move. */
async function saveDialog({ path, what, name, isDir, start, move = false }) {
  const dlg = $('save-dialog');
  const last = store.get(SAVE_DEST_KEY);
  const was = last ? followDrive(last, store.get(SAVE_VOL_KEY), await drivesNow()) : null;
  $('save-title').textContent = move ? 'Move to this PC' : 'Save to this PC';
  $('save-ok').textContent = move ? 'Move' : 'Save';
  $('save-path').textContent = path;
  $('save-what').textContent = what;
  const dest = $('save-dest');
  dest.value = (was && !was.missing ? was.path : state.info.downloads) || '';
  const note = () => {
    const d = dest.value.trim().replace(/[\\/]+$/, '');
    $('save-note').textContent = d ? `${name == null ? `Saved in ${d}` : `${isDir ? 'Saved as the folder' : 'Saved as'} ${d}\\${dragName(name)}`}. Files already there with the same size are skipped; other files of the same name are kept and the new one saved as “name (2)”.${move ? ' Each file is deleted from the phone once it is saved and its size checked; skipped files stay on the phone.' : ''}` : '';
  };
  dest.oninput = note;
  note();
  $('save-error').textContent = was?.missing ? `The drive with ${was.path} isn’t connected, so another folder is shown.` : '';
  $('save-error').hidden = !was?.missing;
  $('save-ok').disabled = false;
  saveAsk++;
  $('save-browse').disabled = false;
  $('save-browse').onclick = () => chooseDest(note);
  // Enter in the box saves; on its own it would press the form's first button, Cancel.
  dest.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    dlg.querySelector('form').requestSubmit($('save-ok'));
  };
  dlg.querySelector('form').onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    $('save-ok').disabled = true;
    try {
      const into = dest.value.trim();
      const task = await start(into);
      store.set(SAVE_DEST_KEY, into);
      store.set(SAVE_VOL_KEY, (await drivesNow()).find((d) => letterOf(d.path) === letterOf(into))?.serial ?? '');
      document.dispatchEvent(new CustomEvent('storage-tree:save-dest'));
      dlg.close();
      addTask(task);
    } catch (err) {
      $('save-error').textContent = err.message;
      $('save-error').hidden = false;
      $('save-ok').disabled = false;
    }
  };
  dlg.showModal();
  chooseDest(note);
}

/* ---------- copies to this PC ---------- */

/** Shows a task just started and follows it. */
function addTask(task) {
  state.tasks = [task, ...state.tasks.filter((t) => t.id !== task.id)];
  renderTasks();
  pollTasks();
}

async function pollTasks() {
  clearTimeout(state.taskTimer);
  const wasRunning = new Set(state.tasks.filter((t) => t.state === 'running').map((t) => t.id));
  try {
    state.tasks = (await api('/api/tasks')).tasks;
  } catch { /* the server went away; try again */ }
  for (const t of state.tasks) {
    if (wasRunning.has(t.id) && t.state !== 'running') document.dispatchEvent(new CustomEvent('storage-tree:task-end', { detail: t }));
  }
  renderTasks();
  if (state.tasks.some((t) => t.state === 'running')) state.taskTimer = setTimeout(pollTasks, 700);
}

function taskLine(t) {
  const parts = [`${formatBytes(t.bytes)} of ${formatBytes(t.totalBytes)}`];
  if (t.totalFiles > 1) parts.push(`${formatCount(t.files)} of ${formatCount(t.totalFiles)} files`);
  if (t.skipped) parts.push(`${formatCount(t.skipped)} already there${t.kind === 'move' ? ' (kept on the phone)' : ''}`);
  if (t.kind === 'move' && t.deleted) parts.push(`${formatCount(t.deleted)} deleted from the phone`);
  if (t.state === 'running' && t.seconds > 2 && t.bytes > 0) parts.push(`${formatBytes(t.bytes / t.seconds)}/s`);
  if (t.state !== 'running') parts.push(formatSeconds(t.seconds));
  return parts.join(' · ');
}

const TASK_STATE = { running: 'Copying', done: 'Copied', 'done-errors': 'Copied with problems', failed: 'Copy failed', cancelled: 'Cancelled' };
const OPEN_STATE = { running: 'Copying to open', done: 'Opened', 'done-errors': 'Not opened', failed: 'Not opened' };
const MOVE_STATE = { running: 'Moving', done: 'Moved', 'done-errors': 'Moved with problems', failed: 'Move failed', cancelled: 'Cancelled' };
const PUSH_STATE = { running: 'Copying to phone', done: 'Copied to phone', 'done-errors': 'Copied to phone with problems', failed: 'Copy to phone failed' };

function renderTasks() {
  const box = $('tasks');
  box.hidden = !state.tasks.length;
  const finished = state.tasks.filter((t) => t.state !== 'running');
  const clear = finished.length > 1
    ? h('div', { class: 'tasks-head' }, h('button', { type: 'button', class: 'link', onclick: () => Promise.all(finished.map((t) => api(`/api/tasks/${t.id}`, { method: 'DELETE' }).catch(() => {}))).then(pollTasks) }, `Clear ${finished.length} finished`))
    : null;
  box.replaceChildren(...(clear ? [clear] : []), ...state.tasks.map((t) => h('div', { class: `task ${t.state}` },
    h('div', { class: 'task-head' },
      h('b', {}, (t.kind === 'open' ? OPEN_STATE[t.state] : t.kind === 'push' ? PUSH_STATE[t.state] : t.kind === 'move' ? MOVE_STATE[t.state] : null) ?? TASK_STATE[t.state] ?? t.state), h('span', { class: 'task-label', title: t.dest ?? '' }, t.label),
      h('span', { class: 'task-buttons' },
        t.state === 'running' ? h('button', { type: 'button', class: 'ghost', onclick: () => api(`/api/tasks/${t.id}/cancel`, { method: 'POST' }).then(pollTasks) }, 'Cancel') : null,
        (t.state === 'done' || t.state === 'done-errors') && t.dest ? h('button', { type: 'button', class: 'ghost', onclick: () => api(`/api/tasks/${t.id}/reveal`, { method: 'POST' }).catch((err) => toast(err.message, true)) }, 'Show in Explorer') : null,
        t.state !== 'running' ? h('button', { type: 'button', class: 'ghost', 'aria-label': 'Remove from the list', title: 'Remove from the list', onclick: () => api(`/api/tasks/${t.id}`, { method: 'DELETE' }).then(pollTasks) }, '✕') : null)),
    meter(t.bytes, t.totalBytes || 1, t.state === 'failed'),
    h('div', { class: 'task-line muted' }, taskLine(t), t.state === 'running' && t.current ? h('span', { class: 'task-current', title: t.current }, ` · ${t.current.split('/').pop()}`) : null),
    t.error ? h('div', { class: 'task-error' }, t.error) : null,
    t.errorCount ? h('details', {}, h('summary', {}, t.kind === 'move' ? `${formatCount(t.errorCount)} ${t.errorCount === 1 ? 'problem' : 'problems'}` : `${formatCount(t.errorCount)} ${t.errorCount === 1 ? 'file' : 'files'} not copied`),
      h('ul', {}, t.errors.map((e) => h('li', {}, `${e.path} — ${e.message}`)))) : null)));
}

/* ---------- phones over Wi-Fi ---------- */

function openWifi() {
  const saved = store.get(WIFI_ADDRESS_KEY) ?? '';
  if (saved && !$('connect-address').value) $('connect-address').value = saved;
  $('wifi-result').hidden = true;
  renderWifiConnected();
  $('wifi-dialog').showModal();
}

function wifiResult(text, failed) {
  const p = $('wifi-result');
  p.textContent = text;
  p.className = `wifi-result${failed ? ' failed' : ''}`;
  p.hidden = false;
}

async function wifiCall(btn, path, body, busy) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = busy;
  try {
    const r = await api(path, { method: 'POST', body: JSON.stringify(body) });
    wifiResult(r.message ?? 'Done.', false);
    await loadDevices();
    renderWifiConnected();
    return r;
  } catch (err) {
    wifiResult(err.message, true);
    return null;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

function renderWifiConnected() {
  const wifi = state.devices.flatMap((d) => d.wifiSerials.map((s) => ({ serial: s, name: d.model || d.serial })));
  $('wifi-connected').replaceChildren(...(wifi.length ? [h('p', { class: 'muted' }, 'Connected over Wi-Fi:'), ...wifi.map((w) => h('div', { class: 'wifi-row' },
    h('span', {}, h('b', {}, w.name), ` ${w.serial}`),
    h('button', { type: 'button', class: 'ghost', onclick: (e) => wifiCall(e.currentTarget, '/api/wireless/disconnect', { serial: w.serial }, 'Disconnecting…') }, 'Disconnect')))] : []));
}

function deviceLabel(d) {
  const how = d.transports?.length > 1 ? 'USB + Wi-Fi' : d.transport === 'wifi' ? 'Wi-Fi' : 'USB';
  return `${d.model || d.serial} · ${how}${d.state === 'device' ? '' : ` (${d.state})`}`;
}

/* ---------- treemap ---------- */

let mapBoxes = [];

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawMap() {
  const n = state.nodes.get(state.selected);
  const canvas = $('map');
  const wrap = $('map-wrap');
  const w = wrap.clientWidth;
  const hgt = wrap.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, hgt);
  mapBoxes = [];
  if (!n) return;
  $('map-title').textContent = n.path;
  $('map-size').textContent = `${formatBytes(n.size)} · ${formatCount(n.count)} files`;
  const colors = Object.fromEntries(['image', 'video', 'audio', 'document', 'archive', 'app', 'data', 'other', 'dir'].map((k) => [k, cssVar(`--k-${k}`)]));
  const lineColor = cssVar('--map-line');
  const textColor = cssVar('--map-text');
  const dirText = cssVar('--text');
  ctx.font = '12px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'top';

  const label = (text, x, y, maxW, color) => {
    if (maxW < 24) return;
    ctx.fillStyle = color;
    let t = text;
    if (ctx.measureText(t).width > maxW) {
      while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
      t += '…';
    }
    ctx.fillText(t, x, y);
  };

  const leaf = (c, r, depth, parentId) => {
    const more = c.kind === 'more';
    const color = c.kind === 'file' || (more && c.ext) ? colors[kindOf(c.ext)] : c.kind === 'dir' || more ? colors.dir : colors.other;
    ctx.fillStyle = color;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    if (more) moreTexture(ctx, r);
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(0, r.w - 1), Math.max(0, r.h - 1));
    const ink = c.kind === 'dir' || (more && !c.ext) ? dirText : textColor;
    if (r.w > 40 && r.h > 18) label(c.name, r.x + 4, r.y + 3, r.w - 8, ink);
    if (r.w > 50 && r.h > 34) label(formatBytes(c.size), r.x + 4, r.y + 17, r.w - 8, ink);
    mapBoxes.push({ c, r, depth, parentId });
  };

  const layout = (items, rect, depth, parentId) => {
    for (const { item: c, x, y, w: bw, h: bh } of squarify(items, rect)) {
      const r = { x, y, w: bw, h: bh };
      if (c.kind === 'dir' && c.children?.length && bw > 46 && bh > 40 && depth < 3) {
        ctx.fillStyle = colors.dir;
        ctx.fillRect(x, y, bw, bh);
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, bw - 2, bh - 2);
        label(`${c.name}  ${formatBytes(c.size)}`, x + 5, y + 4, bw - 10, dirText);
        mapBoxes.push({ c, r, depth, parentId });
        layout(c.children, { x: x + 3, y: y + 19, w: bw - 6, h: bh - 22 }, depth + 1, c.id);
      } else {
        leaf(c, r, depth, parentId);
      }
    }
  };
  layout(n.map ?? n.children, { x: 0, y: 0, w, h: hgt }, 0, n.id);
}

/** Many small files drawn as one box: fine diagonal lines over the colour, so it reads as a crowd, not one big file. */
function moreTexture(ctx, r) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = -r.h; d < r.w; d += 7) {
    ctx.moveTo(r.x + d, r.y + r.h);
    ctx.lineTo(r.x + d + r.h, r.y);
  }
  ctx.stroke();
  ctx.restore();
}

function boxAt(ev) {
  const rect = $('map').getBoundingClientRect();
  const x = ev.clientX - rect.left;
  const y = ev.clientY - rect.top;
  for (let i = mapBoxes.length - 1; i >= 0; i--) {
    const { r } = mapBoxes[i];
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return { hit: mapBoxes[i], x, y };
  }
  return null;
}

function onMapMove(ev) {
  const tip = $('tip');
  const found = boxAt(ev);
  if (!found) {
    tip.hidden = true;
    return;
  }
  const { c, parentId } = found.hit;
  const parent = state.nodes.get(state.selected);
  const tag = c.kind === 'dir' ? folderInfo(joinPath(mapPathOf(parentId), c.name))?.tag : null;
  const extra = c.kind === 'dir' ? `${tag ? `${tag} · ` : ''}${formatCount(c.count)} files · click to open`
    : c.kind === 'file' ? KIND_NAMES[kindOf(c.ext)]
      : c.kind === 'more' ? moreTip(c, parentId) : '';
  tip.replaceChildren(h('b', {}, c.name), `${formatBytes(c.size)} · ${formatPercent(c.size, parent?.size)} of this folder`,
    ...(extra ? [h('div', {}, extra)] : []));
  tip.hidden = false;
  const wrap = $('map-wrap');
  const tx = Math.min(found.x + 14, wrap.clientWidth - tip.offsetWidth - 4);
  const ty = found.y + 16 + tip.offsetHeight > wrap.clientHeight ? found.y - tip.offsetHeight - 8 : found.y + 16;
  tip.style.left = `${Math.max(4, tx)}px`;
  tip.style.top = `${Math.max(4, ty)}px`;
}

/** "Too small to draw one by one, mostly Pictures (.jpg) · click to open Camera" for a box of many small items. */
function moreTip(c, parentId) {
  const what = c.ext ? `mostly ${KIND_NAMES[kindOf(c.ext)]} (.${c.ext})` : c.dirs ? 'mostly folders' : '';
  const open = parentId !== state.selected ? ' · click to open the folder and see them' : '';
  return `Too small to draw one by one${what ? `, ${what}` : ''}${open}`;
}

function onMapClick(ev) {
  const found = boxAt(ev);
  if (!found) return;
  // Open the outermost folder under the pointer (the one in this folder), or the inner one when clicked directly.
  const { c, parentId } = found.hit;
  if (c.kind === 'dir') go(c.id);
  else if (c.kind === 'more' && parentId !== state.selected) go(parentId);
}

/** Right-click on the treemap: the same menu as the lists, for the box under the pointer. */
function onMapMenu(ev) {
  const found = boxAt(ev);
  if (!found) return;
  const { c, parentId } = found.hit;
  if (c.kind !== 'dir' && c.kind !== 'file') return;
  const parentPath = mapPathOf(parentId);
  openMenu(ev, c.kind === 'dir' ? dirItem(c, joinPath(parentPath, c.name)) : fileItem(c, parentId, joinPath(parentPath, c.name)));
}

/** The path of a folder shown in the treemap (the selected one or a folder inside it, up to two levels down). */
function mapPathOf(id) {
  const n = state.nodes.get(state.selected);
  if (!n) return '';
  if (id === n.id) return n.path;
  for (const c of n.map ?? n.children) {
    if (c.id === id) return joinPath(n.path, c.name);
    for (const g of c.children ?? []) if (g.id === id) return joinPath(joinPath(n.path, c.name), g.name);
  }
  return state.nodes.get(id)?.path ?? '';
}

function renderLegend() {
  $('legend').replaceChildren(...['image', 'video', 'audio', 'document', 'archive', 'app', 'data', 'other'].map((k) => h('span', {}, h('i', { class: 'dot', style: `background:var(--k-${k})` }), KIND_NAMES[k])),
    h('span', {}, h('i', { class: 'dot', style: 'background:var(--k-dir);outline:1px solid var(--line)' }), 'Folder'));
}

/* ---------- start ---------- */

const browse = initBrowse({ $, h, api, store, toast, showMenu, deleteDialog, saveDialog, addTask, dragName });
initUpdate({ $, h, api, store });

function init() {
  api('/api/version').then((v) => {
    state.info = v;
    $('version').textContent = `v${v.version}${v.dev ? ' (dev)' : ''}`;
    $('version').classList.toggle('dev', Boolean(v.dev));
    // The desktop app's window takes this title too, so a development copy can't be taken for the installed one.
    document.title = v.dev ? 'Storage Tree (dev)' : 'Storage Tree';
  }).catch(() => {});
  $('mode-local').addEventListener('click', () => setMode('local'));
  $('mode-phone').addEventListener('click', () => setMode('phone'));
  $('mode-browse').addEventListener('click', () => setMode('browse'));
  $('local-form').addEventListener('submit', (e) => { e.preventDefault(); scanLocal(); });
  $('auto-admin').checked = store.get(AUTO_ADMIN_KEY) !== '0';
  $('auto-admin').addEventListener('change', (e) => store.set(AUTO_ADMIN_KEY, e.target.checked ? '1' : '0'));
  $('phone-form').addEventListener('submit', (e) => { e.preventDefault(); scanPhone(); });
  $('refresh-devices').addEventListener('click', () => loadDevices());
  setInterval(tickAge, 30_000);
  const back = () => { if (!document.hidden) tickAge(); };
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  setInterval(watchDevices, WATCH_MS);
  window.addEventListener('focus', watchDevices);
  document.addEventListener('visibilitychange', watchDevices);
  $('device').addEventListener('change', onDeviceChange);
  for (const b of document.querySelectorAll('.tabs button[data-tab]')) b.addEventListener('click', () => setTab(b.dataset.tab));
  $('map').addEventListener('mousemove', onMapMove);
  $('map').addEventListener('mouseleave', () => { $('tip').hidden = true; });
  $('map').addEventListener('click', onMapClick);
  $('map').addEventListener('contextmenu', onMapMenu);
  $('map-back').addEventListener('click', goBack);
  // Alt+Left and the mouse's Back button, as on the Browse tab.
  const noBack = () => $('results').hidden || document.querySelector('dialog[open]');
  document.addEventListener('keydown', (e) => {
    if (noBack() || !e.altKey || e.key !== 'ArrowLeft') return;
    e.preventDefault();
    goBack();
  });
  document.addEventListener('mouseup', (e) => {
    if (noBack() || e.button !== 3) return;
    e.preventDefault();
    goBack();
  });
  $('open-wifi').addEventListener('click', openWifi);
  $('pair-btn').addEventListener('click', async (e) => {
    const r = await wifiCall(e.currentTarget, '/api/wireless/pair', { address: $('pair-address').value, code: $('pair-code').value }, 'Pairing…');
    if (r) $('pair-code').value = '';
    if (r?.connected) {
      store.set(WIFI_ADDRESS_KEY, r.connected);
      $('connect-address').value = r.connected;
    }
  });
  $('connect-btn').addEventListener('click', async (e) => {
    const address = $('connect-address').value.trim();
    if (await wifiCall(e.currentTarget, '/api/wireless/connect', { address }, 'Connecting…')) store.set(WIFI_ADDRESS_KEY, address);
  });
  $('menu').addEventListener('keydown', onMenuKey);
  document.addEventListener('pointerdown', (e) => { if (!$('menu').contains(e.target)) closeMenu(); });
  document.addEventListener('scroll', closeMenu, true);
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
  // Delete key on the open folder (not the scanned one itself).
  $('tree').addEventListener('keydown', (e) => {
    if (e.key !== 'Delete' || !state.scan?.root || state.scan.state === 'scanning' || !state.selected) return;
    const n = state.nodes.get(state.selected);
    if (n) confirmDelete(dirItem({ id: n.id, name: n.name, size: n.size, count: n.count }, n.path));
  });
  for (const b of $('tree-head').querySelectorAll('button[data-sort]')) b.addEventListener('click', () => sortTreeBy(b.dataset.sort));
  renderSortHead();
  pollTasks();
  new ResizeObserver(() => drawMap()).observe($('map-wrap'));
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawMap);
  $('local-path').value = store.get(LOCAL_PATH_KEY) ?? '';
  $('phone-path').value = store.get(PHONE_PATH_KEY) ?? '/storage/emulated/0';
  renderLegend();
  loadDrives();
  const drivesAgain = () => { if (!document.hidden && !$('source-local').hidden) loadDrives(); };
  setInterval(drivesAgain, 5000);
  window.addEventListener('focus', drivesAgain);
  $('mode-local').addEventListener('click', drivesAgain);
  setMode(['phone', 'browse'].includes(store.get(MODE_KEY)) ? store.get(MODE_KEY) : 'local');
  restoreScans();
}

init();
