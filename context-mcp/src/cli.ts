/**
 * The quality filter and entry writer as a command, for the PM Hub Claude Code plugin
 * (plugin/pm-hub/scripts/pc.mjs, built by scripts/build-plugin.mjs). The plugin never lets Claude write
 * into the project context directly: every entry goes through `add`, so role, secrets, completeness,
 * duplicates and related entries are checked in code, the same way as in the connector.
 *
 *   node pc.mjs add   --repo <dir> --role <role> --folder <folder> --title <title> [--root project-context]
 *                     [--date YYYY-MM-DD] [--index-line <text>] [--related-checked <path>]... [--supersedes <path>]
 *                     [--go-ahead <words>] [--added-by <name>]       (entry markdown on stdin)
 *   node pc.mjs check (same options, writes nothing)
 *
 * Output: "ADDED" and the files on success (exit 0), "REFUSED" and one "- reason" line each (exit 3),
 * "ERROR <message>" for anything else (exit 1).
 */
import fs from 'node:fs';
import { setPmRoot } from './core/server/pmPaths.js';
import { addEntry, checkOnly, type EntryRequest } from './entries.js';
import { FilingError } from './filing.js';
import { isRole, ROLE_NAMES } from './folders.js';
import type { Issue } from './quality.js';
import { cleanRoot } from './state.js';

export interface CliResult {
  code: number;
  out: string;
}

function parse(argv: string[]): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const value = argv[i + 1] ?? '';
    i++;
    if (key === 'related-checked') out[key] = [...((out[key] as string[]) ?? []), value];
    else out[key] = value;
  }
  return out;
}

const LABEL: Record<string, string> = { safe: 'Not safe', 'worth-keeping': 'Not worth keeping yet', complete: 'Incomplete', duplicate: 'Duplicate', related: 'Check related entries' };
const refused = (issues: Issue[]): CliResult => ({ code: 3, out: ['REFUSED', ...issues.map((i) => `- ${LABEL[i.check]}: ${i.message}`)].join('\n') });

export async function runCli(argv: string[], stdin: string): Promise<CliResult> {
  const [cmd, ...rest] = argv;
  if (cmd !== 'add' && cmd !== 'check') return { code: 1, out: 'ERROR Usage: pc.mjs add|check --repo <dir> --role <role> --folder <folder> --title <title> (entry on stdin)' };
  const o = parse(rest);
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
  const repo = str('repo');
  const role = str('role') ?? '';
  if (!repo || !fs.existsSync(repo)) return { code: 1, out: `ERROR No project folder: ${repo ?? '(none given)'}` };
  if (!isRole(role)) return { code: 1, out: `ERROR "${role}" isn't a role. Roles: ${ROLE_NAMES.join(', ')}.` };
  const root = cleanRoot(str('root'));
  setPmRoot(root);
  const req: EntryRequest = {
    folder: str('folder') ?? '',
    title: str('title') ?? '',
    content: stdin,
    date: str('date'),
    index_line: str('index-line'),
    related_checked: (o['related-checked'] as string[] | undefined) ?? undefined,
    supersedes: str('supersedes'),
    go_ahead: str('go-ahead'),
  };
  try {
    if (cmd === 'check') {
      const issues = checkOnly(repo, root, role, req);
      return issues.length ? refused(issues) : { code: 0, out: 'OK All checks pass.' };
    }
    const r = await addEntry(repo, root, role, req, str('added-by') || 'someone');
    if (r.status === 'refused') return refused(r.issues);
    if (r.status !== 'added') return { code: 1, out: 'ERROR Nothing was added.' };
    return { code: 0, out: ['ADDED', ...r.saved.map((s) => `FILE=${s}`), `INDEX=${r.index}`, ...(r.superseded ? [`REPLACED=${r.superseded}`] : [])].join('\n') };
  } catch (err) {
    return { code: err instanceof FilingError ? 3 : 1, out: err instanceof FilingError ? `REFUSED\n- ${err.message}` : `ERROR ${(err as Error).message}` };
  }
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

// Run when executed directly (the bundle), not when imported by tests.
if (process.argv[1] && /pc\.mjs$|cli\.ts$/.test(process.argv[1].replace(/\\/g, '/'))) {
  const r = await runCli(process.argv.slice(2), await readStdin());
  process.stdout.write(`${r.out}\n`);
  process.exitCode = r.code;
}
