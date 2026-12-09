/**
 * Sync service: status, pull, push, discard and diff for one project workspace. Used by the web app's API routes.
 * GitHub is reached as the signed-in user; the Drive through the Workspace interface.
 */
import type { GitHub } from "./github";
import {
  conflictMessage,
  diffDrafts,
  onlyPm,
  planPull,
  planPush,
  prBranchName,
  withSignature,
  type BaseManifest,
  type Change,
  type FileShas,
} from "./sync";
import type { Workspace } from "./workspace";

export type GitHubLike = Pick<
  GitHub,
  "repo" | "branchHead" | "pmFiles" | "blob" | "commitTree" | "createBlob" | "createTree" | "createCommit" | "setBranch" | "createFirstFile" | "findOpenPr" | "openPr"
>;

export interface ProjectRef {
  owner: string;
  repo: string;
}

export interface SyncStatus {
  branch: string;
  baseCommit: string | null;
  changes: Change[];
  initialized: boolean;
}

/** Status without calling GitHub: compares the Drive with the base manifest. */
export async function status(ws: Workspace): Promise<SyncStatus> {
  const base = await ws.readBase();
  const local = await ws.list();
  return {
    branch: base?.branch ?? "main",
    baseCommit: base?.commit ?? null,
    changes: diffDrafts(base?.files ?? {}, local),
    initialized: Boolean(base),
  };
}

/** First load of a project into its Drive: copy pm/ from the default branch. Keeps any drafts already there. */
export async function ensureInitialized(ws: Workspace, gh: GitHubLike, project: ProjectRef): Promise<BaseManifest> {
  const existing = await ws.readBase();
  if (existing) return existing;
  const info = await gh.repo(project.owner, project.repo);
  const fresh: BaseManifest = { owner: info.owner, repo: info.repo, branch: info.defaultBranch, commit: null, files: {}, pulledAt: new Date().toISOString() };
  await ws.writeBase(fresh);
  const r = await pull(ws, gh);
  return r.base;
}

export interface PullResult {
  base: BaseManifest;
  updated: string[];
  deleted: string[];
  conflicts: string[];
  message: string;
}

/** "Pull latest": bring GitHub's pm/ changes in, keeping drafts. */
export async function pull(ws: Workspace, gh: GitHubLike): Promise<PullResult> {
  const base = await ws.readBase();
  if (!base) throw new Error("This project hasn't been set up yet.");
  const head = await gh.branchHead(base.owner, base.repo, base.branch);
  const remote = onlyPm(await gh.pmFiles(base.owner, base.repo, head));
  const local = await ws.list();
  const actions = planPull(base.files, local, remote);
  const updated: string[] = [];
  const deleted: string[] = [];
  const conflicts: string[] = [];
  for (const a of actions) {
    if (a.action === "write") {
      await ws.write(a.path, await gh.blob(base.owner, base.repo, a.sha));
      updated.push(a.path);
    } else if (a.action === "delete") {
      await ws.remove(a.path);
      deleted.push(a.path);
    } else conflicts.push(a.path);
  }
  const stillPending = base.pendingPr?.paths.some((p) => local[p] !== remote[p]);
  const next: BaseManifest = { ...base, commit: head, files: remote, pulledAt: new Date().toISOString(), pendingPr: stillPending ? base.pendingPr : undefined };
  await ws.writeBase(next);
  const n = updated.length + deleted.length;
  const message =
    (n ? `Brought in ${n} change${n === 1 ? "" : "s"} from GitHub.` : "Already up to date with GitHub.") +
    (conflicts.length ? ` ${conflicts.length} file${conflicts.length === 1 ? " was" : "s were"} also changed on GitHub; your draft${conflicts.length === 1 ? " is" : "s are"} kept: ${conflicts.join(", ")}.` : "");
  return { base: next, updated, deleted, conflicts, message };
}

export interface PushOptions {
  message: string;
  /** Display name for the "added by <name> via PM Hub" line. */
  addedBy: string;
  /** Push to pm-hub/<login> and open a pull request instead of the default branch. */
  viaPullRequest?: { login: string };
  /** Only push these paths (default: every change). */
  paths?: string[];
}

