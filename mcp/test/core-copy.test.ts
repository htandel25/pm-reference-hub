/**
 * Inside the pm-reference-hub repo, the connector's copies must match their sources: src/core/ is the
 * app's code (`npm run sync`), src/filingRules.ts is shared/filing-rules.md (`npm run rules` in app/).
 * Skipped when this folder is used on its own, outside the repo.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILING_RULES } from '../src/filingRules.js';
// @ts-ignore: plain .mjs script without type declarations
import { APP_SRC, CORE, FILES, copyOf } from '../scripts/sync-from-app.mjs';

const rulesFile = path.resolve(import.meta.dirname, '..', '..', 'shared', 'filing-rules.md');

describe.skipIf(!fs.existsSync(APP_SRC))('copies from the PM Hub app stay in step', () => {
  for (const f of FILES as string[]) {
    it(`src/core/${f} matches app/src/${f} (run \`npm run sync\` if this fails)`, () => {
      expect(fs.readFileSync(path.join(CORE, f), 'utf8').replace(/\r\n/g, '\n')).toBe(copyOf(f));
    });
  }
  it('the filing rules match shared/filing-rules.md (run `npm run rules` in app/ if this fails)', () => {
    expect(FILING_RULES).toBe(fs.readFileSync(rulesFile, 'utf8').replace(/\r\n/g, '\n').trim());
  });
});
