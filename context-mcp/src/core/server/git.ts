// Copied from app/src/server/git.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs (PM_ROOT made settable, see there). Do not edit here.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run, type RunResult } from './exec.js';
import { gitCredentialArgs, ghInstalled, ghUserLogin, createPullRequest, findOpenPullRequest } from './github.js';
import { parsePorcelainV2, changesUnder, summariseSync, chooseDefaultBranch, parseLsRemoteSymref, needsBranchRepair } from './gitStatus.js';
import { checkPmWrite, PM_ROOT } from './pmPaths.js';
import type { FilePreview, Project, PushMode, SyncResult, SyncStatus, UnpushedCommit } from '../shared/types.js';

export const INBOX_DIR = '.pm-hub';

const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0', // never hang waiting for a username on a hidden terminal
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C', // English messages, so errors can be explained in plain language
  LANG: 'C',
};

export async function git(cwd: string, args: string[], opts: { network?: boolean; timeoutMs?: number; onStderr?: (s: string) => void } = {}): Promise<RunResult> {
  // Always, not only for network commands: a light copy downloads files on demand during local commands too.
  const pre = await gitCredentialArgs();
  return run('git', [...pre, ...args], {
    cwd,
    env: GIT_ENV,
    timeoutMs: opts.timeoutMs ?? (opts.network ? 180_000 : 30_000),
    onStderr: opts.onStderr,
  });
}

// ---------------- plain-language errors ----------------

export interface ExplainedError {
  kind: NonNullable<SyncResult['kind']>;
  message: string;
}

/** Turn git's stderr into something a project manager can act on. */
export function explainGitError(stderr: string, context: 'push' | 'pull' | 'clone' | 'fetch' = 'push'): ExplainedError {
  const s = stderr;
  if (/Could not resolve host|Failed to connect|Couldn't connect|Connection timed out|Network is unreachable|Connection refused|unable to access.*(?:timed out|SSL)|Operation timed out|timed out after/i.test(s)) {
    return {
      kind: 'offline',
      message:
        "Can't reach GitHub right now. Check your internet connection (or VPN) and try again. Nothing is lost: your changes are saved on this computer.",
    };
  }
  if (/protected branch|GH006|GH013|pushes? (?:to this branch )?(?:is|are) not allowed|required status check/i.test(s)) {
    return {
      kind: 'rejected',
      message:
        "GitHub doesn't allow pushing straight to this branch (it's protected). Open Sync settings and switch this project to “Open a pull request”, then push again.",
    };
  }
  if (/Repository not found|not found|does not appear to be a git repository/i.test(s) && context === 'clone') {
    return {
      kind: 'auth',
      message:
        "GitHub says this repo doesn't exist or you can't see it. Check the link, and that the GitHub account you signed in with has access to it.",
    };
  }
  if (/Authentication failed|could not read Username|could not read Password|terminal prompts disabled|Invalid username or password|HTTP Basic: Access denied|returned error: 40[13]|Permission to .* denied|Repository not found|access denied/i.test(s)) {
    return {
      kind: 'auth',
      message:
        context === 'push'
          ? "GitHub didn't accept the push. Make sure you're signed in (Settings → GitHub) with an account that can write to this repo."
          : "GitHub didn't accept your sign-in. Sign in again from Settings → GitHub and check you can access this repo.",
    };
  }
  if (/CONFLICT|could not apply|Resolve all conflicts|needs merge|unmerged/i.test(s)) {
    const file = /CONFLICT \([^)]*\): (?:Merge conflict in )?(\S+)/.exec(s)?.[1];
    return {
      kind: 'conflict',
      message: `Someone changed ${file ? `“${file}”` : 'the same file'} on GitHub in a way that clashes with your change. PM Hub put everything back as it was, so nothing is lost. Choose “Keep my version and push” to overwrite just the clashing lines, or “Pull latest” and ask Claude to merge the two.`,
    };
  }
  if (/\[rejected\]|non-fast-forward|fetch first|Updates were rejected|failed to push some refs/i.test(s)) {
    return {
      kind: 'rejected',
      message: 'Someone pushed to GitHub at the same moment. Click “Push to GitHub” again: PM Hub will bring in their changes first.',
    };
  }
  if (/Your local changes .* would be overwritten|cannot pull with rebase: You have unstaged changes/i.test(s)) {
    return {
      kind: 'other',
      message: 'There are unsaved edits outside pm/ in this folder that block the update. Open the folder and undo them, or ask for help.',
    };
  }
  const last = s.trim().split('\n').filter(Boolean).slice(-2).join(' ');
  return { kind: 'other', message: `Git reported a problem: ${last || 'unknown error'}` };
}

