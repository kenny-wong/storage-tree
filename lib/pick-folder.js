// Windows' own folder window, for choosing where on this PC phone files go.
// The desktop app hands in Electron's (electron/main.js); `npm start`, a page
// in Chrome, has no window of its own to ask with, so PowerShell shows one.

import { execFile } from 'node:child_process';

// The folder to start in and the title arrive in environment variables, so
// neither is ever read as script. A hidden topmost owner keeps the window in
// front of the page.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = $env:STORAGE_TREE_PICK_TITLE
if ($env:STORAGE_TREE_PICK_START) { $dialog.SelectedPath = $env:STORAGE_TREE_PICK_START }
if ($dialog.ShowDialog($owner) -eq 'OK') { $dialog.SelectedPath }
$owner.Dispose()
`;

/** The folder chosen, or null when the window was cancelled. */
export function powershellPick({ start, title }, { exec = execFile } = {}) {
  return new Promise((resolve, reject) => {
    // Not windowsHide: that would hide the folder window itself.
    exec('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { encoding: 'utf8', env: { ...process.env, STORAGE_TREE_PICK_START: start ?? '', STORAGE_TREE_PICK_TITLE: title } },
      (err, stdout) => (err ? reject(new Error('PowerShell could not show it')) : resolve(stdout.trim() || null)));
  });
}

let picker = powershellPick;
let open = false;

export function setFolderPicker(fn) {
  picker = fn;
}

/** Shows the window, one at a time: { path } (null when cancelled), or { busy: true } while one is already open. */
export async function chooseFolder(options) {
  if (open) return { busy: true };
  open = true;
  try {
    return { path: await picker(options) };
  } finally {
    open = false;
  }
}
