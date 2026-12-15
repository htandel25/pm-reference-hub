import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, type ChildProcess } from 'node:child_process';
import { run } from './exec.js';
import type { ClaudeLogin } from '../shared/types.js';

/**
 * Claude sign-in from inside PM Hub, with the Claude Code binary the Agent SDK ships with,
 * so PMs don't need a separate Claude Code install. The sign-in is the normal Claude Code one
 * (stored in ~/.claude), which the SDK then uses for every chat.
 */

const require = createRequire(import.meta.url);

/** The SDK's bundled Claude Code binary for this computer, or `claude` from PATH as a fallback. */
export function claudeBinary(): string {
  if (process.env.PM_HUB_CLAUDE_BIN) return process.env.PM_HUB_CLAUDE_BIN;
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const base = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
  for (const pkg of [base, `${base}-musl`]) {
    try {
      const file = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), exe);
      if (fs.existsSync(file)) return file;
    } catch {
      /* not installed for this platform */
    }
  }
  return 'claude';
}

export interface ClaudeCliStatus {
  loggedIn: boolean;
  email?: string;
}

/** Parse `claude auth status` (JSON; it exits 1 when signed out). */
export function parseClaudeAuthStatus(stdout: string): ClaudeCliStatus | undefined {
  const start = stdout.indexOf('{');
  if (start < 0) return undefined;
  try {
    const j = JSON.parse(stdout.slice(start)) as { loggedIn?: unknown; email?: unknown };
    if (typeof j.loggedIn !== 'boolean') return undefined;
    return { loggedIn: j.loggedIn, email: typeof j.email === 'string' ? j.email : undefined };
  } catch {
    return undefined;
  }
}

/** Whether Claude Code is signed in on this computer. Undefined when the binary can't be run. */
export async function claudeCliStatus(): Promise<ClaudeCliStatus | undefined> {
  const r = await run(claudeBinary(), ['auth', 'status'], { timeoutMs: 30_000 });
  return parseClaudeAuthStatus(r.stdout);
}

// ---------------- sign in ----------------

let login: ClaudeLogin = { state: 'idle' };
let loginProc: ChildProcess | undefined;
let onSignedIn: () => void = () => {};

export function onClaudeSignedIn(fn: () => void): void {
  onSignedIn = fn;
}

export function claudeLoginState(): ClaudeLogin {
  return login;
}

/**
 * Run `claude auth login`: it opens claude.ai in the browser, the PM approves, and the CLI finishes
 * on its own. If the browser can't hand the sign-in back, claude.ai shows a code instead, which the
 * PM pastes into PM Hub (we pass it to the CLI's "Paste code here" prompt).
 */
export function startClaudeLogin(): ClaudeLogin {
  if (loginProc && login.state === 'waiting') return login;
  login = { state: 'waiting', message: 'claude.ai is opening in your browser. Sign in and click Authorize, then come back.' };
  const child = spawn(claudeBinary(), ['auth', 'login', '--claudeai'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  loginProc = child;
  let output = '';
  const onData = (d: Buffer) => {
    output += d.toString('utf8');
    const url = /(https:\/\/\S+\/oauth\/authorize\S*)/.exec(output)?.[1];
    if (url && login.state === 'waiting') login = { ...login, url };
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.on('error', (e) => {
    if (loginProc !== child) return;
    loginProc = undefined;
    login = { state: 'error', message: `Couldn't start Claude sign-in: ${e.message}` };
  });
  child.on('close', async (code) => {
    if (loginProc !== child) return;
    loginProc = undefined;
    const s = await claudeCliStatus();
    if (s?.loggedIn) {
      login = { state: 'done', message: s.email ? `Signed in as ${s.email}.` : 'Signed in to Claude.' };
      onSignedIn();
    } else {
      const why = output.trim().split(/\r?\n/).filter(Boolean).pop();
      login = { state: 'error', message: `Claude sign-in did not finish${code && why ? `: ${why}` : ''}. Try again.` };
    }
  });
  return login;
}

/** Pass the code claude.ai showed to the waiting `claude auth login`. */
export function sendClaudeLoginCode(code: string): boolean {
  const clean = code.trim();
  if (!loginProc?.stdin || login.state !== 'waiting' || !/^[\w.#~-]{8,}$/.test(clean)) return false;
  loginProc.stdin.write(`${clean}\n`);
  login = { ...login, message: 'Checking the code…' };
  return true;
}

export function cancelClaudeLogin(): void {
  const p = loginProc;
  loginProc = undefined;
  p?.kill();
  login = { state: 'idle' };
}