export type PushResult =
  | { ok: true; commit: string; commitUrl: string; branch: string; pushed: string[]; rebased: boolean; prUrl?: string; message: string }
  | { ok: false; conflicts: string[]; message: string };

/** Push drafts as one commit made through the GitHub API (blobs, tree, commit, ref), as the signed-in user. */
export async function push(ws: Workspace, gh: GitHubLike, opts: PushOptions): Promise<PushResult> {
  const base = await ws.readBase();
  if (!base) throw new Error("This project hasn't been set up yet.");
  const local = await ws.list();
  let changes = diffDrafts(base.files, local);
  if (opts.paths?.length) {
    const want = new Set(opts.paths);
    changes = changes.filter((c) => want.has(c.path));
  }
  if (!changes.length) return { ok: false, conflicts: [], message: "Nothing to push: everything is up to date." };
  const { owner, repo } = base;
  const message = withSignature(opts.message, opts.addedBy);

  const targetBranch = opts.viaPullRequest ? prBranchName(opts.viaPullRequest.login) : base.branch;
  const defaultHead = await gh.branchHead(owner, repo, base.branch);

  // Empty repo: nothing to build on. The first file creates the branch; the rest go on top in a second commit.
  if (defaultHead === null && base.commit === null) {
    const writes = changes.filter((c) => c.status !== "deleted");
    if (!writes.length) return { ok: false, conflicts: [], message: "Nothing to push." };
    const [first, ...rest] = writes;
    const firstBytes = await mustRead(ws, first.path);
    let head = await gh.createFirstFile(owner, repo, first.path, firstBytes, message, base.branch);
    let commitUrl = `https://github.com/${owner}/${repo}/commit/${head}`;
    if (rest.length) {
      const c = await commitOnTop(ws, gh, owner, repo, head, rest, message);
      await gh.setBranch(owner, repo, base.branch, c.sha, true);
      head = c.sha;
      commitUrl = c.html_url;
    }
    await afterPush(ws, gh, base, head, base.branch);
    return { ok: true, commit: head, commitUrl, branch: base.branch, pushed: writes.map((c) => c.path), rebased: false, message: `Pushed ${writes.length} file${writes.length === 1 ? "" : "s"} to ${base.branch}. This was the repo's first commit.` };
  }

  // Did GitHub move since the drafts were based? Then rebase onto the new head, unless the same files changed.
  const remote = defaultHead === base.commit ? base.files : onlyPm(await gh.pmFiles(owner, repo, defaultHead));
  const plan = planPush(base, defaultHead, remote, changes);
  if (plan.conflicts.length) return { ok: false, conflicts: plan.conflicts, message: conflictMessage(plan.conflicts) };

  let parent = defaultHead!;
  let branchExists = true;
  if (opts.viaPullRequest) {
    const prHead = await gh.branchHead(owner, repo, targetBranch);
    branchExists = prHead !== null;
    // Stack on the existing PR branch only if it already contains the default branch head; otherwise start fresh.
    parent = prHead ?? defaultHead!;
    if (prHead) {
      const prFiles = onlyPm(await gh.pmFiles(owner, repo, prHead));
      const stale = changes.some((c) => prFiles[c.path] !== c.baseSha && prFiles[c.path] !== c.localSha);
      if (stale) return { ok: false, conflicts: [], message: `The branch ${targetBranch} already has different edits to these files. Merge or close its pull request on GitHub, then push again.` };
    }
  }
  const c = await commitOnTop(ws, gh, owner, repo, parent, changes, message);
  await gh.setBranch(owner, repo, targetBranch, c.sha, branchExists);

  let prUrl: string | undefined;
  if (opts.viaPullRequest) {
    const existing = await gh.findOpenPr(owner, repo, targetBranch, base.branch);
    prUrl = existing?.html_url ?? (await gh.openPr(owner, repo, targetBranch, base.branch, message.split("\n")[0], message)).html_url;
    // Drafts stay "not pushed" relative to the default branch until the PR merges; record what went where.
    await ws.writeBase({ ...base, pendingPr: { url: prUrl, branch: targetBranch, paths: changes.map((x) => x.path), at: new Date().toISOString() } });
    return {
      ok: true,
      commit: c.sha,
      commitUrl: c.html_url,
      branch: targetBranch,
      pushed: changes.map((x) => x.path),
      rebased: plan.rebased,
      prUrl,
      message: `Pushed ${changes.length} file${changes.length === 1 ? "" : "s"} to ${targetBranch} and ${existing ? "updated" : "opened"} a pull request.`,
    };
  }
  await afterPush(ws, gh, base, c.sha, base.branch);
  return {
    ok: true,
    commit: c.sha,
    commitUrl: c.html_url,
    branch: base.branch,
    pushed: changes.map((x) => x.path),
    rebased: plan.rebased,
    message: `Pushed ${changes.length} file${changes.length === 1 ? "" : "s"} to ${base.branch}.${plan.rebased ? " GitHub had newer changes; yours went on top of them, and theirs are now in your workspace too." : ""}`,
  };
}

