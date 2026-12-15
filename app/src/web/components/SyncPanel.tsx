import { useEffect, useRef, useState } from 'react';
import type { FileChange, FilePreview, Project, PushMode, SyncResult, SyncStatus } from '../../shared/types';
import { api, formatBytes } from '../api';
import { IconExternal, IconFolder, IconSync, IconX } from './icons';

const KIND_LABEL: Record<FileChange['kind'], string> = {
  added: 'New',
  modified: 'Changed',
  deleted: 'Deleted',
  renamed: 'Moved',
  conflicted: 'Clash',
};

export function PreviewBody({ preview }: { preview: FilePreview | null | 'loading' | { error: string } }) {
  if (preview === 'loading' || !preview) return <div className="preview"><div className="binary">Loading preview…</div></div>;
  if ('error' in preview) return <div className="preview"><div className="binary">{preview.error}</div></div>;
  if (preview.mode === 'image') return <div className="preview"><img src={preview.dataUrl} alt={preview.path} /></div>;
  if (preview.mode === 'diff' && preview.diff) {
    const lines = preview.diff.split('\n').filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l));
    return (
      <div className="preview" aria-label={`Changes in ${preview.path}`}>
        {lines.map((l, i) => (
          <span key={i} className={`diff-line ${l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}`}>
            {l || ' '}
          </span>
        ))}
      </div>
    );
  }
  if (preview.mode === 'text') return <div className="preview"><pre>{preview.text}</pre></div>;
  return (
    <div className="preview">
      <div className="binary">
        {preview.kind === 'deleted' ? 'This file will be deleted from GitHub.' : `A file of ${formatBytes(preview.size ?? 0)}. There is no preview for this type, but it will be pushed as is.`}
      </div>
    </div>
  );
}

function FileRow({ project, change, onChanged }: { project: Project; change: FileChange; onChanged: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<FilePreview | null | 'loading' | { error: string }>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = change.path.split('/').pop();
  const dir = change.path.split('/').slice(0, -1).join('/');
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setPreview('loading');
      api.file(project.id, change.path).then(setPreview, (e: Error) => setPreview({ error: e.message }));
    }
  };
  return (
    <li className="file-item">
      <div className="file-row">
        <button type="button" className="open" onClick={toggle} aria-expanded={open}>
          <span className={`badge ${change.kind}`}>{KIND_LABEL[change.kind]}</span>
          <span style={{ minWidth: 0 }}>
            <span className="fname">{name}</span>
            <span className="fdir">{change.from ? `from ${change.from}` : dir}</span>
          </span>
        </button>
        <button type="button" className="btn ghost small" onClick={() => setConfirm(true)} disabled={busy}>
          Discard
        </button>
      </div>
      {confirm && (
        <div className="confirm" role="alertdialog" aria-label="Confirm discard">
          {change.kind === 'added' ? `Delete the new file “${name}”?` : `Undo your change to “${name}” and go back to the version on GitHub?`} This can't be undone.
          <div className="row">
            <button
              type="button"
              className="btn danger small"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api.discard(project.id, change.path);
                  onChanged(r.message);
                } catch (e) {
                  onChanged((e as Error).message);
                } finally {
                  setBusy(false);
                  setConfirm(false);
                }
              }}
            >
              Discard
            </button>
            <button type="button" className="btn ghost small" onClick={() => setConfirm(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
      {open && <PreviewBody preview={preview} />}
    </li>
  );
}

