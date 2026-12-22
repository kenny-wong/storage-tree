// Run by `npm run dist` once the new installer is built: deletes the
// installers of other versions from dist/, so only the newest is kept.

import { readFileSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { oldSetupFiles, setupName } from './release-lib.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const dist = join(root, 'dist');
await stat(join(dist, setupName(version))); // no new installer: delete nothing

const gone = [];
for (const name of oldSetupFiles(await readdir(dist), version)) {
  await rm(join(dist, name), { force: true }).then(() => gone.push(name), (err) => console.log(`Couldn’t delete ${name}: ${err.message}`));
}
if (gone.length) console.log(`Deleted old setup files from dist/: ${gone.join(', ')}`);
