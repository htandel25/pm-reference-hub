/** Minimal GitHub REST client for PM Hub's sync, acting as the signed-in user with their token. */
import type { FileShas } from "./sync";

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface RepoInfo {
  owner: string;
  repo: string;
  defaultBranch: string;
  private: boolean;
  canPush: boolean;
  htmlUrl: string;
}

export class GitHub {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async request<T>(method: string, path: string, body?: unknown, okStatuses: number[] = []): Promise<T> {
    const res = await this.fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "pm-hub",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok && !okStatuses.includes(res.status)) {
      let msg = res.statusText;
      try {
        msg = ((await res.json()) as { message?: string }).message ?? msg;
      } catch {
        /* keep statusText */
      }
      throw new GitHubError(res.status, friendly(res.status, msg));
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async user(): Promise<{ login: string; id: number; name: string | null; email: string | null; avatar_url: string }> {
    return this.request("GET", "/user");
  }

  async repo(owner: string, repo: string): Promise<RepoInfo> {
    const r = await this.request<{
      default_branch: string;
      private: boolean;
      html_url: string;
      permissions?: { push?: boolean };
      owner: { login: string };
      name: string;
    }>("GET", `/repos/${owner}/${repo}`);
    return {
      owner: r.owner.login,
      repo: r.name,
      defaultBranch: r.default_branch || "main",
      private: r.private,
      canPush: Boolean(r.permissions?.push),
      htmlUrl: r.html_url,
    };
  }

  /** Head commit of a branch, or null when the branch (or the whole repo) has no commits yet. */
  async branchHead(owner: string, repo: string, branch: string): Promise<string | null> {
    try {
      const r = await this.request<{ object: { sha: string } }>("GET", `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      return r.object.sha;
    } catch (err) {
      if (err instanceof GitHubError && (err.status === 404 || err.status === 409)) return null;
      throw err;
    }
  }

  async commitTree(owner: string, repo: string, commit: string): Promise<string> {
    const c = await this.request<{ tree: { sha: string } }>("GET", `/repos/${owner}/${repo}/git/commits/${commit}`);
    return c.tree.sha;
  }

  /** Every blob under pm/ at a commit: path -> sha. */
  async pmFiles(owner: string, repo: string, commit: string | null): Promise<FileShas> {
    if (!commit) return {};
    const rootTree = await this.commitTree(owner, repo, commit);
    const root = await this.request<{ tree: { path: string; type: string; sha: string }[] }>("GET", `/repos/${owner}/${repo}/git/trees/${rootTree}`);
    const pm = root.tree.find((t) => t.path === "pm" && t.type === "tree");
    if (!pm) return {};
    const sub = await this.request<{ tree: { path: string; type: string; sha: string; mode: string }[]; truncated: boolean }>(
      "GET",
      `/repos/${owner}/${repo}/git/trees/${pm.sha}?recursive=1`,
    );
    if (sub.truncated) throw new GitHubError(413, "The pm/ folder on GitHub is too large to sync in one go.");
    const out: FileShas = {};
    for (const t of sub.tree) if (t.type === "blob" && t.mode !== "120000") out[`pm/${t.path}`] = t.sha;
    return out;
  }

  async blob(owner: string, repo: string, sha: string): Promise<Uint8Array> {
    const b = await this.request<{ content: string; encoding: string }>("GET", `/repos/${owner}/${repo}/git/blobs/${sha}`);
    return new Uint8Array(Buffer.from(b.content, b.encoding === "base64" ? "base64" : "utf8"));
  }

  async createBlob(owner: string, repo: string, bytes: Uint8Array): Promise<string> {
    const r = await this.request<{ sha: string }>("POST", `/repos/${owner}/${repo}/git/blobs`, {
      content: Buffer.from(bytes).toString("base64"),
      encoding: "base64",
    });
    return r.sha;
  }

  async createTree(owner: string, repo: string, baseTree: string | null, entries: { path: string; sha: string | null }[]): Promise<string> {
    const r = await this.request<{ sha: string }>("POST", `/repos/${owner}/${repo}/git/trees`, {
      ...(baseTree ? { base_tree: baseTree } : {}),
      tree: entries.map((e) => ({ path: e.path, mode: "100644", type: "blob", sha: e.sha })),
    });
    return r.sha;
  }

  async createCommit(owner: string, repo: string, message: string, tree: string, parents: string[]): Promise<{ sha: string; html_url: string }> {
    return this.request("POST", `/repos/${owner}/${repo}/git/commits`, { message, tree, parents });
  }

  /** Move a branch to a commit (fast-forward only), creating the branch if it doesn't exist. */
  async setBranch(owner: string, repo: string, branch: string, sha: string, exists: boolean): Promise<void> {
    if (exists) {
      await this.request("PATCH", `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { sha, force: false });
    } else {
      await this.request("POST", `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha });
    }
  }

  /** First commit in an empty repo: the git data API refuses empty repos, the contents API creates the branch. */
  async createFirstFile(owner: string, repo: string, path: string, bytes: Uint8Array, message: string, branch: string): Promise<string> {
    const r = await this.request<{ commit: { sha: string } }>("PUT", `/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, {
      message,
      content: Buffer.from(bytes).toString("base64"),
      branch,
    });
    return r.commit.sha;
  }

  async findOpenPr(owner: string, repo: string, head: string, base: string): Promise<{ html_url: string; number: number } | null> {
    const prs = await this.request<{ html_url: string; number: number }[]>(
      "GET",
      `/repos/${owner}/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}&base=${encodeURIComponent(base)}`,
    );
    return prs[0] ?? null;
  }

  async openPr(owner: string, repo: string, head: string, base: string, title: string, body: string): Promise<{ html_url: string; number: number }> {
    return this.request("POST", `/repos/${owner}/${repo}/pulls`, { title, head, base, body });
  }
}

function friendly(status: number, msg: string): string {
  if (status === 401) return "GitHub didn't accept your sign-in. Sign out and sign in again.";
  if (status === 403 && /rate limit/i.test(msg)) return "GitHub is rate-limiting requests right now. Wait a minute and try again.";
  if (status === 403) return `GitHub refused this: ${msg}. You may not have write access to this repo.`;
  if (status === 404) return "GitHub couldn't find that repo or branch, or you don't have access to it.";
  if (status === 422 && /fast forward|Update is not a fast forward/i.test(msg)) return "GitHub moved on while pushing. Try Push again.";
  return `GitHub said: ${msg}`;
}
