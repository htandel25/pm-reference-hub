// One source of truth for PM Hub's filing rules: shared/filing-rules.md.
// This writes them into the app's system prompt (src/server/filingRules.ts), into the Claude Code
// plugin's filing skill (plugin/pm-hub/skills/pm-file/SKILL.md) and into the PM Hub connector's
// instructions for Claude (mcp/src/filingRules.ts). Run `npm run rules` after editing
// the Markdown file; test/filingRules.test.ts fails while the copies differ.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RULES_FILE = path.join(repo, 'shared', 'filing-rules.md');
export const APP_FILE = path.join(repo, 'app', 'src', 'server', 'filingRules.ts');
export const MCP_FILE = path.join(repo, 'mcp', 'src', 'filingRules.ts');
export const SKILL_FILE = path.join(repo, 'plugin', 'pm-hub', 'skills', 'pm-file', 'SKILL.md');
export const BEGIN = /<!-- BEGIN filing rules[^>]*-->/;
export const END = '<!-- END filing rules -->';

export function readRules() {
  return fs.readFileSync(RULES_FILE, 'utf8').replace(/\r\n/g, '\n').trim();
}

export function appSource(rules) {
  return [
    '// Generated from shared/filing-rules.md by app/scripts/sync-filing-rules.mjs (`npm run rules`). Do not edit.',
    '// The same rules are in the Claude Code plugin\'s filing skill (plugin/pm-hub/skills/pm-file/SKILL.md).',
    `export const FILING_RULES = ${JSON.stringify(rules)};`,
    '',
  ].join('\n');
}

export function mcpSource(rules) {
  return [
    '// Generated from shared/filing-rules.md by app/scripts/sync-filing-rules.mjs (`npm run rules` in app/). Do not edit.',
    '// The same rules are in the app\'s system prompt and the Claude Code plugin\'s filing skill.',
    `export const FILING_RULES = ${JSON.stringify(rules)};`,
    '',
  ].join('\n');
}

/** The rules block inside the skill, or undefined when the markers are missing. */
export function skillBlock(skill) {
  const text = skill.replace(/\r\n/g, '\n');
  const b = BEGIN.exec(text);
  const e = text.indexOf(END);
  if (!b || e < b.index) return undefined;
  return text.slice(b.index + b[0].length, e).trim();
}

export function withSkillBlock(skill, rules) {
  const text = skill.replace(/\r\n/g, '\n');
  const b = BEGIN.exec(text);
  const e = text.indexOf(END);
  if (!b || e < b.index) throw new Error(`The filing-rules markers are missing from ${SKILL_FILE}`);
  return `${text.slice(0, b.index + b[0].length)}\n${rules}\n${text.slice(e)}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rules = readRules();
  fs.writeFileSync(APP_FILE, appSource(rules));
  fs.writeFileSync(SKILL_FILE, withSkillBlock(fs.readFileSync(SKILL_FILE, 'utf8'), rules));
  fs.writeFileSync(MCP_FILE, mcpSource(rules));
  console.log('Filing rules written to the app, the plugin skill and the connector.');
}
