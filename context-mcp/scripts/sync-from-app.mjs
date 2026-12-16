// The connector reuses the PM Hub app's git, GitHub sign-in, write-guard and INDEX.md code, and the PM Hub
// connector's document reading (mcp/src/filing.ts). So that this folder works on its own (copy it anywhere
// and build), those files are copied in rather than imported. Inside the pm-reference-hub repo, run
// `npm run sync` after changing them; test/core-copy.test.ts fails while the copies differ. Never edit the
// copies by hand.
//
// One change is made while copying, and only one kind: the app writes only inside `pm/`, a constant.
// Here the folder is the project's context root (e.g. `project-context/`), chosen per project, so
// PM_ROOT becomes a variable with a setter. Everything that reads PM_ROOT (the write guard, the light
// clone's sparse folder, what a push stages, INDEX.md) then follows the context root. If a patch no
// longer matches its source, sync fails instead of copying a file that would quietly still say `pm`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = path.resolve(here, '..');
export const APP_SRC = path.join(REPO, 'app', 'src');

/** [source in the repo, copy in this folder] */
export const FILES = [
  ...['exec', 'extract', 'git', 'github', 'gitStatus', 'pmFiles', 'pmIndex', 'pmPaths', 'store'].map((f) => [`app/src/server/${f}.ts`, `src/core/server/${f}.ts`]),
  ['app/src/shared/types.ts', 'src/core/shared/types.ts'],
  ['mcp/src/filing.ts', 'src/filing.ts'],
];

const PATCHES = {
  'app/src/server/pmPaths.ts': [
    [
      "export const PM_ROOT = 'pm';",
      "export let PM_ROOT = 'pm';\n\n/** Project Context connector: the project's context root (\"project-context\"), set per project. */\nexport function setPmRoot(root: string): void {\n  PM_ROOT = root;\n}",
    ],
  ],
  'app/src/server/git.ts': [["body: 'References added to `pm/` with PM Hub. Review and merge when ready.',", 'body: `Added to \\`${PM_ROOT}/\\`. Review and merge when ready.`,']],
};

export function header(src) {
  return `// Copied from ${src} in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs${PATCHES[src] ? ' (PM_ROOT made settable, see there)' : ''}. Do not edit here.\n`;
}

export function copyOf(src) {
  let text = fs.readFileSync(path.join(REPO, src), 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of PATCHES[src] ?? []) {
    if (!text.includes(from)) throw new Error(`${src} no longer contains:\n  ${from}\nUpdate PATCHES in context-mcp/scripts/sync-from-app.mjs.`);
    text = text.replace(from, () => to);
  }
  return header(src) + text;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(APP_SRC)) {
    console.error(`No app/src next to this folder (${APP_SRC}): the copies stay as they are.`);
    process.exit(1);
  }
  for (const [src, dest] of FILES) {
    const to = path.join(here, dest);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, copyOf(src));
  }
  console.log(`Copied ${FILES.length} files into src/.`);
}
