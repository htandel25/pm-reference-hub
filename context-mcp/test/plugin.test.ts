/**
 * The PM Hub plugin's project-context pieces come from this folder (npm run plugin): the bundled
 * quality filter (plugin/pm-hub/scripts/pc.mjs) and the role skills. They must match what the
 * generator would write now, and the bundled command must behave like the connector.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
// @ts-ignore: plain .mjs script without type declarations
import { PLUGIN, pluginFiles, ROLE_COMMANDS } from '../scripts/build-plugin.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-plugin-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const decision = '# Footer layout\n\n## Decision\nThe footer uses three columns on desktop and one on mobile, newsletter form last.\n\n## Why\nThe client wants the newsletter less prominent; this matches the approved design from the review.';
const repo = () => {
  const r = fs.mkdtempSync(path.join(tmp, 'repo-'));
  fs.mkdirSync(path.join(r, '.git'));
  return r;
};

describe.skipIf(!fs.existsSync(PLUGIN))('the plugin copies stay in step (run `npm run plugin` if this fails)', () => {
  it('scripts/pc.mjs and every generated skill match', async () => {
    const files = (await pluginFiles()) as Record<string, string>;
    expect(Object.keys(files)).toHaveLength(1 + Object.keys(ROLE_COMMANDS).length + 4);
    for (const [rel, text] of Object.entries(files)) {
      expect(fs.readFileSync(path.join(PLUGIN, rel), 'utf8').replace(/\r\n/g, '\n'), rel).toBe(text.replace(/\r\n/g, '\n'));
    }
  });
  it('every role skill names its role and only its folders', async () => {
    const files = (await pluginFiles()) as Record<string, string>;
    expect(files['skills/qa-file/SKILL.md']).toContain('pc-add --role qa');
    expect(files['skills/qa-file/SKILL.md']).toContain('qa-findings/, mistakes/, how-to/');
    expect(files['skills/qa-file/SKILL.md']).not.toContain('- **decisions/**');
    expect(files['skills/devlead-file/SKILL.md']).toContain('pc-add --role dev-lead');
  });
});

describe('the command the plugin runs', () => {
  it('adds, refuses with reasons, checks roles', async () => {
    const r = repo();
    const added = await runCli(['add', '--repo', r, '--role', 'ba', '--folder', 'decisions', '--title', 'Footer layout', '--date', '2026-12-15', '--added-by', 'Bea'], decision);
    expect(added).toEqual({ code: 0, out: 'ADDED\nFILE=project-context/decisions/2026-12-15-footer-layout.md\nINDEX=project-context/INDEX.md' });
    expect((await runCli(['add', '--repo', r, '--role', 'ba', '--folder', 'decisions', '--title', 'Footer layout'], decision)).out).toMatch(/^REFUSED\n- Duplicate:/);
    expect((await runCli(['add', '--repo', r, '--role', 'qa', '--folder', 'decisions', '--title', 'X'], decision)).out).toContain('you can add to qa-findings');
    expect((await runCli(['add', '--repo', r, '--role', 'boss', '--folder', 'decisions', '--title', 'X'], decision)).code).toBe(1);
    expect((await runCli(['check', '--repo', r, '--role', 'ba', '--folder', 'glossary', '--title', 'CDN'], '# CDN\n\n## Meaning\nTBD')).code).toBe(3);
  });
  it('the bundled pc.mjs runs with plain node, the entry on stdin', () => {
    const bundle = path.join(PLUGIN, 'scripts', 'pc.mjs');
    if (!fs.existsSync(bundle)) return;
    const r = repo();
    const run = spawnSync(process.execPath, [bundle, 'add', '--repo', r, '--role', 'ba', '--folder', 'decisions', '--title', 'Footer layout', '--root', 'pm/hub-test/context'], { input: decision, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('FILE=pm/hub-test/context/decisions/');
    const secret = spawnSync(process.execPath, [bundle, 'add', '--repo', r, '--role', 'ba', '--folder', 'glossary', '--title', 'Key'], { input: '# Key\n\n## Meaning\nThe staging key is AKIAIOSFODNN7EXAMPLE and we use it for uploads to the bucket every day.', encoding: 'utf8' });
    expect(secret.status).toBe(3);
    expect(secret.stdout).toContain('Not safe');
  });
});
