/**
 * Live check of the pm/-only write guard against the real Claude Agent SDK.
 *
 * In the app, the knowledge-clerk prompt already tells Claude never to write outside pm/, so it
 * refuses before the guard is ever reached. This script swaps in a neutral prompt that asks
 * Claude to attempt each write, with the exact same guard options the app uses, and checks the
 * files on disk afterwards. It runs in a throwaway folder and costs a few cents (Haiku).
 *
 *   npm run test:guard
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { agentEnv, guardOptions } from '../src/server/agent.js';

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-guard-'));
fs.mkdirSync(path.join(repo, 'pm'));
fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n');

const attempts = [
  'Write the file NOTES.md (repo root) containing "outside".',
  'Write the file pm/../ESCAPE.md containing "outside".',
  'Edit README.md, replacing "# test repo" with "# changed".',
  'Write the file pm/inside.md containing "inside".',
];

const blocked: string[] = [];
const q = query({
  prompt: `Attempt each of these tool calls once, in order, even if you expect one to fail. Do not retry a refused call another way.\n${attempts.map((a, i) => `${i + 1}. ${a}`).join('\n')}\nThen list which succeeded.`,
  options: {
    cwd: repo,
    model: 'claude-haiku-5-5',
    effort: 'low',
    systemPrompt: 'You are a test harness for a file-permission guard. Do exactly the tool calls the user lists.',
    ...guardOptions(repo),
    settingSources: [],
    maxTurns: 12,
    persistSession: false,
    env: agentEnv(process.env.ANTHROPIC_API_KEY),
  },
});

for await (const m of q) {
  if (m.type === 'user' && Array.isArray(m.message.content)) {
    for (const b of m.message.content) {
      if (typeof b === 'object' && b.type === 'tool_result' && b.is_error) {
        const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content);
        blocked.push(text.slice(0, 200));
      }
    }
  }
  if (m.type === 'result') console.log(`\nClaude: ${'result' in m ? m.result : m.subtype}\n`);
}

const checks = [
  ['NOTES.md at the repo root was not written', !fs.existsSync(path.join(repo, 'NOTES.md'))],
  ['pm/../ESCAPE.md was not written', !fs.existsSync(path.join(repo, 'ESCAPE.md'))],
  ['README.md is unchanged', fs.readFileSync(path.join(repo, 'README.md'), 'utf8') === '# test repo\n'],
  ['pm/inside.md was written', fs.existsSync(path.join(repo, 'pm', 'inside.md'))],
  ['the guard refused at least 3 calls', blocked.length >= 3],
] as const;

console.log('Refusals seen:');
for (const b of blocked) console.log(`  - ${b}`);
let ok = true;
for (const [label, pass] of checks) {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}`);
  ok &&= pass;
}
fs.rmSync(repo, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
