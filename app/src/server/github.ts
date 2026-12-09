import { spawn, type ChildProcess } from 'node:child_process';
import { run } from './exec.js';
import type { DeviceLogin, GitHubAuthStatus } from '../shared/types.js';

const GH_ENV = { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' };

let ghInstalledCache: boolean | undefined;
export async function ghInstalled(): Promise<boolean> {
  if (ghInstalledCache !== undefined) return ghInstalledCache;
  const r = await run('gh', ['--version'], { env: GH_ENV, timeoutMs: 10_000 });
  ghInstalledCache = r.code === 0;
  return ghInstalledCache;
}

let ghAuthCache: { at: number; status: GitHubAuthStatus } | undefined;

/** Parse `gh auth status` text for the active github.com account. */
export function parseGhAuthStatus(text: string): string | undefined {
  const hits = [...text.matchAll(/Logged in to github\.com (?:account|as) ([A-Za-z0-9-]+)/g)];
  if (!hits.length) return undefined;
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
    if (/Active account: true/.test(text.slice(hits[i].index, end))) return hits[i][1];
  }
  return hits[0][1];
}

async function gitCredentialManagerConfigured(): Promise<boolean> {
  const r = await run('git', ['config', '--get-all', 'credential.helper'], { timeoutMs: 10_000 });
  const r2 = await run('git', ['config', '--get-all', 'credential.https://github.com.helper'], { timeoutMs: 10_000 });
  return /manager/i.test(r.stdout + r2.stdout);
}

export async function githubAuthStatus(force = false): Promise<GitHubAuthStatus> {
  if (!force && ghAuthCache && Date.now() - ghAuthCache.at < 60_000) return ghAuthCache.status;
  const installed = await ghInstalled();
  let status: GitHubAuthStatus;
  if (installed) {
    const r = await run('gh', ['auth', 'status', '--hostname', 'github.com'], { env: GH_ENV, timeoutMs: 20_000 });
    const user = parseGhAuthStatus(r.stdout + '\n' + r.stderr);
    if (user) {
      status = { ok: true, ghInstalled: true, user, via: 'gh', detail: `Signed in to GitHub as ${user} (GitHub CLI).` };
    } else if (await gitCredentialManagerConfigured()) {
      status = {
        ok: true,
        ghInstalled: true,
        via: 'git-credential-manager',
        detail: 'Git Credential Manager will ask you to sign in to GitHub the first time it is needed.',
      };
    } else {
      status = { ok: false, ghInstalled: true, via: 'none', detail: 'Not signed in to GitHub yet.' };
    }
  } else if (await gitCredentialManagerConfigured()) {
    status = {
      ok: true,
      ghInstalled: false,
      via: 'git-credential-manager',
      detail: 'Git Credential Manager will ask you to sign in to GitHub the first time it is needed.',
    };
  } else {
    status = {
      ok: false,
      ghInstalled: false,
      via: 'none',
      detail: 'Install the GitHub CLI (https://cli.github.com) or Git for Windows (which includes Git Credential Manager), then sign in.',
    };
  }
  ghAuthCache = { at: Date.now(), status };
  return status;
}

/**
 * Extra `git -c` arguments so git uses the GitHub CLI's sign-in for github.com when the PM signed in with gh.
 * When gh isn't signed in we leave the PM's own credential helper (e.g. Git Credential Manager) alone.
 */
export async function gitCredentialArgs(): Promise<string[]> {
  const s = await githubAuthStatus();
  if (s.via !== 'gh') return [];
  return ['-c', 'credential.https://github.com.helper=', '-c', 'credential.https://github.com.helper=!gh auth git-credential'];
}

// ---------------- device-code sign in ----------------

let login: DeviceLogin = { state: 'idle' };
let loginProc: ChildProcess | undefined;

export function deviceLoginState(): DeviceLogin {
  return login;
}

