/**
 * Sync rules between a project's Drive (the PM's drafts) and GitHub. Pure functions only, so they can be unit
 * tested; the GitHub calls live in github.ts and the Drive access in workspace.ts.
 *
 * Model: the Drive holds a working copy of the repo's pm/ folder plus a "base" manifest, the git blob SHA of every
 * pm/ file at the commit the drafts started from. A file is "not pushed" when its current SHA differs from base.
 */
import { createHash } from "node:crypto";

/** path -> git blob sha */
export type FileShas = Record<string, string>;

export interface BaseManifest {
  owner: string;
  repo: string;
  /** Branch the drafts were pulled from and push to by default. */
  branch: string;
  /** Commit the drafts are based on; null for an empty repo (no commits yet). */
  commit: string | null;
  files: FileShas;
  pulledAt: string;
  /** Set after "push to a branch and open a pull request": those drafts wait in the PR until it merges. */
  pendingPr?: { url: string; branch: string; paths: string[]; at: string };
}

export type ChangeStatus = "added" | "modified" | "deleted";
export interface Change {
  path: string;
  status: ChangeStatus;
  /** sha in base (absent for added) */
  baseSha?: string;
  /** sha in the Drive (absent for deleted) */
  localSha?: string;
}

/** The SHA git gives a blob with this content ("blob <size>\0<bytes>"). */
export function gitBlobSha(content: Uint8Array | string): string {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** Drafts not yet on GitHub, sorted by path. */
export function diffDrafts(base: FileShas, local: FileShas): Change[] {
  const out: Change[] = [];
  for (const [path, sha] of Object.entries(local)) {
    const b = base[path];
    if (b === undefined) out.push({ path, status: "added", localSha: sha });
    else if (b !== sha) out.push({ path, status: "modified", baseSha: b, localSha: sha });
  }
  for (const [path, sha] of Object.entries(base)) {
    if (local[path] === undefined) out.push({ path, status: "deleted", baseSha: sha });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export interface PushPlan {
  /** True when GitHub moved since the drafts' base commit and the push goes on top of the new head. */
  rebased: boolean;
  /** Paths changed both here and on GitHub (differently). Nothing is pushed while this is non-empty. */
  conflicts: string[];
}

/**
 * Decide whether the drafts can go on top of the remote head. `remote` is the pm/ file map at the current remote
 * head. A draft conflicts when the remote copy of that path is neither the base version nor already identical to
 * the draft.
 */
export function planPush(base: BaseManifest, remoteCommit: string | null, remote: FileShas, changes: Change[]): PushPlan {
  if (remoteCommit === base.commit) return { rebased: false, conflicts: [] };
  const conflicts = changes
    .filter((c) => {
      const r = remote[c.path];
      if (r === c.baseSha) return false; // untouched on GitHub
      if (r === c.localSha) return false; // GitHub already has exactly this
      return true;
    })
    .map((c) => c.path);
  return { rebased: true, conflicts };
}

export type PullAction =
  | { path: string; action: "write"; sha: string } // take GitHub's version
  | { path: string; action: "delete" } // deleted on GitHub, untouched here
  | { path: string; action: "keep-local-conflict"; remoteSha?: string }; // both changed: keep the draft, warn

/**
 * Plan "Pull latest": bring GitHub's pm/ changes into the Drive without losing drafts.
 * - untouched here: take GitHub's version (or delete it)
 * - changed here and on GitHub differently: keep the draft and report a conflict
 */
export function planPull(base: FileShas, local: FileShas, remote: FileShas): PullAction[] {
  const paths = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  const out: PullAction[] = [];
  for (const path of [...paths].sort()) {
    const b = base[path];
    const l = local[path];
    const r = remote[path];
    if (r === b) continue; // nothing new on GitHub for this path
    if (l === r) continue; // already identical
    const localUntouched = l === b;
    if (localUntouched) {
      out.push(r === undefined ? { path, action: "delete" } : { path, action: "write", sha: r });
    } else {
      out.push({ path, action: "keep-local-conflict", remoteSha: r });
    }
  }
  return out;
}

/** "pm/..." paths only, which is all PM Hub ever reads from or writes to GitHub. */
export function onlyPm(files: FileShas): FileShas {
  return Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("pm/")));
}

/** Short summary line for the header pill. */
export function pillText(changeCount: number): string {
  if (changeCount === 0) return "Up to date";
  return `${changeCount} change${changeCount === 1 ? "" : "s"} not pushed`;
}

export const COMMIT_SYSTEM = `You write git commit messages for a project manager's reference files.
Output only the commit message: a subject line under 70 characters in the imperative ("Add kickoff meeting notes and SOW"), then a blank line, then 1-4 short bullet lines naming what was added or changed. No code fences, no quotes, no sign-off.`;

export function fallbackCommitMessage(changes: Pick<Change, "path" | "status">[]): string {
  const added = changes.filter((c) => c.status === "added").length;
  const removed = changes.filter((c) => c.status === "deleted").length;
  const changed = changes.length - added - removed;
  const parts = [
    added ? `add ${added} reference${added === 1 ? "" : "s"}` : "",
    changed ? `update ${changed} file${changed === 1 ? "" : "s"}` : "",
    removed ? `remove ${removed} file${removed === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const subject = parts.length ? `PM references: ${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}` : "Update PM references";
  return `${subject}\n\n${changes.slice(0, 8).map((c) => `- ${c.path}`).join("\n")}`;
}

/** Append the "added by <name> via PM Hub" line exactly once. */
export function withSignature(message: string, who: string): string {
  const sig = `added by ${who.trim() || "a PM"} via PM Hub`;
  const body = message.trim().replace(/\n*added by .* via PM Hub\s*$/i, "");
  return `${body || "Update PM references"}\n\n${sig}`;
}

/** Branch name for the "push to a branch and open a PR" option: pm-hub/<github-login>. */
export function prBranchName(login: string): string {
  const clean = login.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "user";
  return `pm-hub/${clean}`;
}

/** Plain-English explanation for a conflict, shown in the Sync panel. */
export function conflictMessage(paths: string[]): string {
  const list = paths.slice(0, 5).join(", ") + (paths.length > 5 ? ` and ${paths.length - 5} more` : "");
  return `Someone changed ${paths.length === 1 ? "this file" : "these files"} on GitHub after you started: ${list}. Click "Pull latest" to bring in their version of everything else; your drafts are kept. Then either discard your copy of ${paths.length === 1 ? "it" : "them"} to take theirs, or push again to replace theirs with yours.`;
}

/** Text files we can show a line diff for. */
export function isTextPath(path: string): boolean {
  return /\.(md|markdown|txt|csv|tsv|json|ya?ml|html?|xml|eml|ics|vtt|srt|log)$/i.test(path);
}