// ---------------- clone & setup ----------------

/** Folder name for a project clone: "owner__repo". */
export function projectId(owner: string, repo: string): string {
  return `${owner}__${repo}`.replace(/[^A-Za-z0-9_.-]/g, '_');
}

/**
 * Download a project. By default this is a light copy: git history without file contents ("blobless"),
 * with only pm/ and the top-level files checked out ("sparse"). A multi-GB code repo then takes seconds,
 * and PM Hub never needs the rest because it only ever commits pm/. `full` downloads everything.
 */
export async function cloneRepo(
  url: string,
  dest: string,
  opts: { full?: boolean; onProgress?: (line: string) => void } = {},
): Promise<{ ok: true } | { ok: false; error: ExplainedError; raw: string }> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const onStderr = (chunk: string) => {
    const line = chunk.split(/[\r\n]+/).filter(Boolean).pop();
    if (line) opts.onProgress?.(line.trim());
  };
  const args = opts.full ? ['clone', '--progress', url, dest] : ['clone', '--progress', '--filter=blob:none', '--sparse', url, dest];
  const r = await git(path.dirname(dest), args, { network: true, timeoutMs: 60 * 60_000, onStderr });
  let failed = r.code !== 0 ? r : undefined;
  if (!failed && !opts.full) {
    opts.onProgress?.('Getting the pm/ folder…');
    const s = await git(dest, ['sparse-checkout', 'set', '--cone', PM_ROOT], { network: true, timeoutMs: 30 * 60_000, onStderr });
    if (s.code !== 0) failed = s;
  }
  if (failed) {
    await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
    return { ok: false, error: explainGitError(failed.stderr, 'clone'), raw: failed.stderr };
  }
  return { ok: true };
}

/** True when the clone only has pm/ and top-level files checked out. */
export async function isLightCopy(repoPath: string): Promise<boolean> {
  const r = await git(repoPath, ['config', '--get', 'core.sparseCheckout']);
  return r.stdout.trim() === 'true';
}

/** Branches this clone has seen on GitHub (refs/remotes/origin/*, without origin/HEAD). */
async function trackedBranches(repoPath: string): Promise<string[]> {
  const r = await git(repoPath, ['for-each-ref', '--format=%(refname:strip=3)', 'refs/remotes/origin']);
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && s !== 'HEAD');
}

/** True when GitHub had no branches at the last fetch: a brand-new, empty repo. */
export async function remoteIsEmpty(repoPath: string): Promise<boolean> {
  return (await trackedBranches(repoPath)).length === 0;
}

/**
 * Work out a project's default branch: ask GitHub (`git ls-remote --symref`), then fall back to
 * what the clone remembers. An empty repo has no branches, so we use "main" and the first push
 * creates it. Never returns the literal "HEAD".
 */
