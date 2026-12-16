/**
 * Inside the pm-reference-hub repo, the copies must match their sources (app/src and mcp/src/filing.ts),
 * apart from the one declared change in scripts/sync-from-app.mjs. Skipped when this folder is used on its own.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-ignore: plain .mjs script without type declarations
import { APP_SRC, FILES, copyOf } from '../scripts/sync-from-app.mjs';

const here = path.resolve(import.meta.dirname, '..');

describe.skipIf(!fs.existsSync(APP_SRC))('copies from PM Hub stay in step', () => {
  for (const [src, dest] of FILES as [string, string][]) {
    it(`${dest} matches ${src} (run \`npm run sync\` if this fails)`, () => {
      expect(fs.readFileSync(path.join(here, dest), 'utf8').replace(/\r\n/g, '\n')).toBe(copyOf(src));
    });
  }
});