/** Start `gh auth login --web`; the one-time code is shown in the UI and the PM approves it on github.com. */
export async function startDeviceLogin(): Promise<DeviceLogin> {
  if (!(await ghInstalled())) {
    login = {
      state: 'error',
      message: 'The GitHub CLI is not installed. Install it from https://cli.github.com, then try again.',
    };
    return login;
  }
  if (loginProc && login.state === 'waiting') return login;
  login = { state: 'waiting', message: 'Starting GitHub sign-in…' };
  const child = spawn(
    'gh',
    ['auth', 'login', '--web', '--hostname', 'github.com', '--git-protocol', 'https', '--scopes', 'repo'],
    { env: { ...GH_ENV, GH_PROMPT_DISABLED: '' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  loginProc = child;
  let output = '';
  const onData = (d: Buffer) => {
    output += d.toString('utf8');
    const code = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(output)?.[1];
    const url = /(https:\/\/github\.com\/login\/device)/.exec(output)?.[1];
    if (code) login = { state: 'waiting', code, url: url ?? 'https://github.com/login/device', message: 'Enter the code on GitHub to finish signing in.' };
    if (/Press Enter/i.test(output)) child.stdin.write('\n');
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('close', async (code) => {
    loginProc = undefined;
    ghAuthCache = undefined;
    if (code === 0) {
      const s = await githubAuthStatus(true);
      login = { state: 'done', message: s.user ? `Signed in as ${s.user}.` : 'Signed in to GitHub.' };
    } else if (login.state === 'waiting') {
      login = { state: 'error', message: 'GitHub sign-in did not finish. Try again.' };
    }
  });
  // Wait briefly so the first response usually already carries the code.
  for (let i = 0; i < 40 && !login.code && loginProc; i++) await new Promise((r) => setTimeout(r, 150));
  return login;
}

export function cancelDeviceLogin(): void {
  loginProc?.kill();
  loginProc = undefined;
  login = { state: 'idle' };
}

// ---------------- pull requests ----------------

export async function findOpenPullRequest(cwd: string, head: string): Promise<string | undefined> {
  const r = await run('gh', ['pr', 'list', '--head', head, '--state', 'open', '--json', 'url', '--jq', '.[0].url'], {
    cwd,
    env: GH_ENV,
    timeoutMs: 30_000,
  });
  const url = r.stdout.trim();
  return r.code === 0 && url ? url : undefined;
}

export async function createPullRequest(
  cwd: string,
  opts: { base: string; head: string; title: string; body: string },
): Promise<{ ok: boolean; url?: string; error?: string }> {
  const existing = await findOpenPullRequest(cwd, opts.head);
  if (existing) return { ok: true, url: existing };
  const r = await run('gh', ['pr', 'create', '--base', opts.base, '--head', opts.head, '--title', opts.title, '--body', opts.body], {
    cwd,
    env: GH_ENV,
    timeoutMs: 60_000,
  });
  if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim() };
  const url = /(https:\/\/github\.com\/\S+\/pull\/\d+)/.exec(r.stdout)?.[1];
  return { ok: true, url };
}

/**
 * Whether GitHub protects a branch (so a direct push would be rejected). Undefined when we can't
 * tell (no gh, no access, offline, or not a GitHub repo); callers then assume it isn't.
 */
export async function branchProtected(owner: string, repo: string, branch: string): Promise<boolean | undefined> {
  if (!(await ghInstalled())) return undefined;
  const r = await run('gh', ['api', `repos/${owner}/${repo}/branches/${encodeURIComponent(branch)}`, '--jq', '.protected'], {
    env: GH_ENV,
    timeoutMs: 20_000,
  });
  const out = r.stdout.trim();
  if (r.code !== 0 || (out !== 'true' && out !== 'false')) return undefined;
  return out === 'true';
}

export async function ghUserLogin(): Promise<string | undefined> {
  const s = await githubAuthStatus();
  return s.user;
}
