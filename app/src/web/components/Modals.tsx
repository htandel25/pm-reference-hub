import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  EFFORTS,
  MODELS,
  type ClaudeAuthStatus,
  type ClaudeLogin,
  type DeviceLogin,
  type FilePreview,
  type GitHubAuthStatus,
  type Project,
  type PublicSettings,
} from '../../shared/types';
import { api } from '../api';
import { IconCopy, IconExternal, IconX } from './icons';
import { Markdown } from './Markdown';
import { PreviewBody } from './SyncPanel';

export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <IconX size={20} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function StatusLine({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return (
    <div className={`status-line ${ok === null ? '' : ok ? 'ok' : 'bad'}`}>
      <span className="dot" />
      <span>{children}</span>
    </div>
  );
}

/**
 * "Sign in to Claude": runs `claude auth login` with the Claude Code that ships inside PM Hub.
 * The browser opens claude.ai, the PM approves, and PM Hub unlocks itself.
 */
export function ClaudeSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [login, setLogin] = useState<ClaudeLogin>({ state: 'idle' });
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearInterval(timer.current), []);

  const poll = () => {
    window.clearInterval(timer.current);
    timer.current = window.setInterval(async () => {
      const s = await api.claudeLoginState();
      setLogin(s);
      if (s.state === 'done') {
        window.clearInterval(timer.current);
        onSignedIn();
      }
      if (s.state === 'error' || s.state === 'idle') window.clearInterval(timer.current);
    }, 1500);
  };

  const start = async () => {
    setLogin(await api.claudeLoginStart());
    poll();
  };

  const sendCode = async () => {
    setCodeError('');
    try {
      setLogin(await api.claudeLoginCode(code));
      setCode('');
    } catch (e) {
      setCodeError((e as Error).message);
    }
  };

  return (
    <div className="claude-signin">
      {login.state === 'waiting' ? (
        <>
          <p className="field-hint">{login.message}</p>
          <div className="row">
            {login.url && (
              <a className="btn ghost small" href={login.url} target="_blank" rel="noreferrer">
                Open the sign-in page <IconExternal size={14} />
              </a>
            )}
            <button
              type="button"
              className="btn ghost small"
              onClick={async () => {
                await api.claudeLoginCancel();
                setLogin({ state: 'idle' });
              }}
            >
              Cancel
            </button>
          </div>
          <p className="field-hint">If claude.ai shows you a code instead, paste it here:</p>
          <div className="row">
            <input
              type="text"
              aria-label="Code from claude.ai"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && code.trim() && sendCode()}
              placeholder="Paste the code"
            />
            <button type="button" className="btn small" onClick={sendCode} disabled={!code.trim()}>
              Continue
            </button>
          </div>
          {codeError && <p className="field-hint">{codeError}</p>}
        </>
      ) : (
        <div className="row">
          <button type="button" className="btn" onClick={start}>
            Sign in to Claude
          </button>
          {login.state === 'error' && <span className="field-hint">{login.message}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * "Sign in to GitHub" through Git Credential Manager: GitHub opens in the browser, the PM clicks Authorize,
 * and the sign-in is kept in Windows Credential Manager or the macOS keychain.
 */
export function GitHubSignIn({ status, onSignedIn }: { status: GitHubAuthStatus | null; onSignedIn: (s: GitHubAuthStatus) => void }) {
  const [login, setLogin] = useState<DeviceLogin>({ state: 'idle' });
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearInterval(timer.current), []);

  const start = async () => {
    const l = await api.githubLoginStart();
    setLogin(l);
    window.clearInterval(timer.current);
    timer.current = window.setInterval(async () => {
      const s = await api.githubLoginState();
      setLogin(s);
      if (s.state === 'done') {
        window.clearInterval(timer.current);
        onSignedIn(await api.githubStatus(true));
      }
      if (s.state === 'error' || s.state === 'idle') window.clearInterval(timer.current);
    }, 2000);
  };

  const [switching, setSwitching] = useState(false);
  const accounts = status?.accounts ?? [];
  const accountPicker =
    accounts.length > 1 ? (
      <label className="field-hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        GitHub account
        <select
          value={status?.account ?? ''}
          disabled={switching}
          onChange={async (e) => {
            setSwitching(true);
            try {
              onSignedIn(await api.githubSetAccount(e.target.value));
            } finally {
              setSwitching(false);
            }
          }}
        >
          {accounts.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        {switching && <span>Switching…</span>}
      </label>
    ) : null;

  if (status?.ok && login.state !== 'waiting') {
    return (
      <div>
        <StatusLine ok>{status.detail}</StatusLine>
        {accountPicker}
      </div>
    );
  }
  return (
    <div>
      {status && <StatusLine ok={false}>{status.detail}</StatusLine>}
      {login.state === 'waiting' ? (
        <div>
          <p className="field-hint">
            {login.message ?? 'GitHub is opening in your browser. Click Authorize there, then come back: PM Hub notices automatically.'}
          </p>
          {login.code && (
            <>
              <div className="device-code" aria-label="One-time code">
                {login.code}
              </div>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => navigator.clipboard.writeText(login.code!).then(() => setCopied(true))}
              >
                <IconCopy size={14} /> {copied ? 'Copied' : 'Copy code'}
              </button>
            </>
          )}
          <div className="row">
            <button
              type="button"
              className="btn ghost small"
              onClick={async () => {
                await api.githubLoginCancel();
                setLogin({ state: 'idle' });
              }}
            >
              Cancel
            </button>
          </div>
          <p className="field-hint">Waiting for you to approve on GitHub…</p>
        </div>
      ) : (
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={start}>
            Sign in to GitHub
          </button>
          {login.state === 'error' && <span className="field-hint">{login.message}</span>}
        </div>
      )}
    </div>
  );
}

export function AddProjectModal({ onClose, onAdded }: { onClose: () => void; onAdded: (p: Project) => void }) {
  const [url, setUrl] = useState('');
  const [gh, setGh] = useState<GitHubAuthStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);

  useEffect(() => {
    api.githubStatus(true).then(setGh, () => setGh(null));
  }, []);

  const add = async () => {
    setBusy(true);
    setError(null);
    setProgress('Starting…');
    try {
      let done: Project | undefined;
      await api.addProject(url, full, (o) => {
        if (o.type === 'progress' && o.message) setProgress(o.message);
        if (o.type === 'error') setError({ message: o.message ?? 'Something went wrong.', detail: o.detail });
        if (o.type === 'done' && o.project) done = o.project;
      });
      if (done) onAdded(done);
    } catch (e) {
      setError({ message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a project"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={add} disabled={busy || !url.trim() || !gh?.ok}>
            {busy ? 'Adding…' : 'Add project'}
          </button>
        </>
      }
    >
      <p className="field-hint" style={{ marginTop: 0 }}>
        PM Hub downloads a private copy of the repo to this computer. Claude works on that copy, and nothing goes back to GitHub until you push.
      </p>
      <div className="card-sec">
        <h3>1. GitHub</h3>
        {gh ? <GitHubSignIn status={gh} onSignedIn={setGh} /> : <StatusLine ok={null}>Checking your GitHub sign-in…</StatusLine>}
      </div>
      <div className="card-sec">
        <h3>2. Repo link</h3>
        <label className="sr-only" htmlFor="repo-url">
          GitHub repo link
        </label>
        <input
          id="repo-url"
          className="input"
          type="url"
          placeholder="https://github.com/owner/repo"
          value={url}
          autoFocus
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !busy && url.trim() && gh?.ok && add()}
        />
        <label className="check-row">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} disabled={busy} />
          <span>
            Download the whole repo
            <span className="field-hint" style={{ display: 'block', margin: 0 }}>
              Off: a light copy with just pm/ and the top-level files, quick even for huge code repos. On: everything, so Claude can also read the code (slower).
            </span>
          </span>
        </label>
        {busy && <div className="progress-log">{progress}</div>}
        {error && (
          <div className="notice bad" role="alert">
            {error.message}
            {error.detail && (
              <details>
                <summary>Technical details</summary>
                <pre>{error.detail}</pre>
              </details>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SettingsModal({
  settings,
  projects,
  onClose,
  onSaved,
  onProjectRemoved,
}: {
  settings: PublicSettings;
  projects: Project[];
  onClose: () => void;
  onSaved: (s: PublicSettings) => void;
  onProjectRemoved: (id: string) => void;
}) {
  const [claude, setClaude] = useState<ClaudeAuthStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [gh, setGh] = useState<GitHubAuthStatus | null>(null);
  const [key, setKey] = useState('');
  const [projectsDir, setProjectsDir] = useState(settings.projectsDir);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    api.claudeStatus().then(setClaude, () => setClaude({ ok: false, detail: 'Could not check Claude.' }));
    api.githubStatus(true).then(setGh, () => setGh(null));
  }, []);

  const save = async (patch: Record<string, unknown>, okText: string) => {
    try {
      const s = await api.saveSettings(patch);
      onSaved(s);
      setMsg({ ok: true, text: okText });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    }
  };

  return (
    <Modal title="Settings" onClose={onClose} wide>
      {msg && <div className={`notice ${msg.ok ? '' : 'bad'}`}>{msg.text}</div>}
      <div className="card-sec">
        <h3>Claude</h3>
        {claude ? <StatusLine ok={claude.ok}>{claude.detail}</StatusLine> : <StatusLine ok={null}>Checking…</StatusLine>}
        <div className="row">
          <button
            type="button"
            className="btn ghost small"
            disabled={testing}
            onClick={async () => {
              setTesting(true);
              setClaude(await api.claudeStatus(true).catch(() => ({ ok: false, detail: 'Test failed.' })));
              setTesting(false);
            }}
          >
            {testing ? 'Testing…' : 'Test connection'}
          </button>
        </div>
        <label className="field-label" htmlFor="api-key">
          Anthropic API key <span className="field-hint">(optional)</span>
        </label>
        <div className="row">
          <input
            id="api-key"
            className="input"
            style={{ flex: 1, minWidth: 240 }}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={settings.hasApiKey ? `Saved: ${settings.apiKeyHint}` : 'sk-ant-…'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button
            type="button"
            className="btn small"
            disabled={!key.trim()}
            onClick={async () => {
              if (await save({ apiKey: key }, 'API key saved.')) {
                setKey('');
                setClaude(await api.claudeStatus());
              }
            }}
          >
            Save key
          </button>
          {settings.hasApiKey && (
            <button
              type="button"
              className="btn ghost small"
              onClick={async () => {
                if (await save({ apiKey: '' }, 'API key removed.')) setClaude(await api.claudeStatus());
              }}
            >
              Remove key
            </button>
          )}
        </div>
        <p className="field-hint">
          Without a key, PM Hub uses your Claude Code sign-in on this computer if there is one. The key is kept in {settings.dataDir} on this computer only, never in a repo.
        </p>
      </div>

      <div className="card-sec">
        <h3>GitHub</h3>
        {gh ? <GitHubSignIn status={gh} onSignedIn={setGh} /> : <StatusLine ok={null}>Checking…</StatusLine>}
      </div>

      <div className="card-sec">
        <h3>Defaults for new chats</h3>
        <div className="row" style={{ alignItems: 'flex-start', gap: 24 }}>
          <div>
            <label className="field-label" htmlFor="def-model">
              Model
            </label>
            <select id="def-model" className="input" value={settings.defaultModel} onChange={(e) => save({ defaultModel: e.target.value }, 'Default model saved.')}>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.id})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="def-effort">
              Effort
            </label>
            <select id="def-effort" className="input" value={settings.defaultEffort} onChange={(e) => save({ defaultEffort: e.target.value }, 'Default effort saved.')}>
              {EFFORTS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="field-label">Appearance</span>
            <div className="seg" role="group" aria-label="Appearance">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <button key={t} type="button" aria-pressed={settings.theme === t} onClick={() => save({ theme: t }, 'Appearance saved.')}>
                  {t === 'system' ? 'System' : t === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="card-sec">
        <h3>Projects folder</h3>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Where PM Hub keeps its own copies of your repos. New projects go here; existing ones stay where they are.
        </p>
        <div className="row" style={{ marginTop: 8 }}>
          <input className="input" style={{ flex: 1, minWidth: 240 }} value={projectsDir} onChange={(e) => setProjectsDir(e.target.value)} aria-label="Projects folder" />
          <button type="button" className="btn small" disabled={projectsDir === settings.projectsDir} onClick={() => save({ projectsDir }, 'Projects folder saved.')}>
            Save
          </button>
        </div>
      </div>

      {projects.length > 0 && (
        <div className="card-sec">
          <h3>Projects</h3>
          <ul className="commit-list">
            {projects.map((p) => (
              <li key={p.id}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span>
                    <b>
                      {p.owner}/{p.repo}
                    </b>
                    <div className="files">{p.path}</div>
                  </span>
                  {removing === p.id ? (
                    <span className="row">
                      <button
                        type="button"
                        className="btn danger small"
                        onClick={async () => {
                          await api.removeProject(p.id, true);
                          setRemoving(null);
                          onProjectRemoved(p.id);
                        }}
                      >
                        Remove and delete local copy
                      </button>
                      <button type="button" className="btn ghost small" onClick={() => setRemoving(null)}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn ghost small" onClick={() => setRemoving(p.id)}>
                      Remove
                    </button>
                  )}
                </div>
                {removing === p.id && <div className="files">Anything you haven't pushed will be lost. The repo on GitHub is not touched.</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

export function FileViewer({ projectId, path, onClose, onOpenPath }: { projectId: string; path: string; onClose: () => void; onOpenPath: (p: string) => void }) {
  const [preview, setPreview] = useState<FilePreview | null | 'loading' | { error: string }>('loading');
  useEffect(() => {
    api.file(projectId, path, true).then(setPreview, (e: Error) => setPreview({ error: e.message }));
  }, [projectId, path]);
  const isMd = typeof preview === 'object' && preview && 'mode' in preview && preview.mode === 'text' && /\.md$/i.test(path);
  return (
    <Modal title={path.split('/').pop() ?? path} onClose={onClose} wide>
      <p className="field-hint" style={{ marginTop: 0 }}>
        {path}
      </p>
      {isMd ? (
        <div className="viewer-body" style={{ padding: 0 }}>
          <Markdown text={(preview as FilePreview).text ?? ''} baseDir={path.split('/').slice(0, -1).join('/')} onOpenPath={onOpenPath} />
        </div>
      ) : (
        <PreviewBody preview={preview} />
      )}
    </Modal>
  );
}
