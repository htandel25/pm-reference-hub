// Copied from app/src/server/github.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs. Do not edit here.
import { spawn, type ChildProcess } from 'node:child_process';
import { run } from './exec.js';
import type { DeviceLogin, GitHubAuthStatus } from '../shared/types.js';

/**
 * GitHub sign-in goes through Git Credential Manager (GCM), which ships with Git for Windows and which
 * the macOS installer adds. PM Hub never stores a GitHub token itself: it asks GCM when it needs one.
 * The GitHub CLI is optional and only used to open pull requests.
 */

/** `git -c` arguments that make github.com use Git Credential Manager, whatever helper the PM has set up. */
export const GCM_HELPER_ARGS = ['-c', 'credential.https://github.com.helper=', '-c', 'credential.https://github.com.helper=manager'];

const QUIET_ENV: NodeJS.ProcessEnv = { ...process.env, GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', LANG: 'C' };
const GH_ENV: NodeJS.ProcessEnv = { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' };

let authCache: { at: number; status: GitHubAuthStatus } | undefined;

/** Where PM Hub keeps the PM's choice when GCM holds more than one GitHub account. */
let preferredAccount: () => string | undefined = () => undefined;
export function configureGitHub(opts: { preferredAccount: () => string | undefined }): void {
  preferredAccount = opts.preferredAccount;
  authCache = undefined;
}

let ghInstalledCache: boolean | undefined;
/** The GitHub CLI is optional: PM Hub only uses it to open pull requests. */
export async function ghInstalled(): Promise<boolean> {
  if (ghInstalledCache !== undefined) return ghInstalledCache;
  const r = await run('gh', ['--version'], { env: GH_ENV, timeoutMs: 10_000 });
  ghInstalledCache = r.code === 0;
  return ghInstalledCache;
}

let gcmInstalledCache: boolean | undefined;
export async function gcmInstalled(): Promise<boolean> {
  if (gcmInstalledCache) return true;
  const r = await run('git', ['credential-manager', '--version'], { env: QUIET_ENV, timeoutMs: 20_000 });
  gcmInstalledCache = r.code === 0;
  return gcmInstalledCache;
}

/** GitHub accounts Git Credential Manager has signed in: `git credential-manager github list` prints one per line. */
export async function gcmAccounts(): Promise<string[]> {
  const r = await run('git', ['credential-manager', 'github', 'list'], { env: QUIET_ENV, timeoutMs: 20_000 });
  if (r.code !== 0) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9-]+$/.test(s));
}

/** The account PM Hub uses: the PM's choice, else git's configured github.com username, else the first one. */
export function chooseAccount(accounts: string[], preferred?: string, configured?: string): string | undefined {
  const find = (name?: string) => (name ? accounts.find((a) => a.toLowerCase() === name.toLowerCase()) : undefined);
  return find(preferred) ?? find(configured) ?? accounts[0];
}

async function currentAccount(): Promise<{ account?: string; accounts: string[] }> {
  const accounts = await gcmAccounts();
  const configured = (await run('git', ['config', '--get', 'credential.https://github.com.username'], { env: QUIET_ENV, timeoutMs: 10_000 })).stdout.trim();
  return { account: chooseAccount(accounts, preferredAccount(), configured || undefined), accounts };
}

/** Parse the key=value lines `git credential fill` prints. */
export function parseCredential(text: string): { username?: string; password?: string } {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return { username: out.username, password: out.password };
}

/** The GitHub token GCM holds for an account, without ever showing a sign-in window. */
export async function githubCredential(account?: string): Promise<{ username: string; token: string } | undefined> {
  const user = account ?? (await currentAccount()).account;
  if (!user) return undefined;
  const r = await run('git', [...GCM_HELPER_ARGS, 'credential', 'fill'], {
    env: QUIET_ENV,
    input: ['protocol=https', 'host=github.com', `username=${user}`, '', ''].join('\n'),
    timeoutMs: 30_000,
  });
  if (r.code !== 0) return undefined;
  const c = parseCredential(r.stdout);
  return c.password ? { username: c.username ?? user, token: c.password } : undefined;
}

export interface GitHubApiResult<T> {
  status: number;
  data?: T;
}

