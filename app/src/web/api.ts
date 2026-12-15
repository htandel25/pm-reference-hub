import type {
  Attachment,
  ClaudeAuthStatus,
  ClaudeLogin,
  Conversation,
  ConversationSummary,
  DeviceLogin,
  FilePreview,
  GitHubAuthStatus,
  Project,
  PublicSettings,
  StreamEvent,
  SyncResult,
  SyncStatus,
} from '../shared/types';

async function j<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string; message?: string }).error || (body as { message?: string }).message || `Request failed (${res.status})`);
  return body as T;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** Read a newline-delimited JSON stream, calling onLine for every object. */
export async function readNdjson<T>(res: Response, onLine: (o: T) => void): Promise<void> {
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onLine(JSON.parse(line) as T);
    }
  }
  if (buf.trim()) onLine(JSON.parse(buf) as T);
}

const P = (id: string) => `/api/projects/${encodeURIComponent(id)}`;

export const api = {
  state: () => fetch('/api/state').then(j<{ settings: PublicSettings; projects: Project[]; gitUser: string }>),
  saveSettings: (patch: Record<string, unknown>) => fetch('/api/settings', send('PUT', patch)).then(j<PublicSettings>),
  claudeStatus: (deep = false) => fetch(`/api/claude/status${deep ? '?deep=1' : ''}`).then(j<ClaudeAuthStatus>),
  claudeLoginStart: () => fetch('/api/claude/login', send('POST', {})).then(j<ClaudeLogin>),
  claudeLoginState: () => fetch('/api/claude/login').then(j<ClaudeLogin>),
  claudeLoginCode: (code: string) => fetch('/api/claude/login/code', send('POST', { code })).then(j<ClaudeLogin>),
  claudeLoginCancel: () => fetch('/api/claude/login', send('DELETE')).then(j<{ ok: boolean }>),
  githubStatus: (refresh = false) => fetch(`/api/github/status${refresh ? '?refresh=1' : ''}`).then(j<GitHubAuthStatus>),
  githubLoginStart: () => fetch('/api/github/login', send('POST', {})).then(j<DeviceLogin>),
  githubLoginState: () => fetch('/api/github/login').then(j<DeviceLogin>),
  githubLoginCancel: () => fetch('/api/github/login', send('DELETE')).then(j<{ ok: boolean }>),
  githubSetAccount: (account: string) => fetch('/api/github/account', send('PUT', { account })).then(j<GitHubAuthStatus>),

  addProject: (url: string, full: boolean, onLine: (o: { type: string; message?: string; project?: Project; kind?: string; detail?: string }) => void) =>
    fetch('/api/projects', send('POST', { url, full })).then((r) => readNdjson(r, onLine)),
  updateProject: (id: string, patch: Partial<Project>) => fetch(P(id), send('PATCH', patch)).then(j<Project>),
  removeProject: (id: string, deleteFiles: boolean) => fetch(`${P(id)}?deleteFiles=${deleteFiles ? 1 : 0}`, send('DELETE')).then(j<{ ok: boolean }>),
  openFolder: (id: string) => fetch(`${P(id)}/open-folder`, send('POST', {})).then(j<{ ok: boolean }>),

  conversations: (pid: string) => fetch(`${P(pid)}/conversations`).then(j<ConversationSummary[]>),
  newConversation: (pid: string) => fetch(`${P(pid)}/conversations`, send('POST', {})).then(j<Conversation>),
  conversation: (pid: string, cid: string) => fetch(`${P(pid)}/conversations/${cid}`).then(j<Conversation & { running: boolean }>),
  renameConversation: (pid: string, cid: string, title: string) => fetch(`${P(pid)}/conversations/${cid}`, send('PATCH', { title })).then(j<Conversation>),
  deleteConversation: (pid: string, cid: string) => fetch(`${P(pid)}/conversations/${cid}`, send('DELETE')).then(j<{ ok: boolean }>),

  upload: async (pid: string, files: File[]): Promise<Attachment[]> => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f, f.name);
    return fetch(`${P(pid)}/uploads`, { method: 'POST', body: fd }).then(j<Attachment[]>);
  },
  sendMessage: (
    pid: string,
    cid: string,
    body: { text: string; attachments: Attachment[]; model: string; effort: string },
    onEvent: (e: StreamEvent) => void,
    signal?: AbortSignal,
  ) => fetch(`${P(pid)}/conversations/${cid}/messages`, { ...send('POST', body), signal }).then((r) => readNdjson(r, onEvent)),
  stop: (pid: string, cid: string) => fetch(`${P(pid)}/conversations/${cid}/stop`, send('POST', {})).then(j<{ ok: boolean }>),

  sync: (pid: string, fetchRemote = false, force = false) =>
    fetch(`${P(pid)}/sync?fetch=${fetchRemote ? 1 : 0}&force=${force ? 1 : 0}`).then(j<SyncStatus>),
  file: (pid: string, path: string, view = false) => fetch(`${P(pid)}/file?path=${encodeURIComponent(path)}${view ? '&view=1' : ''}`).then(j<FilePreview>),
  draftMessage: (pid: string) => fetch(`${P(pid)}/sync/draft-message`, send('POST', {})).then(j<{ message: string; drafted: boolean }>),
  push: (pid: string, message: string, keepMine = false) => fetch(`${P(pid)}/sync/push`, send('POST', { message, keepMine })).then(j<SyncResult>),
  pull: (pid: string) => fetch(`${P(pid)}/sync/pull`, send('POST', {})).then(j<SyncResult>),
  discard: (pid: string, path: string) => fetch(`${P(pid)}/sync/discard`, send('POST', { path })).then(j<SyncResult>),
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
