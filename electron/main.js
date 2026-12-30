// The desktop app. Electron runs the same server as `npm start` inside its
// own process and shows the page in its own window. adb comes with the
// installer (resources/adb); a platform-tools adb already on this PC is
// preferred, so two different adb versions don't keep restarting each other's server.
// A newer version, downloaded from GitHub or left by `npm run dist` in the
// updates folder, is offered in the page ("Restart now") and installed
// silently: lib/app-update.js.

process.env.UV_THREADPOOL_SIZE ??= '16';

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUpdater, updatesFolder } from '../lib/app-update.js';
import { createDragCopies } from './drag-copies.js';
import { keepDate } from './drag-date.js';
import { linkAction, windowKey } from './links.js';

// require, not import: the Windows 8.1 build's Electron 22 can't import
// 'electron' from a module.
const { app, BrowserWindow, Menu, dialog, net, shell } = createRequire(import.meta.url)('electron');

const NAME = 'Storage Tree';
// 8850 is `npm start`'s, so the installed app and a development copy can run beside it.
const PORT = app.isPackaged ? 8851 : 8852;

if (process.env.LOCALAPPDATA) app.setPath('userData', join(process.env.LOCALAPPDATA, app.isPackaged ? NAME : `${NAME} (development)`));
const bundledAdb = join(process.resourcesPath, 'adb', 'adb.exe');
if (app.isPackaged && existsSync(bundledAdb)) process.env.STORAGE_TREE_BUNDLED_ADB = bundledAdb;
// Only the installed app leaves "(dev)" out of the page and window title (GET /api/version `dev`).
if (app.isPackaged) process.env.STORAGE_TREE_INSTALLED = '1';

// The taskbar groups windows and picks their icon by this id; a development
// copy gets its own, so it isn't shown as Electron.
app.setAppUserModelId(app.isPackaged ? 'io.github.kenny-wong.storage-tree' : 'io.github.kenny-wong.storage-tree.dev');

// The installed app's window takes its icon from Storage Tree.exe (built from
// build/icon.png); a development copy runs electron.exe, so it is given the
// picture itself (`npm run app` draws it when missing).
const devIcon = fileURLToPath(new URL('../build/icon.png', import.meta.url));

let win = null;
let updater = null;
let quitting = false;
let scanSaves = null; // lib/scans.js, once loaded: results still being written are waited for before quitting

/** The first port from `port` that nothing else listens on (the page's saved settings are per port, so it stays put when free). */
function freePort(port, tries = 20) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => (tries > 1 ? freePort(port + 1, tries - 1).then(resolve, reject) : reject(new Error(`No free port from ${port}`))));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(port)));
  });
}

function openWindow(address, runningTasks, dragCopies) {
  const origin = new URL(address).origin;
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: app.isPackaged ? NAME : `${NAME} (dev)`,
    backgroundColor: '#f4f6f5',
    icon: !app.isPackaged && existsSync(devIcon) ? devIcon : undefined,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (linkAction(url, origin) === 'browser') shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.session.on('will-download', (event, item) => {
    keepDate(item);
    dragCopies.watch(item);
  });
  win.webContents.on('will-navigate', (event, url) => {
    const action = linkAction(url, origin);
    if (action === 'app') return;
    event.preventDefault();
    if (action === 'browser') shell.openExternal(url);
  });
  win.webContents.on('before-input-event', (event, input) => {
    const key = windowKey(input);
    if (key === 'reload') win.webContents.reload();
    else if (key === 'devtools') win.webContents.toggleDevTools();
    if (key) event.preventDefault();
  });
  // Copies run in this process: closing the window stops them, so ask first.
  win.on('close', (event) => {
    const running = runningTasks();
    if (!running.length) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: NAME,
      buttons: ['Keep copying', 'Close and stop'],
      defaultId: 0,
      cancelId: 0,
      message: `${running.length} ${running.length === 1 ? 'copy is' : 'copies are'} still running`,
      detail: `Closing the app stops ${running.length === 1 ? 'it' : 'them'}; files not yet copied are left out:\n${running.map((t) => t.label).join('\n')}`,
    });
    if (choice === 0) event.preventDefault();
  });
  win.on('closed', () => { win = null; });
  win.loadURL(address);
}

async function start() {
  Menu.setApplicationMenu(null);
  const { createApp } = await import('../server.js');
  scanSaves = await import('../lib/scans.js');
  const { scansDir } = await import('../lib/scan-store.js');
  scanSaves.keepScans(scansDir());
  const { runningTasks } = await import('../lib/tasks.js');
  const { setFolderPicker } = await import('../lib/pick-folder.js');
  setFolderPicker(async ({ start, title }) => {
    const options = { title, defaultPath: start ?? undefined, buttonLabel: 'Choose folder', properties: ['openDirectory', 'createDirectory'] };
    const r = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  // Only the installed app updates itself (STORAGE_TREE_UPDATES lets a development copy try it).
  // The Windows 8.1 build turns this off: the builds offered here need Windows 10.
  const wanted = app.isPackaged || process.env.STORAGE_TREE_UPDATES;
  const updates = wanted && !process.env.STORAGE_TREE_NO_UPDATES ? updatesFolder() : null;
  if (updates) {
    const { setUpdates } = await import('../api/update.js');
    // Electron's fetch, so a proxy set in Windows is used.
    updater = createUpdater({ dir: updates, current: app.getVersion(), fetch: (url, options) => net.fetch(url, options) });
    updater.start();
    setUpdates({
      ready: updater.ready,
      look: updater.look,
      downloading: updater.downloading,
      install: async (options) => {
        await scanSaves.saveScansNow();
        return updater.install(options);
      },
      quit: () => {
        quitting = true;
        app.exit(0); // not quit(): the page has already asked about running copies
      },
    });
  }
  // Dragging into Explorer leaves copies in the temp folder: cleared now, every 5 minutes and on closing.
  const dragCopies = createDragCopies({ ledger: join(app.getPath('userData'), 'drag-copies.json') });
  dragCopies.sweep();
  setInterval(dragCopies.sweep, 5 * 60_000);
  app.on('will-quit', dragCopies.sweep);
  const port = await freePort(PORT);
  const server = createApp({ port });
  server.listen(port, '127.0.0.1', () => openWindow(`http://127.0.0.1:${port}/`, runningTasks, dragCopies));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  // Closing the app first finishes saving the results, then installs a new
  // version that is waiting (silently, without reopening).
  app.on('will-quit', (event) => {
    if (quitting || (!scanSaves?.scansUnsaved() && !updater?.ready())) return;
    event.preventDefault();
    quitting = true;
    app.releaseSingleInstanceLock(); // the window is gone: opening the app again must work meanwhile
    Promise.resolve(scanSaves?.saveScansNow())
      .then(() => (updater?.ready() ? updater.install({ reopen: false }) : null))
      .catch((err) => console.error('Installing the new version on closing', err))
      .finally(() => app.exit(0));
  });
  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox(NAME, `The app couldn’t start:\n${err.stack ?? err.message}`);
    app.exit(1);
  });
}