export async function detectDefaultBranch(repoPath: string): Promise<{ branch: string; empty: boolean }> {
  const ls = await git(repoPath, ['ls-remote', '--symref', 'origin'], { network: true, timeoutMs: 30_000 });
  const originHead = (await git(repoPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).stdout.trim().replace(/^origin\//, '');
  const local = (await git(repoPath, ['symbolic-ref', '--short', 'HEAD'])).stdout.trim();
  const found = chooseDefaultBranch({
    remote: ls.code === 0 ? parseLsRemoteSymref(ls.stdout) : undefined,
    originHead: originHead || undefined,
    trackedBranches: await trackedBranches(repoPath),
    localBranch: local || undefined,
  });
  if (found.empty) {
    // Point an unborn clone at the branch the first push will create.
    const hasCommits = (await git(repoPath, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0;
    if (!hasCommits && local !== found.branch) await git(repoPath, ['symbolic-ref', 'HEAD', `refs/heads/${found.branch}`]);
  } else if (await refExists(repoPath, `refs/remotes/origin/${found.branch}`)) {
    await git(repoPath, ['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${found.branch}`]);
  }
  return found;
}

/**
 * Pick the push mode for a newly added project: straight to the default branch, unless GitHub
 * says that branch is protected. An empty repo has no branch to open a pull request against.
 */
export function initialPushMode(info: { empty: boolean; protectedBranch?: boolean; previous?: PushMode }): PushMode {
  if (info.empty) return 'direct';
  if (info.protectedBranch === true) return 'pull-request';
  return info.previous ?? 'direct';
}

/**
 * Projects saved by older versions could have "HEAD" as their branch (from an empty repo).
 * Detect the real branch again; an empty repo also goes back to direct pushes, since a pull
 * request needs a base branch. Returns the updated project, or undefined when nothing changed.
 */
export async function repairProjectBranch(project: Project): Promise<Project | undefined> {
  if (!needsBranchRepair(project.defaultBranch) || !fs.existsSync(path.join(project.path, '.git'))) return undefined;
  const found = await detectDefaultBranch(project.path);
  return { ...project, defaultBranch: found.branch, pushMode: found.empty ? 'direct' : project.pushMode };
}

/**
 * Local-only repo setup (nothing here is committed):
 * - ignore PM Hub's inbox folder via .git/info/exclude
 * - merge INDEX.md files line by line ("union"), so two PMs adding references at once don't conflict
 */
export async function prepareClone(repoPath: string): Promise<void> {
  const infoDir = path.join(repoPath, '.git', 'info');
  await fsp.mkdir(infoDir, { recursive: true });
  const ensureLine = async (file: string, line: string) => {
    const p = path.join(infoDir, file);
    const cur = fs.existsSync(p) ? await fsp.readFile(p, 'utf8') : '';
    if (!cur.split(/\r?\n/).includes(line)) {
      await fsp.writeFile(p, `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${line}\n`);
    }
  };
  await ensureLine('exclude', `/${INBOX_DIR}/`);
  await ensureLine('attributes', `${PM_ROOT}/**/INDEX.md merge=union`);
  await ensureLine('attributes', `${PM_ROOT}/INDEX.md merge=union`);
  // Older PM Hub versions pointed this clone at the GitHub CLI. GitHub sign-in now goes through
  // Git Credential Manager (see GCM_HELPER_ARGS), so drop that clone-local setting.
  const helpers = (await git(repoPath, ['config', '--local', '--get-all', 'credential.https://github.com.helper'])).stdout;
  if (/gh auth git-credential/.test(helpers)) {
    await git(repoPath, ['config', '--local', '--unset-all', 'credential.https://github.com.helper']);
  }
}

// ---------------- who is the PM ----------------

let gitUserCache: string | undefined;
export async function gitUserName(repoPath?: string): Promise<string> {
  if (gitUserCache) return gitUserCache;
  const r = await git(repoPath ?? os.homedir(), ['config', 'user.name']);
  const name = r.stdout.trim() || (await ghUserLogin()) || os.userInfo().username || 'a PM';
  gitUserCache = name;
  return name;
}

/**
 * Branch used in pull-request mode: pm-hub/<github login or git name>. An empty repo has no base
 * branch to open a pull request against, so pushes go straight to the default branch until it exists.
 */
export async function workBranchFor(project: Project, remoteEmpty?: boolean): Promise<string> {
  if (project.pushMode !== 'pull-request') return project.defaultBranch;
  if (remoteEmpty ?? (await remoteIsEmpty(project.path))) return project.defaultBranch;
  const who = (await ghUserLogin()) || (await gitUserName(project.path));
  return `pm-hub/${who.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'pm'}`;
}

// ---------------- status ----------------

const lastFetch = new Map<string, { at: number; error?: string }>();

export async function fetchRemote(project: Project, force = false): Promise<{ at: number; error?: string }> {
  const prev = lastFetch.get(project.id);
  if (!force && prev && Date.now() - prev.at < 45_000) return prev;
  const r = await git(project.path, ['fetch', '--prune', 'origin'], { network: true, timeoutMs: 60_000 });
  const res = { at: Date.now(), error: r.code === 0 ? undefined : explainGitError(r.stderr, 'fetch').message };
  lastFetch.set(project.id, res);
  return res;
}

async function refExists(repoPath: string, ref: string): Promise<boolean> {
  return (await git(repoPath, ['rev-parse', '--verify', '--quiet', ref])).code === 0;
}

function rebaseInProgress(repoPath: string): boolean {
  const g = path.join(repoPath, '.git');
  return fs.existsSync(path.join(g, 'rebase-merge')) || fs.existsSync(path.join(g, 'rebase-apply'));
}

/** The remote ref our unpushed commits are compared with. */
async function compareBase(project: Project, workBranch: string): Promise<string> {
  if (project.pushMode === 'pull-request' && (await refExists(project.path, `origin/${workBranch}`))) return `origin/${workBranch}`;
  return `origin/${project.defaultBranch}`;
}

export async function syncStatus(project: Project, opts: { fetch?: boolean; forceFetch?: boolean } = {}): Promise<SyncStatus> {
  const fetched = opts.fetch ? await fetchRemote(project, opts.forceFetch) : lastFetch.get(project.id);
  const remoteEmpty = await remoteIsEmpty(project.path);
  const workBranch = await workBranchFor(project, remoteEmpty);
  const st = await git(project.path, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  if (st.code !== 0) {
    return {
      ok: false,
      branch: null,
      workBranch,
      defaultBranch: project.defaultBranch,
      pushMode: project.pushMode,
      changes: [],
      unpushed: [],
      behind: 0,
      hasUpstream: false,
      label: 'Folder problem',
      state: 'error',
      otherChanges: 0,
      rebaseInProgress: false,
      fetchError: st.stderr.trim(),
    };
  }
  const parsed = parsePorcelainV2(st.stdout);
  const pmChanges = changesUnder(parsed.changes, `${PM_ROOT}/`);
  const otherChanges = parsed.changes.length - pmChanges.length;

  const base = await compareBase(project, workBranch);
  const hasBase = await refExists(project.path, base);
  let unpushed: UnpushedCommit[] = [];
  let behind = 0;
  // An empty GitHub repo has nothing to compare with: every local commit is still to be pushed.
  const hasCommits = (await git(project.path, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0;
  const range = hasBase ? `${base}..HEAD` : remoteEmpty && hasCommits ? 'HEAD' : undefined;
  if (range) {
    const log = await git(project.path, ['log', range, '--format=%x1e%H%x1f%s', '--name-only', '--no-renames']);
    unpushed = log.stdout
      .split('\x1e')
      .filter((c) => c.trim())
      .map((chunk) => {
        const [head, ...rest] = chunk.split('\n');
        const [sha, subject] = head.split('\x1f');
        return { sha, subject, files: rest.map((f) => f.trim()).filter(Boolean) };
      });
  }
  if (hasBase) {
    const b = await git(project.path, ['rev-list', '--count', `HEAD..origin/${project.defaultBranch}`]);
    behind = Number(b.stdout.trim()) || 0;
  }
  const unpushedFiles = new Set(unpushed.flatMap((c) => c.files));
  for (const c of pmChanges) unpushedFiles.delete(c.path);
  const summary = summariseSync({
    changes: pmChanges.length,
    unpushed: unpushedFiles.size || (unpushed.length ? unpushed.length : 0),
    behind,
    hasUpstream: hasBase,
    remoteEmpty,
  });
  let pullRequestUrl: string | undefined;
  if (project.pushMode === 'pull-request' && !remoteEmpty && (await refExists(project.path, `origin/${workBranch}`))) {
    pullRequestUrl = await findOpenPullRequest(project.path, workBranch).catch(() => undefined);
  }
  return {
    ok: true,
    branch: parsed.branch,
    workBranch,
    defaultBranch: project.defaultBranch,
    pushMode: project.pushMode,
    changes: pmChanges,
    unpushed,
    behind,
    hasUpstream: hasBase,
    label: summary.label,
    state: summary.state,
    lastFetch: fetched ? new Date(fetched.at).toISOString() : undefined,
    fetchError: fetched?.error,
    otherChanges,
    rebaseInProgress: rebaseInProgress(project.path),
    pullRequestUrl,
    canOpenPullRequests: await ghInstalled(),
    remoteEmpty,
  };
}

// ---------------- preview / discard ----------------

const TEXT_EXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|html?|xml|eml|ics|log|rtf|svg)$/i;
const IMAGE_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function assertPmPath(project: Project, rel: string): string {
  const g = checkPmWrite(project.path, rel);
  if (!g.allowed) throw new Error(g.reason);
  return g.relative!;
}

export async function previewFile(project: Project, rel: string, opts: { preferText?: boolean } = {}): Promise<FilePreview> {
  const relative = assertPmPath(project, rel);
  const abs = path.join(project.path, relative);
  const status = await syncStatus(project);
  const change = status.changes.find((c) => c.path === relative);
  const inCommits = status.unpushed.some((c) => c.files.includes(relative));
  const kind = change?.kind ?? (inCommits ? 'modified' : 'modified');
  const exists = fs.existsSync(abs);
  const ext = path.extname(relative).toLowerCase();
  const size = exists ? fs.statSync(abs).size : undefined;

  if (IMAGE_EXT[ext] && exists && (size ?? 0) < 8 * 1024 * 1024) {
    const data = await fsp.readFile(abs);
    return { path: relative, kind, mode: 'image', size, dataUrl: `data:${IMAGE_EXT[ext]};base64,${data.toString('base64')}` };
  }
  const tracked = (await git(project.path, ['ls-files', '--error-unmatch', '--', relative])).code === 0;
  const looksText = TEXT_EXT.test(relative);
  if (looksText && (tracked || inCommits || !exists) && !(opts.preferText && exists)) {
    const base = await compareBase(project, status.workBranch);
    const against = (await refExists(project.path, base)) ? base : 'HEAD';
    const d = await git(project.path, ['diff', '--no-color', '--no-ext-diff', against, '--', relative]);
    if (d.stdout.trim()) return { path: relative, kind, mode: 'diff', diff: d.stdout.slice(0, 200_000), size };
  }
  if (looksText && exists) {
    const text = await fsp.readFile(abs, 'utf8');
    return { path: relative, kind, mode: 'text', text: text.slice(0, 200_000), size };
  }
  return { path: relative, kind, mode: 'binary', size };
}

/** Throw away the PM's local change to one file under pm/ (restores it from the last commit, or deletes a new file). */
export async function discardFile(project: Project, rel: string): Promise<SyncResult> {
  const relative = assertPmPath(project, rel);
  const tracked = (await git(project.path, ['cat-file', '-e', `HEAD:${relative}`])).code === 0;
  if (tracked) {
    const r = await git(project.path, ['restore', '--source=HEAD', '--staged', '--worktree', '--', relative]);
    if (r.code !== 0) return { ok: false, kind: 'other', message: explainGitError(r.stderr).message };
  } else {
    await git(project.path, ['rm', '--cached', '--quiet', '--ignore-unmatch', '--', relative]);
    await fsp.rm(path.join(project.path, relative), { force: true });
    // tidy now-empty folders up to pm/
    let dir = path.dirname(path.join(project.path, relative));
    const pmAbs = path.join(project.path, PM_ROOT);
    while (dir.length > pmAbs.length && dir.startsWith(pmAbs)) {
      try {
        await fsp.rmdir(dir);
      } catch {
        break;
      }
      dir = path.dirname(dir);
    }
  }
  return { ok: true, message: `Discarded your change to ${relative}.` };
}

// ---------------- pull / push ----------------

const locks = new Map<string, Promise<unknown>>();
/** One git operation per project at a time. */
export function withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(projectId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(projectId, next);
  return next;
}

async function abortRebaseIfAny(repoPath: string): Promise<void> {
  if (rebaseInProgress(repoPath)) await git(repoPath, ['rebase', '--abort']);
}

async function rebaseOnto(project: Project, strategyOurs: boolean): Promise<SyncResult | null> {
  const args = ['pull', '--rebase', '--autostash', '--no-edit'];
  if (strategyOurs) args.push('-X', 'theirs'); // during a rebase "theirs" = the PM's own commits being replayed
  args.push('origin', project.defaultBranch);
  const r = await git(project.path, args, { network: true });
  if (r.code !== 0) {
    await abortRebaseIfAny(project.path);
    const e = explainGitError(r.stderr + r.stdout, 'pull');
    return { ok: false, kind: e.kind, message: e.message, detail: (r.stderr + r.stdout).trim().slice(-2000) };
  }
  return null;
}

export const EMPTY_REPO_PULL_NOTE = 'This repo is empty on GitHub, so there is nothing to pull yet.';

export async function pullLatest(project: Project): Promise<SyncResult> {
  return withProjectLock(project.id, async () => {
    const fetched = await fetchRemote(project, true);
    if (fetched.error) return { ok: false, kind: 'offline', message: fetched.error };
    if (await remoteIsEmpty(project.path)) return { ok: true, kind: 'nothing', message: EMPTY_REPO_PULL_NOTE };
    const before = (await git(project.path, ['rev-parse', 'HEAD'])).stdout.trim();
    const fail = await rebaseOnto(project, false);
    if (fail) return fail;
    const after = (await git(project.path, ['rev-parse', 'HEAD'])).stdout.trim();
    return { ok: true, message: before === after ? 'Already up to date with GitHub.' : 'Pulled the latest changes from GitHub.' };
  });
}

/**
 * First push to an empty GitHub repo: there's no branch to rebase onto or to open a pull request
 * against, so the commits go straight to the default branch, which this push creates.
 */
async function pushFirstBranch(project: Project): Promise<SyncResult> {
  const repo = project.path;
  const branch = project.defaultBranch;
  if ((await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code !== 0) {
    return { ok: true, kind: 'nothing', message: 'Nothing to push yet. File something in pm/ first.' };
  }
  const cur = (await git(repo, ['symbolic-ref', '--short', 'HEAD'])).stdout.trim();
  if (cur !== branch) {
    // e.g. an older version switched to a pm-hub/<user> branch; carry its commits over to the default branch
    const co = await git(repo, ['checkout', '-B', branch]);
    if (co.code !== 0) return { ok: false, kind: 'other', message: explainGitError(co.stderr).message, detail: co.stderr.trim() };
  }
  const p = await git(repo, ['push', '-u', 'origin', `HEAD:refs/heads/${branch}`], { network: true });
  if (p.code !== 0) {
    const e = explainGitError(p.stderr, 'push');
    return { ok: false, kind: e.kind, message: e.message, detail: p.stderr.trim().slice(-2000) };
  }
  lastFetch.delete(project.id);
  await fetchRemote(project, true);
  await git(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${branch}`]);
  const sha = (await git(repo, ['rev-parse', 'HEAD'])).stdout.trim();
  return { ok: true, message: `Created the ${branch} branch on GitHub with your pm folder.`, commitUrl: `${project.url}/commit/${sha}` };
}

/** Stage only pm/, commit, pull --rebase, push. Nothing outside pm/ is ever staged. */
export async function pushToGitHub(project: Project, message: string, opts: { keepMine?: boolean } = {}): Promise<SyncResult> {
  return withProjectLock(project.id, async () => {
    const repo = project.path;
    if (rebaseInProgress(repo)) await abortRebaseIfAny(repo);
    const msg = message.trim();

    // 1. commit pm/ changes (if any)
    const add = await git(repo, ['add', '-A', '--', `${PM_ROOT}/`]);
    if (add.code !== 0 && !/did not match any files/.test(add.stderr)) {
      return { ok: false, kind: 'other', message: explainGitError(add.stderr).message };
    }
    const staged = await git(repo, ['diff', '--cached', '--name-only', '-z', '--', `${PM_ROOT}/`]);
    if (staged.stdout.replace(/\0/g, '').trim()) {
      if (!msg) return { ok: false, kind: 'other', message: 'Add a commit message first.' };
      const identity: string[] = [];
      if (!(await git(repo, ['config', 'user.name'])).stdout.trim()) identity.push('-c', `user.name=${await gitUserName(repo)}`);
      if (!(await git(repo, ['config', 'user.email'])).stdout.trim()) {
        const login = (await ghUserLogin()) || 'pm-hub';
        identity.push('-c', `user.email=${login}@users.noreply.github.com`);
      }
      const c = await git(repo, [...identity, 'commit', '--quiet', '-m', msg, '--only', '--', `${PM_ROOT}/`]);
      if (c.code !== 0) return { ok: false, kind: 'other', message: explainGitError(c.stderr + c.stdout).message, detail: c.stderr };
    }

    const fetched = await fetchRemote(project, true);
    if (fetched.error) return { ok: false, kind: 'offline', message: fetched.error };

    if (await remoteIsEmpty(repo)) return pushFirstBranch(project);

    const workBranch = await workBranchFor(project, false);
    const base = await compareBase(project, workBranch);
    const ahead = Number((await git(repo, ['rev-list', '--count', `${base}..HEAD`])).stdout.trim()) || 0;
    if (ahead === 0 && project.pushMode === 'direct') {
      return { ok: true, kind: 'nothing', message: 'Nothing to push: GitHub already has everything.' };
    }

    if (project.pushMode === 'pull-request') {
      const cur = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
      if (cur !== workBranch) {
        const co = await git(repo, ['checkout', '-B', workBranch]);
        if (co.code !== 0) return { ok: false, kind: 'other', message: explainGitError(co.stderr).message };
        // keep the local default branch identical to GitHub's
        await git(repo, ['branch', '-f', project.defaultBranch, `origin/${project.defaultBranch}`]);
      }
    }

    // 2. bring in what's new on GitHub, then 3. push (retry once if someone pushed in between)
    for (let attempt = 0; attempt < 2; attempt++) {
      const fail = await rebaseOnto(project, Boolean(opts.keepMine));
      if (fail) return fail;
      const target = project.pushMode === 'pull-request' ? workBranch : project.defaultBranch;
      const pushArgs =
        project.pushMode === 'pull-request'
          ? ['push', '--force-with-lease', '-u', 'origin', `HEAD:refs/heads/${target}`]
          : ['push', 'origin', `HEAD:refs/heads/${target}`];
      const p = await git(repo, pushArgs, { network: true });
      if (p.code === 0) {
        lastFetch.delete(project.id);
        await fetchRemote(project, true);
        const sha = (await git(repo, ['rev-parse', 'HEAD'])).stdout.trim();
        const commitUrl = `${project.url}/commit/${sha}`;
        if (project.pushMode === 'pull-request') {
          const firstSubject = (await git(repo, ['log', '-1', '--format=%s'])).stdout.trim();
          const pr = await createPullRequest(repo, {
            base: project.defaultBranch,
            head: target,
            repoUrl: project.url,
            title: firstSubject || 'PM references from PM Hub',
            body: `Added to \`${PM_ROOT}/\`. Review and merge when ready.`,
          });
          if (!pr.ok) {
            return { ok: true, message: `Pushed to the ${target} branch, but couldn't open the pull request: ${pr.error}`, commitUrl };
          }
          return { ok: true, message: 'Pushed and opened a pull request.', pullRequestUrl: pr.url, commitUrl };
        }
        return { ok: true, message: `Pushed to GitHub (${target}).`, commitUrl };
      }
      const e = explainGitError(p.stderr, 'push');
      if (e.kind !== 'rejected' || attempt === 1 || /protected/i.test(e.message)) {
        return { ok: false, kind: e.kind, message: e.message, detail: p.stderr.trim().slice(-2000) };
      }
      await fetchRemote(project, true);
    }
    return { ok: false, kind: 'rejected', message: 'GitHub kept rejecting the push. Try again in a minute.' };
  });
}

/** Files changed under pm/ with a short excerpt of each text file, for drafting the commit message. */
export async function describeChangesForCommit(project: Project): Promise<{ files: string[]; excerpt: string }> {
  const st = await syncStatus(project);
  const files = st.changes.map((c) => `${c.kind}: ${c.path}`);
  let excerpt = '';
  for (const c of st.changes.slice(0, 12)) {
    if (c.kind === 'deleted' || !/\.(md|txt)$/i.test(c.path)) continue;
    try {
      const t = await fsp.readFile(path.join(project.path, c.path), 'utf8');
      excerpt += `\n--- ${c.path}\n${t.slice(0, 1200)}\n`;
    } catch {
      /* ignore */
    }
    if (excerpt.length > 8000) break;
  }
  return { files, excerpt };
}
