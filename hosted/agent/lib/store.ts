/**
 * Per-user data (profile, projects, chats) kept as small private JSON documents in Vercel Blob.
 * Shared by the web app and the agent. Without BLOB_READ_WRITE_TOKEN (tests, local runs) it keeps data in memory.
 */
export type Effort = "low" | "medium" | "high" | "xhigh";

export interface Profile {
  /** GitHub numeric user id, as a string. */
  id: string;
  login: string;
  displayName: string;
  avatarUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  /** Push to pm-hub/<login> and open a pull request instead of pushing to the default branch. */
  pushViaPr: boolean;
  addedAt: string;
}

export interface Chat {
  id: string;
  userId: string;
  projectId: string;
  /** eve session id; set once the session exists. */
  sessionId?: string;
  title: string;
  model: string;
  effort: Effort;
  createdAt: string;
  updatedAt: string;
}

export interface SessionLink {
  userId: string;
  chatId: string;
  projectId: string;
}

export const MODELS = [
  { id: "anthropic/claude-opus-5.5", label: "Opus 5.5" },
  { id: "anthropic/claude-sonnet-5.5", label: "Sonnet 5.5" },
  { id: "anthropic/claude-haiku-5.5", label: "Haiku 5.5" },
  { id: "anthropic/claude-fable-5.2", label: "Fable 5.2" },
] as const;
export const DEFAULT_MODEL = "anthropic/claude-sonnet-5.5";
export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh"];
export const DEFAULT_EFFORT: Effort = "medium";

export function isModel(id: unknown): id is string {
  return MODELS.some((m) => m.id === id);
}
export function isEffort(e: unknown): e is Effort {
  return EFFORTS.includes(e as Effort);
}

interface Backend {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

const memory = new Map<string, string>();
const memoryBackend: Backend = {
  async get(k) {
    return memory.get(k) ?? null;
  },
  async put(k, v) {
    memory.set(k, v);
  },
  async del(k) {
    memory.delete(k);
  },
  async list(prefix) {
    return [...memory.keys()].filter((k) => k.startsWith(prefix));
  },
};

const blobBackend: Backend = {
  async get(key) {
    const { get } = await import("@vercel/blob");
    const r = await get(key, { access: "private", useCache: false });
    if (!r || !r.stream) return null;
    return new Response(r.stream).text();
  },
  async put(key, value) {
    const { put } = await import("@vercel/blob");
    await put(key, value, { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json", cacheControlMaxAge: 60 });
  },
  async del(key) {
    const { del } = await import("@vercel/blob");
    await del(key);
  },
  async list(prefix) {
    const { list } = await import("@vercel/blob");
    const out: string[] = [];
    let cursor: string | undefined;
    do {
      const r = await list({ prefix, cursor, limit: 1000 });
      out.push(...r.blobs.map((b) => b.pathname));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  },
};

function backend(): Backend {
  return process.env.BLOB_READ_WRITE_TOKEN ? blobBackend : memoryBackend;
}

async function getJson<T>(key: string): Promise<T | null> {
  try {
    const s = await backend().get(key);
    return s ? (JSON.parse(s) as T) : null;
  } catch (err) {
    if ((err as { name?: string }).name === "BlobNotFoundError") return null;
    throw err;
  }
}
const putJson = (key: string, value: unknown) => backend().put(key, JSON.stringify(value));

const safeId = (id: string) => {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid id.");
  return id;
};
const k = {
  profile: (uid: string) => `users/${safeId(uid)}/profile.json`,
  projects: (uid: string) => `users/${safeId(uid)}/projects.json`,
  chat: (uid: string, chatId: string) => `users/${safeId(uid)}/chats/${safeId(chatId)}.json`,
  chats: (uid: string) => `users/${safeId(uid)}/chats/`,
  session: (sid: string) => `sessions/${safeId(sid)}.json`,
};

export const store = {
  getProfile: (uid: string) => getJson<Profile>(k.profile(uid)),
  saveProfile: (p: Profile) => putJson(k.profile(p.id), p),

  async listProjects(uid: string): Promise<Project[]> {
    return (await getJson<Project[]>(k.projects(uid))) ?? [];
  },
  async saveProjects(uid: string, projects: Project[]) {
    await putJson(k.projects(uid), projects);
  },
  async getProject(uid: string, projectId: string): Promise<Project | null> {
    return (await this.listProjects(uid)).find((p) => p.id === projectId) ?? null;
  },

  getChat: (uid: string, chatId: string) => getJson<Chat>(k.chat(uid, chatId)),
  saveChat: (c: Chat) => putJson(k.chat(c.userId, c.id), c),
  async deleteChat(uid: string, chatId: string) {
    const c = await getJson<Chat>(k.chat(uid, chatId));
    await backend().del(k.chat(uid, chatId));
    if (c?.sessionId) await backend().del(k.session(c.sessionId));
  },
  async listChats(uid: string): Promise<Chat[]> {
    const keys = await backend().list(k.chats(uid));
    const chats = await Promise.all(keys.map((key) => getJson<Chat>(key)));
    return chats.filter((c): c is Chat => Boolean(c)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  linkSession: (sessionId: string, link: SessionLink) => putJson(k.session(sessionId), link),
  getSessionLink: (sessionId: string) => getJson<SessionLink>(k.session(sessionId)),
};

export function newId(prefix = ""): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return prefix + Buffer.from(bytes).toString("base64url");
}