/** Call the GitHub REST API with the PM's own sign-in. Status 0 means not signed in or offline. */
export async function githubApi<T = unknown>(pathAndQuery: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<GitHubApiResult<T>> {
  const token = init.token ?? (await githubCredential())?.token;
  if (!token) return { status: 0 };
  try {
    const res = await fetch(`https://api.github.com/${pathAndQuery.replace(/^\//, '')}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'pm-hub',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => undefined)) as T | undefined;
    return { status: res.status, data };
  } catch {
    return { status: 0 };
  }
}

export async function githubAuthStatus(force = false): Promise<GitHubAuthStatus> {
  if (!force && authCache && Date.now() - authCache.at < 60_000) return authCache.status;
  const gh = await ghInstalled();
  let status: GitHubAuthStatus;
  if (!(await gcmInstalled())) {
    status = {
      ok: false,
      ghInstalled: gh,
      via: 'none',
      detail: "Git Credential Manager isn't installed, so PM Hub can't sign you in to GitHub. Paste the PM Hub install line again: it adds it.",
    };
  } else {
    const { account, accounts } = await currentAccount();
    const cred = account ? await githubCredential(account) : undefined;
    if (!account || !cred) {
      status = { ok: false, ghInstalled: gh, via: 'none', accounts, detail: 'Not signed in to GitHub yet.' };
    } else {
      const me = await githubApi<{ login?: string }>('user', { token: cred.token });
      if (me.status === 200 && me.data?.login) {
        status = { ok: true, ghInstalled: gh, via: 'git-credential-manager', user: me.data.login, account, accounts, detail: `Signed in to GitHub as ${me.data.login}.` };
      } else if (me.status === 401) {
        status = { ok: false, ghInstalled: gh, via: 'none', account, accounts, expired: true, detail: `Your GitHub sign-in for ${account} has expired. Sign in again.` };
      } else {
        // Offline or GitHub is slow: trust the stored sign-in, git will say if it's wrong.
        status = { ok: true, ghInstalled: gh, via: 'git-credential-manager', user: account, account, accounts, detail: `Signed in to GitHub as ${account}.` };
      }
    }
  }
  authCache = { at: Date.now(), status };
  return status;
}

/**
 * Extra `git -c` arguments for every git command: github.com always uses Git Credential Manager,
 * with the chosen account, so GCM never stops to ask which account to use.
 */
export async function gitCredentialArgs(): Promise<string[]> {
  const s = await githubAuthStatus();
  return s.account ? [...GCM_HELPER_ARGS, '-c', `credential.https://github.com.username=${s.account}`] : GCM_HELPER_ARGS;
}

// ---------------- sign in ----------------

let login: DeviceLogin = { state: 'idle' };
let loginProc: ChildProcess | undefined;

export function deviceLoginState(): DeviceLogin {
  return login;
}

/**
 * Sign in with Git Credential Manager: it opens GitHub in the browser, the PM clicks Authorize,
 * and GCM keeps the sign-in in the system's credential store (Windows Credential Manager or the macOS keychain).
 */
export async function startDeviceLogin(): Promise<DeviceLogin> {
  if (!(await gcmInstalled())) {
    login = { state: 'error', message: "Git Credential Manager isn't installed. Paste the PM Hub install line again: it adds it." };
    return login;
  }
  if (loginProc && login.state === 'waiting') return login;
  const before = await githubAuthStatus(true);
  const args = ['credential-manager', 'github', 'login', '--browser'];
  if (before.expired && before.account) args.push('--username', before.account, '--force');
  login = {
    state: 'waiting',
    message: 'GitHub is opening in your browser. Click Authorize there, then come back: PM Hub notices automatically.',
  };
  const child = spawn('git', args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  loginProc = child;
  let output = '';
  child.stdout?.on('data', (d: Buffer) => (output += d.toString('utf8')));
  child.stderr?.on('data', (d: Buffer) => (output += d.toString('utf8')));
  child.on('error', (e) => {
    loginProc = undefined;
    login = { state: 'error', message: `Couldn't start GitHub sign-in: ${e.message}` };
  });
  child.on('close', async (code) => {
    if (loginProc !== child) return;
    loginProc = undefined;
    authCache = undefined;
    const s = await githubAuthStatus(true);
    if (code === 0 && s.ok) login = { state: 'done', message: s.user ? `Signed in as ${s.user}.` : 'Signed in to GitHub.' };
    else if (login.state === 'waiting') {
      const why = output.trim().split(/\r?\n/).pop();
      login = { state: 'error', message: `GitHub sign-in did not finish${why ? `: ${why}` : ''}. Try again.` };
    }
  });
  return login;
}

export function cancelDeviceLogin(): void {
  const p = loginProc;
  loginProc = undefined;
  p?.kill();
  login = { state: 'idle' };
}

// ---------------- pull requests (optional, needs the GitHub CLI) ----------------

/** gh runs with the PM's GCM sign-in, so it never needs its own `gh auth login`. */
async function ghEnv(): Promise<NodeJS.ProcessEnv> {
  const cred = await githubCredential();
  return cred ? { ...GH_ENV, GH_TOKEN: cred.token } : GH_ENV;
}

export async function findOpenPullRequest(cwd: string, head: string): Promise<string | undefined> {
  if (!(await ghInstalled())) return undefined;
  const r = await run('gh', ['pr', 'list', '--head', head, '--state', 'open', '--json', 'url', '--jq', '.[0].url'], {
    cwd,
    env: await ghEnv(),
    timeoutMs: 30_000,
  });
  const url = r.stdout.trim();
  return r.code === 0 && url ? url : undefined;
}

export async function createPullRequest(
  cwd: string,
  opts: { base: string; head: string; title: string; body: string; repoUrl: string },
): Promise<{ ok: boolean; url?: string; error?: string }> {
  if (!(await ghInstalled())) {
    return {
      ok: false,
      error: `opening pull requests needs the GitHub CLI. Open it on GitHub instead: ${opts.repoUrl}/compare/${encodeURIComponent(opts.base)}...${encodeURIComponent(opts.head)}?expand=1`,
    };
  }
  const existing = await findOpenPullRequest(cwd, opts.head);
  if (existing) return { ok: true, url: existing };
  const r = await run('gh', ['pr', 'create', '--base', opts.base, '--head', opts.head, '--title', opts.title, '--body', opts.body], {
    cwd,
    env: await ghEnv(),
    timeoutMs: 60_000,
  });
  if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim() };
  const url = /(https:\/\/github\.com\/\S+\/pull\/\d+)/.exec(r.stdout)?.[1];
  return { ok: true, url };
}

/**
 * Whether GitHub protects a branch (so a direct push would be rejected). Undefined when we can't
 * tell (not signed in, no access, offline, or not a GitHub repo); callers then assume it isn't.
 */
export async function branchProtected(owner: string, repo: string, branch: string): Promise<boolean | undefined> {
  const r = await githubApi<{ protected?: boolean }>(`repos/${owner}/${repo}/branches/${encodeURIComponent(branch)}`);
  return r.status === 200 && typeof r.data?.protected === 'boolean' ? r.data.protected : undefined;
}

export async function ghUserLogin(): Promise<string | undefined> {
  const s = await githubAuthStatus();
  return s.user;
}
