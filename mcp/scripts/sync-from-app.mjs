// The connector reuses the PM Hub app's git, GitHub sign-in, pm/-guard and INDEX.md code. So that this
// folder works on its own (copy it anywhere and build), those files are copied into src/core/ rather
// than imported from ../app. Inside the pm-reference-hub repo, run `npm run sync` after changing them in
// app/src; test/core-copy.test.ts fails while the copies differ. Never edit src/core/ by hand.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP_SRC = path.resolve(here, '..', 'app', 'src');
export const CORE = path.join(here, 'src', 'core');
export const FILES = [
  'server/exec.ts',
  'server/extract.ts',
  'server/git.ts',
  'server/github.ts',
  'server/gitStatus.ts',
  'server/pmFiles.ts',
  'server/pmIndex.ts',
  'server/pmPaths.ts',
  'server/store.ts',
  'shared/types.ts',
];

export function header(file) {
  return `// Copied from app/src/${file} in pm-reference-hub by mcp/scripts/sync-from-app.mjs. Do not edit here.\n`;
}

export function copyOf(file) {
  return header(file) + fs.readFileSync(path.join(APP_SRC, file), 'utf8').replace(/\r\n/g, '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(APP_SRC)) {
    console.error(`No app/src next to this folder (${APP_SRC}): src/core/ stays as it is.`);
    process.exit(1);
  }
  for (const f of FILES) {
    const dest = path.join(CORE, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, copyOf(f));
  }
  console.log(`Copied ${FILES.length} files from app/src into src/core/.`);
}
