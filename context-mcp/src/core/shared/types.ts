// Copied from app/src/shared/types.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs. Do not edit here.
// Types shared by the local server and the React UI.

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', hint: 'Most capable Opus' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', hint: 'Fast and smart, best for everyday filing' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', hint: 'Quickest and cheapest' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', hint: 'Most capable model, slower and pricier' },
] as const;
export type ModelId = (typeof MODELS)[number]['id'];
export const DEFAULT_MODEL: ModelId = 'claude-sonnet-5-5';

export const EFFORTS = [
  { id: 'low', label: 'Low', hint: 'Quick answers' },
  { id: 'medium', label: 'Medium', hint: 'Balanced' },
  { id: 'high', label: 'High', hint: 'Thinks harder' },
  { id: 'xhigh', label: 'Extra high', hint: 'For tricky sorting and long documents' },
  { id: 'max', label: 'Max', hint: 'Slowest, most thorough' },
] as const;
export type Effort = (typeof EFFORTS)[number]['id'];
export const DEFAULT_EFFORT: Effort = 'medium';

export type PushMode = 'direct' | 'pull-request';

export interface Project {
  id: string; // "owner__repo"
  owner: string;
  repo: string;
  url: string; // https://github.com/owner/repo
  path: string; // local clone
  defaultBranch: string;
  pushMode: PushMode;
  addedAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  mime: string;
  /** Path relative to the repo, inside the git-ignored inbox (.pm-hub/inbox/...). */
  stagedPath: string;
}

export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; label: string; input: unknown; result?: string; isError?: boolean; done: boolean };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: string;
  /** User messages: the typed text. */
  text?: string;
  attachments?: Attachment[];
  /** Assistant messages: streamed blocks. */
  blocks?: ChatBlock[];
  model?: string;
  effort?: Effort;
  error?: string;
  stopped?: boolean;
}

export interface ConversationSummary {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation extends ConversationSummary {
  sessionId?: string;
  messages: ChatMessage[];
}

/** Events the server streams to the UI (one JSON object per line). */
export type StreamEvent =
  | { type: 'start'; messageId: string }
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; name: string; label: string; input: unknown }
  | { type: 'tool_end'; id: string; label: string; result: string; isError: boolean }
  | { type: 'title'; title: string }
  | { type: 'error'; message: string; kind?: 'auth' | 'other' }
  | { type: 'done'; stopped?: boolean; costUsd?: number };

export type ChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'conflicted';

export interface FileChange {
  path: string;
  from?: string;
  kind: ChangeKind;
  staged: boolean;
}

export interface UnpushedCommit {
  sha: string;
  subject: string;
  files: string[];
}

export interface SyncStatus {
  ok: boolean;
  branch: string | null;
  workBranch: string;
  defaultBranch: string;
  pushMode: PushMode;
  changes: FileChange[];
  unpushed: UnpushedCommit[];
  behind: number;
  hasUpstream: boolean;
  label: string;
  state: 'clean' | 'dirty' | 'behind' | 'unpublished' | 'error';
  lastFetch?: string;
  fetchError?: string;
  /** Changes outside pm/ that PM Hub will never commit. */
  otherChanges: number;
  rebaseInProgress: boolean;
  pullRequestUrl?: string;
  /** The GitHub repo has no branches yet. The first push creates the default branch; pull requests need it to exist. */
  remoteEmpty?: boolean;
  /** Opening pull requests needs the GitHub CLI; everything else works without it. */
  canOpenPullRequests?: boolean;
}

export interface SyncResult {
  ok: boolean;
  message: string;
  detail?: string;
  kind?: 'offline' | 'auth' | 'conflict' | 'rejected' | 'nothing' | 'other';
  pullRequestUrl?: string;
  commitUrl?: string;
}

export interface FilePreview {
  path: string;
  kind: ChangeKind;
  mode: 'diff' | 'text' | 'image' | 'binary';
  diff?: string;
  text?: string;
  dataUrl?: string;
  size?: number;
}

export interface ClaudeLogin {
  state: 'idle' | 'waiting' | 'done' | 'error';
  /** The sign-in page, in case the browser didn't open. */
  url?: string;
  message?: string;
}

export interface ClaudeAuthStatus {
  ok: boolean;
  /** Nobody is signed in to Claude on this computer and there's no API key: show "Sign in to Claude". */
  signedOut?: boolean;
  source?: 'api-key' | 'claude-login';
  detail: string;
  email?: string;
  organization?: string;
}

export interface GitHubAuthStatus {
  ok: boolean;
  /** The optional GitHub CLI, used only to open pull requests. */
  ghInstalled: boolean;
  user?: string;
  via?: 'git-credential-manager' | 'none';
  /** GitHub no longer accepts the stored sign-in. */
  expired?: boolean;
  /** The Git Credential Manager account PM Hub uses, and all the accounts it holds. */
  account?: string;
  accounts?: string[];
  detail: string;
}

export interface DeviceLogin {
  state: 'idle' | 'waiting' | 'done' | 'error';
  code?: string;
  url?: string;
  message?: string;
}

export interface PublicSettings {
  hasApiKey: boolean;
  apiKeyHint?: string;
  defaultModel: ModelId;
  defaultEffort: Effort;
  projectsDir: string;
  dataDir: string;
  theme: 'system' | 'light' | 'dark';
}