async function mustRead(ws: Workspace, path: string): Promise<Uint8Array> {
  const b = await ws.read(path);
  if (!b) throw new Error(`Couldn't read ${path} from the workspace.`);
  return b;
}

async function commitOnTop(ws: Workspace, gh: GitHubLike, owner: string, repo: string, parent: string, changes: Change[], message: string) {
  const entries: { path: string; sha: string | null }[] = [];
  for (const ch of changes) {
    if (ch.status === "deleted") entries.push({ path: ch.path, sha: null });
    else entries.push({ path: ch.path, sha: await gh.createBlob(owner, repo, await mustRead(ws, ch.path)) });
  }
  const tree = await gh.createTree(owner, repo, await gh.commitTree(owner, repo, parent), entries);
  return gh.createCommit(owner, repo, message, tree, [parent]);
}

/** After a push to the default branch: the new head becomes the base, and anyone else's pm/ changes come in. */
async function afterPush(ws: Workspace, gh: GitHubLike, base: BaseManifest, head: string, branch: string) {
  const remote = onlyPm(await gh.pmFiles(base.owner, base.repo, head));
  const local = await ws.list();
  // Files that changed on GitHub but not here (someone else's work) are written into the Drive.
  for (const a of planPull(base.files, local, remote)) {
    if (a.action === "write") await ws.write(a.path, await gh.blob(base.owner, base.repo, a.sha));
    else if (a.action === "delete") await ws.remove(a.path);
  }
  await ws.writeBase({ ...base, branch, commit: head, files: remote, pulledAt: new Date().toISOString() });
}

/** Throw away the draft of one file: restore GitHub's version, or delete a file that only exists here. */
export async function discard(ws: Workspace, gh: GitHubLike, path: string): Promise<string> {
  const base = await ws.readBase();
  if (!base) throw new Error("This project hasn't been set up yet.");
  const sha = base.files[path];
  if (sha) {
    await ws.write(path, await gh.blob(base.owner, base.repo, sha));
    return `Restored ${path} to the version on GitHub.`;
  }
  await ws.remove(path);
  return `Removed the draft ${path}.`;
}

export interface FileDiff {
  path: string;
  status: Change["status"];
  before: Uint8Array | null;
  after: Uint8Array | null;
}

/** Both versions of a changed file, for the Sync panel's diff or preview. */
export async function fileDiff(ws: Workspace, gh: GitHubLike, path: string): Promise<FileDiff> {
  const base = await ws.readBase();
  if (!base) throw new Error("This project hasn't been set up yet.");
  const local: FileShas = await ws.list();
  const change = diffDrafts(base.files, local).find((c) => c.path === path);
  if (!change) throw new Error(`${path} has no unpushed changes.`);
  return {
    path,
    status: change.status,
    before: change.baseSha ? await gh.blob(base.owner, base.repo, change.baseSha) : null,
    after: change.localSha ? await ws.read(path) : null,
  };
}
