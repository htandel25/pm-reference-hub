import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FILING_RULES } from '../src/server/filingRules.js';
import { systemPrompt } from '../src/server/agent.js';
// @ts-ignore: plain .mjs script without type declarations
import { APP_FILE, MCP_FILE, SKILL_FILE, appSource, mcpSource, readRules, skillBlock } from '../scripts/sync-filing-rules.mjs';

const project = { id: 'acme__site', owner: 'acme', repo: 'site', path: '/tmp/acme', url: 'https://github.com/acme/site', defaultBranch: 'main', pushMode: 'direct' } as never;

describe('filing rules: one source of truth (shared/filing-rules.md)', () => {
  const rules: string = readRules();

  it('the app uses the shared rules word for word (run `npm run rules` if this fails)', () => {
    expect(FILING_RULES).toBe(rules);
    expect(fs.readFileSync(APP_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(appSource(rules));
    expect(systemPrompt({ project, pmName: 'Jane', today: '2026-12-11' })).toContain(rules);
  });

  it('the Claude Code plugin skill has the same rules (run `npm run rules` if this fails)', () => {
    expect(skillBlock(fs.readFileSync(SKILL_FILE, 'utf8'))).toBe(rules);
  });

  it('the PM Hub connector (mcp/) has the same rules (run `npm run rules` if this fails)', () => {
    expect(fs.readFileSync(MCP_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(mcpSource(rules));
  });

  it('carries the rules PM Hub depends on', () => {
    for (const must of [
      'Keep every original file',
      'summary next to the original',
      '## Key points',
      '## Decisions',
      '## Action items',
      '## Dates and deadlines',
      '## Open questions',
      'update INDEX.md',
      'briefs, sows, meetings, decisions, client-feedback, emails, links, assets, research, status-reports, risks',
      'treat that subfolder as the root',
      'Only write inside pm/',
    ]) {
      expect(rules).toContain(must);
    }
  });
});
