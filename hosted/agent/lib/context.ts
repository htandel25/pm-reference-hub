/**
 * Ties an eve session to the PM Hub chat, project and person it belongs to.
 * The web app creates every chat's session itself and records the link in the store, so a tool only needs ctx.session.id.
 */
import { DriveWorkspace, workspaceName, type Workspace } from "./pm/workspace";
import { store, type Chat, type Profile, type Project } from "./store";

export interface ChatContext {
  userId: string;
  chat: Chat;
  project: Project;
  profile: Profile | null;
  /** Name used in INDEX.md "Added by" and in commit messages. */
  addedBy: string;
}

const cache = new Map<string, { at: number; value: Promise<ChatContext> }>();
const TTL_MS = 15_000;

interface SessionLike {
  id: string;
  auth: { initiator: { principalId: string } | null; current: { principalId: string } | null };
}

/** Loads the chat behind a session. Throws in plain words when the session isn't a PM Hub chat or isn't the caller's. */
export function chatContext(session: SessionLike): Promise<ChatContext> {
  const hit = cache.get(session.id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value.then((c) => checkCaller(c, session));
  const value = load(session.id);
  cache.set(session.id, { at: Date.now(), value });
  value.catch(() => cache.delete(session.id));
  return value.then((c) => checkCaller(c, session));
}

function checkCaller(c: ChatContext, session: SessionLike): ChatContext {
  const caller = session.auth.current?.principalId ?? session.auth.initiator?.principalId;
  if (caller && caller !== c.userId) throw new Error("This chat belongs to someone else.");
  return c;
}

async function load(sessionId: string): Promise<ChatContext> {
  const link = await store.getSessionLink(sessionId);
  if (!link) throw new Error("This conversation isn't linked to a PM Hub project. Start a new chat from the sidebar.");
  const [chat, project, profile] = await Promise.all([
    store.getChat(link.userId, link.chatId),
    store.getProject(link.userId, link.projectId),
    store.getProfile(link.userId),
  ]);
  if (!chat || !project) throw new Error("The project for this chat was removed. Start a new chat from the sidebar.");
  return { userId: link.userId, chat, project, profile, addedBy: profile?.displayName || profile?.login || "a PM" };
}

const workspaces = new Map<string, Workspace>();
let override: ((c: ChatContext) => Workspace) | undefined;

/** The Drive-backed working copy for this person and project. */
export function workspaceFor(c: { userId: string; project: Pick<Project, "owner" | "repo"> }): Workspace {
  if (override) return override(c as ChatContext);
  const name = workspaceName(c.userId, c.project.owner, c.project.repo);
  let ws = workspaces.get(name);
  if (!ws) {
    ws = new DriveWorkspace(name);
    workspaces.set(name, ws);
  }
  return ws;
}

/** Tests swap in a MemoryWorkspace. */
export function setWorkspaceFactory(fn: ((c: ChatContext) => Workspace) | undefined) {
  override = fn;
  workspaces.clear();
}
