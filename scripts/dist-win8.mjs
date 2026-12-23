// `npm run dist:win8`: the installer for Windows 8.1 (32-bit and 64-bit), as
// dist/win8/Storage-Tree-Setup-<version>-win8.exe. The ordinary build can't run
// there, so this one has older parts, neither of which gets fixes any more:
// - Electron 22.3.27, the last one that runs on Windows 8.1;
// - adb 33.0.3 (newer ones need Windows 10), downloaded from Google once and
//   checked against the hash below.
// Everything else comes from package.json's "build". It isn't offered to the
// installed app, and it doesn't update itself.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch, build, Platform } from 'electron-builder';

const ELECTRON = '22.3.27';
const ADB = {
  version: '33.0.3',
  url: 'https://dl.google.com/android/repository/platform-tools_r33.0.3-windows.zip',
  sha256: '1e59afd40a74c5c0eab0a9fad3f0faf8a674267106e0b19921be9f67081808c2',
  files: ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'NOTICE.txt', 'source.properties'],
};

const root = fileURLToPath(new URL('..', import.meta.url));
const cache = join(root, 'build', 'cache');
const adbOut = join(root, 'build', 'adb-win8');
const out = join(root, 'dist', 'win8');
const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const zip = join(cache, `platform-tools_r${ADB.version}-windows.zip`);
if (!existsSync(zip) || hashOf(zip) !== ADB.sha256) {
  console.log(`Downloading adb ${ADB.version}…`);
  const res = await fetch(ADB.url);
  if (!res.ok) throw new Error(`${ADB.url}: HTTP ${res.status}`);
  mkdirSync(cache, { recursive: true });
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  if (hashOf(zip) !== ADB.sha256) throw new Error(`${zip} is not the expected adb ${ADB.version}`);
}
rmSync(adbOut, { recursive: true, force: true });
mkdirSync(adbOut, { recursive: true });
// Windows' own tar reads zip files.
execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', adbOut, '--strip-components=1', ...ADB.files.map((f) => `platform-tools/${f}`)]);

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const config = {
  ...pkg.build,
  electronVersion: ELECTRON,
  asar: false, // Electron 22 can't load ES modules out of app.asar
  extraMetadata: { main: 'electron/legacy.cjs' },
  directories: { ...pkg.build.directories, output: 'dist/win8' },
  extraResources: [{ from: 'build/adb-win8', to: 'adb' }],
  nsis: { ...pkg.build.nsis, include: 'installer/win8.nsh', artifactName: 'Storage-Tree-Setup-${version}-win8.${ext}' },
};
const configFile = join(root, 'build', 'win8-config.json');
writeFileSync(configFile, JSON.stringify(config, null, 2));
await build({ projectDir: root, config: configFile, targets: Platform.WINDOWS.createTarget('nsis', Arch.x64, Arch.ia32), publish: 'never' });

const made = `Storage-Tree-Setup-${pkg.version}-win8.exe`;
if (!existsSync(join(out, made))) throw new Error(`${made} was not made`);
for (const name of await readdir(out)) {
  if (/^Storage-Tree-Setup-.*-win8\.exe(\.blockmap)?$/.test(name) && !name.startsWith(made)) await rm(join(out, name), { force: true });
}
console.log(`Windows 8.1 installer: ${join(out, made)}`);
