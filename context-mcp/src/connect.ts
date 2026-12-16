import fs from 'node:fs';
import path from 'node:path';
import { run } from './core/server/exec.js';
import { cloneRepo, detectDefaultBranch, git, initialPushMode, isLightCopy, prepareClone, projectId } from './core/server/git.js';
import { branchProtected, configureGitHub, gcmAccounts, githubApi, githubCredential } from './core/server/github.js';
import { parseGitHubRepo, setPmRoot } from './core/server/pmPaths.js';
import { isRole, ROLE_NAMES, ROLES, type RoleName } from './folders.js';
import type { Project } from './core/shared/types.js';
import { cleanRoot, type Connector } from './state.js';

export const NO_GIT =
  "The Project Context connector needs Git on this computer to talk to GitHub, and it isn't installed. Open " +
  'https://htandel25.github.io/pm-reference-hub/ and run the one-line installer for your computer: it installs Git ' +
  'and the GitHub sign-in helper. Then fully quit and reopen Claude and try again.';

export async function gitInstalled(): Promise<boolean> {
  return (await run('git', ['--version'], { timeoutMs: 15_000 })).code === 0;
}

/** Use the chosen GitHub account for every git command (Git Credential Manager, no tokens in chat). */
export function useAccount(c: Connector): void {
  configureGitHub({ preferredAccount: () => c.account(c.state.projectId) });
}

/**
 * With several GitHub accounts signed in to Git Credential Manager, pick the first one that can see
 * the repo, without ever showing a window. Undefined: no account signed in yet (the first git network
 * step will open GitHub's sign-in in the browser) or none can see it.
 */
async function accountFor(c: Connector, id: string, owner: string, repo: string, wanted?: string): Promise<{ account?: string; tried: string[] }> {
  const accounts = await gcmAccounts();
  if (wanted) {
    const hit = accounts.find((a) => a.toLowerCase() === wanted.toLowerCase());
    return { account: hit ?? wanted, tried: accounts };
  }
  if (accounts.length <= 1) return { account: accounts[0], tried: accounts };
  const first = c.account(id);
  const order = [...accounts].sort((a, b) => Number(b.toLowerCase() === first?.toLowerCase()) - Number(a.toLowerCase() === first?.toLowerCase()));
  let unsure = false;
  for (const a of order) {
    const cred = await githubCredential(a);
    if (!cred) {
      unsure = true;
      continue;
    }
    const r = await githubApi(`repos/${owner}/${repo}`, { token: cred.token });
    if (r.status === 200) return { account: a, tried: accounts };
    if (![401, 403, 404].includes(r.status)) unsure = true; // offline or GitHub slow: no answer is not a "no"
  }
  // Only a clear "no" from every account means none can see it; otherwise let git try (and sign in if needed).
  return { account: unsure ? order[0] : undefined, tried: accounts };
}

interface Download {
  done: boolean;
  progress: string;
  result?: string;
  error?: string;
}
const downloads = new Map<string, Download>();

async function finishSetup(c: Connector, base: Omit<Project, 'defaultBranch' | 'pushMode' | 'addedAt'>, previous?: Project, fresh = false): Promise<Project> {
  setPmRoot(c.root(base.id));
  await prepareClone(base.path);
  // A copy made for another context root only has that folder checked out: add this one.
  // A new copy gets exactly this root (the clone may have read another project's root meanwhile); a copy
  // made for another root keeps it and adds this one.
  if (await isLightCopy(base.path)) {
    await git(base.path, ['sparse-checkout', fresh ? 'set' : 'add', ...(fresh ? ['--cone'] : []), c.root(base.id)], { network: true, timeoutMs: 30 * 60_000 });
  }
  const found = await detectDefaultBranch(base.path);
  const protectedBranch = found.empty ? undefined : await branchProtected(base.owner, base.repo, found.branch);
  const project: Project = {
    ...base,
    defaultBranch: found.branch,
    pushMode: initialPushMode({ empty: found.empty, protectedBranch, previous: previous?.pushMode }),
    addedAt: previous?.addedAt ?? new Date().toISOString(),
  };
  await c.store.saveProject(project);
  return project;
}

async function originMatches(repoPath: string, owner: string, repo: string): Promise<boolean> {
  const r = await git(repoPath, ['remote', 'get-url', 'origin']);
  const p = parseGitHubRepo(r.stdout.trim());
  return Boolean(p && p.owner.toLowerCase() === owner.toLowerCase() && p.repo.toLowerCase() === repo.toLowerCase());
}

function countFiles(dir: string, limit = 10_000): number {
  let n = 0;
  const walk = (d: string) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (n >= limit) return;
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n++;
    }
  };
  walk(dir);
  return n;
}

export const ASK_ROLE = `Ask the person what their role on the project is, then call pc_connect again with role: ${ROLE_NAMES.map((r) => `${r} (${ROLES[r].label})`).join(', ')}.`;