export function SyncPanel({
  project,
  status,
  onClose,
  onRefresh,
  onProjectChange,
  gitUser,
}: {
  project: Project;
  status: SyncStatus | null;
  onClose: () => void;
  onRefresh: (fetch?: boolean) => Promise<void>;
  onProjectChange: (p: Project) => void;
  gitUser: string;
}) {
  const [message, setMessage] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [busy, setBusy] = useState<'push' | 'pull' | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const draftedFor = useRef<string>('');
  const changes = status?.changes ?? [];
  const changeKey = changes.map((c) => `${c.kind}:${c.path}`).join('|');

  const draft = async () => {
    setDrafting(true);
    try {
      const r = await api.draftMessage(project.id);
      setMessage(r.message);
    } catch {
      /* keep what's there */
    } finally {
      setDrafting(false);
    }
  };

  useEffect(() => {
    onRefresh(true);
  }, [project.id]);

  useEffect(() => {
    if (changes.length && draftedFor.current !== changeKey) {
      draftedFor.current = changeKey;
      draft();
    }
  }, [changeKey]);

  const pending = changes.length + (status?.unpushed.length ?? 0);
  // A brand-new, empty GitHub repo: the first push creates the default branch, so there's nothing
  // to pull and no branch to open a pull request against yet.
  const empty = Boolean(status?.remoteEmpty);
  const branch = status?.defaultBranch ?? project.defaultBranch;
  const mode: PushMode = empty ? 'direct' : project.pushMode;
  // Opening pull requests needs the GitHub CLI. A project already set to pull requests keeps working:
  // PM Hub pushes the branch and links to GitHub's "open a pull request" page.
  const noGh = status?.canOpenPullRequests === false && mode !== 'pull-request';
  const canPush = !busy && pending > 0 && (changes.length === 0 || message.trim().length > 0);

  const doPush = async (keepMine = false) => {
    setBusy('push');
    setResult(null);
    try {
      const r = await api.push(project.id, changes.length ? message : '', keepMine);
      setResult(r);
      if (r.ok) {
        setMessage('');
        draftedFor.current = '';
      }
    } catch (e) {
      setResult({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(null);
      await onRefresh(false);
    }
  };

  const doPull = async () => {
    setBusy('pull');
    setResult(null);
    try {
      setResult(await api.pull(project.id));
    } catch (e) {
      setResult({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(null);
      await onRefresh(false);
    }
  };

  const setMode = async (pushMode: PushMode) => {
    try {
      const p = await api.updateProject(project.id, { pushMode });
      onProjectChange(p);
    } catch (e) {
      setResult({ ok: false, message: (e as Error).message });
    }
    await onRefresh(false);
  };

  const sub = status?.lastFetch ? `Checked GitHub at ${new Date(status.lastFetch).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not checked with GitHub yet';

  return (
    <aside className="drawer" aria-label="Sync with GitHub">
      <div className="drawer-head">
        <h2>Sync with GitHub</h2>
        <button type="button" className="icon-btn" title="Check GitHub again" aria-label="Check GitHub again" onClick={() => onRefresh(true)}>
          <IconSync size={18} />
        </button>
        <button type="button" className="icon-btn" title="Open the pm folder" aria-label="Open the pm folder" onClick={() => api.openFolder(project.id)}>
          <IconFolder size={18} />
        </button>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <IconX size={18} />
        </button>
      </div>
      <div className="drawer-body">
        <div className="sync-summary">{status ? status.label : 'Checking…'}</div>
        <p className="sync-sub">
          {project.owner}/{project.repo} · {empty ? `${branch} (not created yet)` : status?.pushMode === 'pull-request' ? `branch ${status.workBranch} → ${status.defaultBranch}` : branch} · {sub}
        </p>

        {empty && (
          <div className="notice" role="note">
            <b>This repo is empty.</b> Your first push will create the {branch} branch on GitHub with your pm folder.
          </div>
        )}

        {status?.fetchError && <div className="notice bad">{status.fetchError}</div>}
        {status?.pullRequestUrl && (
          <div className="notice">
            Open pull request:{' '}
            <a href={status.pullRequestUrl} target="_blank" rel="noreferrer">
              {status.pullRequestUrl.replace('https://github.com/', '')}
            </a>
          </div>
        )}
        {(status?.behind ?? 0) > 0 && (
          <div className="notice petal">
            <b>{status!.behind} new change{status!.behind === 1 ? '' : 's'} on GitHub.</b> Pull them in so you're working on the latest.
            <div className="row" style={{ marginTop: 8 }}>
              <button type="button" className="btn ghost small" onClick={doPull} disabled={!!busy}>
                {busy === 'pull' ? 'Pulling…' : 'Pull latest'}
              </button>
            </div>
          </div>
        )}
        {result && (
          <div className={`notice ${result.ok ? '' : 'bad'}`} role="status">
            {result.message}{' '}
            {result.commitUrl && (
              <a href={result.commitUrl} target="_blank" rel="noreferrer">
                View on GitHub <IconExternal size={12} />
              </a>
            )}
            {result.pullRequestUrl && (
              <>
                {' '}
                <a href={result.pullRequestUrl} target="_blank" rel="noreferrer">
                  Open the pull request <IconExternal size={12} />
                </a>
              </>
            )}
            {result.kind === 'conflict' && (
              <div className="row" style={{ marginTop: 8 }}>
                <button type="button" className="btn small" onClick={() => doPush(true)} disabled={!!busy}>
                  Keep my version and push
                </button>
              </div>
            )}
            {result.detail && (
              <details>
                <summary>Technical details</summary>
                <pre>{result.detail}</pre>
              </details>
            )}
          </div>
        )}
        {note && <div className="notice">{note}</div>}

        <div className="sec-title">
          <span>Changes in pm/ not saved to GitHub ({changes.length})</span>
        </div>
        {changes.length ? (
          <ul className="file-list">
            {changes.map((c) => (
              <FileRow
                key={c.path}
                project={project}
                change={c}
                onChanged={(m) => {
                  setNote(m);
                  onRefresh(false);
                }}
              />
            ))}
          </ul>
        ) : (
          <div className="empty-state">No new or changed files in pm/.</div>
        )}

        {!!status?.unpushed.length && (
          <>
            <div className="sec-title">
              <span>Saved here, not on GitHub yet ({status.unpushed.length})</span>
            </div>
            <ul className="commit-list">
              {status.unpushed.map((c) => (
                <li key={c.sha}>
                  <span className="sha">{c.sha.slice(0, 7)}</span>
                  {c.subject}
                  <div className="files">{c.files.join(', ')}</div>
                </li>
              ))}
            </ul>
          </>
        )}

        {changes.length > 0 && (
          <>
            <div className="sec-title">
              <span>Description of this update</span>
              <button type="button" className="btn ghost small" onClick={draft} disabled={drafting}>
                {drafting ? 'Drafting…' : 'Redraft with Claude'}
              </button>
            </div>
            <label className="sr-only" htmlFor="commit-msg">
              Commit message
            </label>
            <textarea
              id="commit-msg"
              className="input"
              rows={6}
              value={message}
              placeholder={drafting ? 'Claude is drafting a description…' : 'Describe what you added'}
              onChange={(e) => setMessage(e.target.value)}
            />
            <p className="field-hint">Ends with “added by {gitUser} via PM Hub”, so the team knows who added it.</p>
          </>
        )}

        {status?.otherChanges ? (
          <p className="field-hint" style={{ marginTop: 16 }}>
            {status.otherChanges} change{status.otherChanges === 1 ? '' : 's'} outside pm/ in this folder will be left alone. PM Hub only ever pushes pm/.
          </p>
        ) : null}

        <div className="sec-title">
          <span>Where to push</span>
        </div>
        <div className="mode-choice" role="radiogroup">
          <label>
            <input type="radio" name="push-mode" checked={mode === 'direct'} onChange={() => setMode('direct')} disabled={!!busy} />
            <span>
              <b>Straight to {branch}</b>
              <span>Your references appear on GitHub right away. Best for most projects.</span>
            </span>
          </label>
          <label className={empty || noGh ? 'disabled' : undefined}>
            <input
              type="radio"
              name="push-mode"
              checked={mode === 'pull-request'}
              onChange={() => setMode('pull-request')}
              disabled={empty || noGh || !!busy}
            />
            <span>
              <b>Open a pull request</b>
              {empty ? (
                <span>Not available yet: a pull request needs a {branch} branch on GitHub to merge into. Push once to create it, then you can switch.</span>
              ) : noGh ? (
                <span>
                  Install{' '}
                  <a href="https://cli.github.com" target="_blank" rel="noreferrer">
                    GitHub CLI
                  </a>{' '}
                  to use this.
                </span>
              ) : (
                <span>Push to your own pm-hub branch and open a pull request for the team to review. Use this when {branch} is protected.</span>
              )}
            </span>
          </label>
        </div>
      </div>
      <div className="drawer-foot">
        <button type="button" className="btn" onClick={() => doPush(false)} disabled={!canPush} aria-busy={busy === 'push'}>
          {busy === 'push' ? 'Pushing…' : 'Push to GitHub'}
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={doPull}
          disabled={!!busy || empty}
          title={empty ? 'The repo is empty on GitHub, so there is nothing to pull yet.' : undefined}
        >
          {busy === 'pull' ? 'Pulling…' : 'Pull latest'}
        </button>
        {empty && <span className="field-hint">Nothing to pull yet: the repo is empty.</span>}
      </div>
    </aside>
  );
}
