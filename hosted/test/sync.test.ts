import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  conflictMessage,
  diffDrafts,
  fallbackCommitMessage,
  gitBlobSha,
  pillText,
  planPull,
  planPush,
  prBranchName,
  withSignature,
  type BaseManifest,
  type FileShas,
} from "../agent/lib/pm/sync";
import { discard, ensureInitialized, fileDiff, pull, push, status, type GitHubLike } from "../agent/lib/pm/service";
import { MemoryWorkspace } from "../agent/lib/pm/workspace";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array | null | undefined) => (b ? new TextDecoder().decode(b) : null);

describe("sync rules", () => {
  it("hashes blobs exactly like git", () => {
    expect(gitBlobSha("")).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
    expect(gitBlobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    let gitSays = "";
    try {
      gitSays = execFileSync("git", ["hash-object", "--stdin"], { input: "PM Hub ✓\n" }).toString().trim();
    } catch {
      return; // git not installed
    }
    expect(gitBlobSha("PM Hub ✓\n")).toBe(gitSays);
  });

  it("lists drafts against the base", () => {
    const base = { "pm/a.md": "1", "pm/b.md": "2", "pm/c.md": "3" };
    const local = { "pm/a.md": "1", "pm/b.md": "2x", "pm/d.md": "4" };
    expect(diffDrafts(base, local)).toEqual([
      { path: "pm/b.md", status: "modified", baseSha: "2", localSha: "2x" },
      { path: "pm/c.md", status: "deleted", baseSha: "3" },
      { path: "pm/d.md", status: "added", localSha: "4" },
    ]);
    expect(diffDrafts(base, base)).toEqual([]);
  });

  it("rebases onto a moved remote unless the same file changed", () => {
    const base: BaseManifest = { owner: "o", repo: "r", branch: "main", commit: "c1", files: { "pm/a.md": "1", "pm/b.md": "2" }, pulledAt: "" };
    const changes = diffDrafts(base.files, { "pm/a.md": "1x", "pm/b.md": "2", "pm/new.md": "9" });
    expect(planPush(base, "c1", base.files, changes)).toEqual({ rebased: false, conflicts: [] });
    // someone else changed b.md only: fine
    expect(planPush(base, "c2", { "pm/a.md": "1", "pm/b.md": "2y" }, changes)).toEqual({ rebased: true, conflicts: [] });
    // someone changed a.md too: conflict
    expect(planPush(base, "c2", { "pm/a.md": "1z", "pm/b.md": "2" }, changes).conflicts).toEqual(["pm/a.md"]);
    // someone already pushed the very same content: no conflict
    expect(planPush(base, "c2", { "pm/a.md": "1x", "pm/b.md": "2" }, changes).conflicts).toEqual([]);
    // someone added the same new path with other content: conflict
    expect(planPush(base, "c2", { ...base.files, "pm/new.md": "8" }, changes).conflicts).toEqual(["pm/new.md"]);
  });

  it("plans a pull that never loses drafts", () => {
    const base = { "pm/a.md": "1", "pm/b.md": "2", "pm/c.md": "3", "pm/d.md": "4" };
    const local = { "pm/a.md": "1", "pm/b.md": "2x", "pm/c.md": "3", "pm/d.md": "4", "pm/mine.md": "m" };
    const remote = { "pm/a.md": "1r", "pm/b.md": "2r", "pm/d.md": "4", "pm/theirs.md": "t" };
    expect(planPull(base, local, remote)).toEqual([
      { path: "pm/a.md", action: "write", sha: "1r" },
      { path: "pm/b.md", action: "keep-local-conflict", remoteSha: "2r" },
      { path: "pm/c.md", action: "delete" },
      { path: "pm/theirs.md", action: "write", sha: "t" },
    ]);
  });

  it("signs commit messages once and has a fallback", () => {
    const m = withSignature("Add kickoff notes", "Harsh");
    expect(m).toBe("Add kickoff notes\n\nadded by Harsh via PM Hub");
    expect(withSignature(m, "Harsh")).toBe(m);
    expect(fallbackCommitMessage([{ path: "pm/a.md", status: "added" }, { path: "pm/INDEX.md", status: "modified" }])).toMatch(
      /^PM references: add 1 reference and update 1 file/,
    );
  });

  it("names things plainly", () => {
    expect(pillText(0)).toBe("Up to date");
    expect(pillText(1)).toBe("1 change not pushed");
    expect(pillText(3)).toBe("3 changes not pushed");
    expect(prBranchName("HTandel25")).toBe("pm-hub/htandel25");
    expect(conflictMessage(["pm/a.md"])).toMatch(/Pull latest/);
  });
});

/** In-memory GitHub with commits, trees and branches: enough to exercise push, pull and conflicts. */
class FakeGitHub implements GitHubLike {
  blobs = new Map<string, Uint8Array>();
  commits = new Map<string, { files: Record<string, string>; parents: string[]; message: string }>();
  branches = new Map<string, string>();
  trees = new Map<string, Record<string, string>>();
  prs: { head: string; base: string; title: string; html_url: string; number: number }[] = [];
  n = 0;
  constructor(readonly empty = false) {
    if (!empty) this.commitFiles("main", { "pm/INDEX.md": "# PM reference index\n", "src/app.ts": "code" }, "init");
  }
  putBlob(bytes: Uint8Array) {
    const sha = gitBlobSha(bytes);
    this.blobs.set(sha, bytes);
    return sha;
  }
  commitFiles(branch: string, files: Record<string, string>, message: string) {
    const parent = this.branches.get(branch);
    const prev = parent ? this.commits.get(parent)!.files : {};
    const next = { ...prev };
    for (const [p, c] of Object.entries(files)) {
      if (c === null) delete next[p];
      else next[p] = this.putBlob(enc(c));
    }
    const sha = `commit${++this.n}`;
    this.commits.set(sha, { files: next, parents: parent ? [parent] : [], message });
    this.branches.set(branch, sha);
    return sha;
  }
  file(branch: string, p: string) {
    const files = this.commits.get(this.branches.get(branch)!)!.files;
    return dec(this.blobs.get(files[p]));
  }
  async repo() {
    return { owner: "o", repo: "r", defaultBranch: "main", private: true, canPush: true, htmlUrl: "https://github.com/o/r" };
  }
  async branchHead(_o: string, _r: string, branch: string) {
    return this.branches.get(branch) ?? null;
  }
  async pmFiles(_o: string, _r: string, commit: string | null): Promise<FileShas> {
    if (!commit) return {};
    return Object.fromEntries(Object.entries(this.commits.get(commit)!.files).filter(([p]) => p.startsWith("pm/")));
  }
  async blob(_o: string, _r: string, sha: string) {
    return this.blobs.get(sha)!;
  }
  async commitTree(_o: string, _r: string, commit: string) {
    const t = `tree-of-${commit}`;
    this.trees.set(t, this.commits.get(commit)!.files);
    return t;
  }
  async createBlob(_o: string, _r: string, bytes: Uint8Array) {
    return this.putBlob(bytes);
  }
  async createTree(_o: string, _r: string, baseTree: string | null, entries: { path: string; sha: string | null }[]) {
    const files = { ...(baseTree ? this.trees.get(baseTree)! : {}) };
    for (const e of entries) {
      if (e.sha === null) delete files[e.path];
      else files[e.path] = e.sha;
    }
    const t = `tree${++this.n}`;
    this.trees.set(t, files);
    return t;
  }
  async createCommit(_o: string, _r: string, message: string, tree: string, parents: string[]) {
    const sha = `commit${++this.n}`;
    this.commits.set(sha, { files: this.trees.get(tree)!, parents, message });
    return { sha, html_url: `https://github.com/o/r/commit/${sha}` };
  }
  async setBranch(_o: string, _r: string, branch: string, sha: string, exists: boolean) {
    const cur = this.branches.get(branch);
    if (exists !== Boolean(cur)) throw new Error(`ref ${branch} exists=${Boolean(cur)}`);
    if (cur && !this.commits.get(sha)!.parents.includes(cur)) throw new Error("not a fast forward");
    this.branches.set(branch, sha);
  }
  async createFirstFile(_o: string, _r: string, path: string, bytes: Uint8Array, message: string, branch: string) {
    if (this.branches.size) throw new Error("repo not empty");
    const sha = `commit${++this.n}`;
    this.commits.set(sha, { files: { [path]: this.putBlob(bytes) }, parents: [], message });
    this.branches.set(branch, sha);
    return sha;
  }
  async findOpenPr(_o: string, _r: string, head: string, base: string) {
    return this.prs.find((p) => p.head === head && p.base === base) ?? null;
  }
  async openPr(_o: string, _r: string, head: string, base: string, title: string) {
    const pr = { head, base, title, html_url: `https://github.com/o/r/pull/${this.prs.length + 1}`, number: this.prs.length + 1 };
    this.prs.push(pr);
    return pr;
  }
}

describe("sync service", () => {
  async function setup(empty = false) {
    const gh = new FakeGitHub(empty);
    const ws = new MemoryWorkspace();
    await ensureInitialized(ws, gh, { owner: "o", repo: "r" });
    return { gh, ws };
  }

  it("loads pm/ only, shows drafts, pushes one commit as the user and is up to date after", async () => {
    const { gh, ws } = await setup();
    expect([...ws.files.keys()]).toEqual(["pm/INDEX.md"]);
    expect((await status(ws)).changes).toEqual([]);
    await ws.write("pm/hub-test/notes/a.md", "# A\n");
    await ws.write("pm/INDEX.md", "# PM reference index\n\nrow\n");
    const s = await status(ws);
    expect(s.changes.map((c) => `${c.status} ${c.path}`)).toEqual(["added pm/hub-test/notes/a.md", "modified pm/INDEX.md"]);
    const before = gh.branches.get("main")!;
    const r = await push(ws, gh, { message: "Add note A", addedBy: "Harsh" });
    expect(r.ok).toBe(true);
    const head = gh.branches.get("main")!;
    expect(gh.commits.get(head)!.parents).toEqual([before]); // exactly one new commit
    expect(gh.commits.get(head)!.message).toBe("Add note A\n\nadded by Harsh via PM Hub");
    expect(gh.file("main", "pm/hub-test/notes/a.md")).toBe("# A\n");
    expect(gh.file("main", "src/app.ts")).toBe("code"); // rest of the repo untouched
    expect((await status(ws)).changes).toEqual([]);
  });

  it("rebases drafts onto newer GitHub changes and brings theirs in", async () => {
    const { gh, ws } = await setup();
    gh.commitFiles("main", { "pm/theirs.md": "from a colleague\n" }, "colleague");
    await ws.write("pm/mine.md", "mine\n");
    const r = await push(ws, gh, { message: "Mine", addedBy: "Harsh" });
    expect(r.ok && r.rebased).toBe(true);
    expect(gh.file("main", "pm/theirs.md")).toBe("from a colleague\n");
    expect(gh.file("main", "pm/mine.md")).toBe("mine\n");
    expect(dec(ws.files.get("pm/theirs.md"))).toBe("from a colleague\n");
    expect((await status(ws)).changes).toEqual([]);
  });

  it("refuses to push over someone else's edit of the same file, then resolves via pull", async () => {
    const { gh, ws } = await setup();
    await ws.write("pm/INDEX.md", "my index\n");
    gh.commitFiles("main", { "pm/INDEX.md": "their index\n" }, "colleague");
    const headBefore = gh.branches.get("main");
    const r = await push(ws, gh, { message: "x", addedBy: "Harsh" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.conflicts).toEqual(["pm/INDEX.md"]);
    expect(gh.branches.get("main")).toBe(headBefore); // nothing pushed
    const p = await pull(ws, gh);
    expect(p.conflicts).toEqual(["pm/INDEX.md"]);
    expect(dec(ws.files.get("pm/INDEX.md"))).toBe("my index\n"); // draft kept
    // discard takes theirs
    expect(await discard(ws, gh, "pm/INDEX.md")).toMatch(/Restored/);
    expect(dec(ws.files.get("pm/INDEX.md"))).toBe("their index\n");
    expect((await status(ws)).changes).toEqual([]);
  });

  it("creates main with the first push to an empty repo", async () => {
    const { gh, ws } = await setup(true);
    expect((await ws.readBase())!.commit).toBeNull();
    await ws.write("pm/hub-test/a.md", "a\n");
    await ws.write("pm/hub-test/INDEX.md", "idx\n");
    const r = await push(ws, gh, { message: "First", addedBy: "Harsh" });
    expect(r.ok).toBe(true);
    expect(gh.file("main", "pm/hub-test/a.md")).toBe("a\n");
    expect(gh.file("main", "pm/hub-test/INDEX.md")).toBe("idx\n");
    expect((await status(ws)).changes).toEqual([]);
  });

  it("pushes to pm-hub/<login> and opens one pull request", async () => {
    const { gh, ws } = await setup();
    await ws.write("pm/a.md", "a\n");
    const r = await push(ws, gh, { message: "A", addedBy: "Harsh", viaPullRequest: { login: "htandel25" } });
    expect(r.ok && r.prUrl).toBe("https://github.com/o/r/pull/1");
    expect(gh.file("pm-hub/htandel25", "pm/a.md")).toBe("a\n");
    expect(gh.file("main", "pm/a.md")).toBeNull();
    expect((await ws.readBase())!.pendingPr?.paths).toEqual(["pm/a.md"]);
    await ws.write("pm/b.md", "b\n");
    const r2 = await push(ws, gh, { message: "B", addedBy: "Harsh", viaPullRequest: { login: "htandel25" } });
    expect(r2.ok && r2.prUrl).toBe("https://github.com/o/r/pull/1"); // same PR updated
    expect(gh.prs).toHaveLength(1);
    // PR merged on GitHub: pull clears the drafts and the pending PR
    gh.commitFiles("main", { "pm/a.md": "a\n", "pm/b.md": "b\n" }, "merge");
    await pull(ws, gh);
    expect((await status(ws)).changes).toEqual([]);
    expect((await ws.readBase())!.pendingPr).toBeUndefined();
  });

  it("removes a new draft on discard and shows both sides of a diff", async () => {
    const { gh, ws } = await setup();
    await ws.write("pm/new.md", "n\n");
    await ws.write("pm/INDEX.md", "changed\n");
    const d = await fileDiff(ws, gh, "pm/INDEX.md");
    expect([dec(d.before), dec(d.after), d.status]).toEqual(["# PM reference index\n", "changed\n", "modified"]);
    expect((await fileDiff(ws, gh, "pm/new.md")).before).toBeNull();
    expect(await discard(ws, gh, "pm/new.md")).toMatch(/Removed/);
    expect(ws.files.has("pm/new.md")).toBe(false);
    await expect(push(ws, gh, { message: "m", addedBy: "H", paths: ["pm/none.md"] })).resolves.toMatchObject({ ok: false });
  });
});