export function describeProject(c: Connector, p: Project): string {
  const root = c.root(p.id);
  const files = countFiles(path.join(p.path, root));
  const role = c.role(p.id);
  const account = c.account(p.id);
  return [
    `Connected to ${p.owner}/${p.repo} (${p.url}).`,
    `Local copy: ${p.path}`,
    `Project context folder: ${root}/ (${files} file${files === 1 ? '' : 's'}). Nothing outside it is ever written or pushed.`,
    `GitHub branch: ${p.defaultBranch}; pushes ${p.pushMode === 'pull-request' ? `go to a branch with a pull request (${p.defaultBranch} is protected)` : `go straight to ${p.defaultBranch}`}.`,
    role ? `Role: ${role} (${ROLES[role].label}); can add to ${ROLES[role].writes.map((f) => `${f}/`).join(', ')}. Everyone can read everything.` : `No role yet, so nothing can be added. ${ASK_ROLE}`,
    account ? `GitHub account: ${account}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Connect a project: reuse this connector's copy if it is already on this computer, or
 * download a light copy (history without file contents, only the context root and the top-level files checked out).
 * A big download carries on in the background; calling again reports progress.
 */
export async function connect(c: Connector, repoUrl: string, opts: { root?: string; role?: string; account?: string; waitMs?: number } = {}): Promise<string> {
  const parsed = parseGitHubRepo(repoUrl);
  if (!parsed) throw new Error(`"${repoUrl}" isn't a GitHub repo link. It should look like https://github.com/owner/repo.`);
  if (!(await gitInstalled())) return NO_GIT;
  const { owner, repo } = parsed;
  const id = projectId(owner, repo);
  const url = `https://github.com/${owner}/${repo}`;
  if (opts.role !== undefined) {
    const role = opts.role.trim().toLowerCase().replace(/\s+/g, '-');
    if (!isRole(role)) return `"${opts.role}" isn't one of the roles. ${ASK_ROLE}`;
    c.state.roles[id] = role as RoleName;
  }
  if (opts.root !== undefined) c.state.roots[id] = cleanRoot(opts.root);
  setPmRoot(c.root(id));

  const pending = downloads.get(id);
  if (pending && !pending.done) return `Still downloading ${owner}/${repo} (${pending.progress}). Ask again in a minute.`;
  if (pending?.done) {
    downloads.delete(id);
    if (pending.error) return pending.error;
  }

  const who = await accountFor(c, id, owner, repo, opts.account);
  if (!who.account && who.tried.length > 1) {
    return `None of the GitHub accounts signed in on this computer (${who.tried.join(', ')}) can see ${owner}/${repo}. Check the link, or ask the repo owner to add your account.`;
  }
  if (who.account) c.state.accounts[id] = who.account;
  c.state.projectId = id;
  await c.save();
  useAccount(c);

  const known = c.store.getProject(id);
  const candidates = [known?.path, path.join(c.store.projectsDir(), id)].filter((p): p is string => Boolean(p));
  for (const p of candidates) {
    if (fs.existsSync(path.join(p, '.git')) && (await originMatches(p, owner, repo))) {
      const project = await finishSetup(c, { id, owner, repo, url, path: p }, known);
      return `${describeProject(c, project)}\n(Reused the copy already on this computer.)`;
    }
  }

  const dest = path.join(c.store.projectsDir(), id);
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    return `There is already a folder at ${dest} that isn't a copy of ${owner}/${repo}. Move or rename it, then connect again.`;
  }
  const d: Download = { done: false, progress: 'starting' };
  downloads.set(id, d);
  // While this call waits, it holds the connector's queue, so the setup runs straight away. Once it has
  // returned ("still downloading"), the setup queues behind other tool calls, which set their own roots.
  let callerWaiting = true;
  const job = (async () => {
    const r = await cloneRepo(`${url}.git`, dest, { onProgress: (line) => (d.progress = line) });
    if (!r.ok) {
      d.error = r.error.message;
      return;
    }
    const setup = () => finishSetup(c, { id, owner, repo, url, path: dest }, undefined, true);
    const project = callerWaiting ? await setup() : await c.serial(setup);
    d.result = `${describeProject(c, project)}\n(Downloaded a light copy: only ${c.root(id)}/ and the top-level files.)`;
  })()
    .catch((err) => {
      d.error = `Couldn't set up the project: ${(err as Error).message}`;
    })
    .finally(() => {
      d.done = true;
    });
  const waited = await Promise.race([job.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), opts.waitMs ?? 45_000))]);
  callerWaiting = false;
  if (!waited) {
    return `Downloading a light copy of ${owner}/${repo} (only ${c.root(id)}/ and the top-level files). This big repo takes a while; it carries on in the background (${d.progress}). Ask me again in a minute and I'll check whether it's ready. If a GitHub sign-in window opened in the browser, finish signing in there.`;
  }
  downloads.delete(id);
  return d.error ?? d.result ?? 'Connected.';
}
