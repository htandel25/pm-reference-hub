import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Attachment,
  ChatBlock,
  ChatMessage,
  ClaudeAuthStatus,
  Conversation,
  ConversationSummary,
  Effort,
  GitHubAuthStatus,
  ModelId,
  Project,
  PublicSettings,
  StreamEvent,
  SyncStatus,
} from '../shared/types';
import { api } from './api';
import { Composer, type ComposerHandle } from './components/Composer';
import { MessageView } from './components/Message';
import { AddProjectModal, ClaudeSignIn, FileViewer, GitHubSignIn, SettingsModal, StatusLine } from './components/Modals';
import { Sidebar } from './components/Sidebar';
import { SyncPanel } from './components/SyncPanel';
import { IconExternal, IconMenu } from './components/icons';

interface Toast {
  id: number;
  text: string;
  bad?: boolean;
}

function readHash(): { pid?: string; cid?: string } {
  const m = /^#\/p\/([^/]+)(?:\/c\/([^/]+))?/.exec(window.location.hash);
  return m ? { pid: decodeURIComponent(m[1]), cid: m[2] } : {};
}

function applyEvent(blocks: ChatBlock[], e: StreamEvent): ChatBlock[] {
  const next = [...blocks];
  if (e.type === 'text') {
    const last = next[next.length - 1];
    if (last?.type === 'text') next[next.length - 1] = { ...last, text: last.text + e.text };
    else next.push({ type: 'text', text: e.text });
  } else if (e.type === 'tool_start') {
    next.push({ type: 'tool', id: e.id, name: e.name, label: e.label, input: e.input, done: false });
  } else if (e.type === 'tool_end') {
    const i = next.findIndex((b) => b.type === 'tool' && b.id === e.id);
    if (i >= 0) next[i] = { ...(next[i] as Extract<ChatBlock, { type: 'tool' }>), label: e.label, result: e.result, isError: e.isError, done: true };
  }
  return next;
}

const SUGGESTIONS = [
  { title: 'File a document', body: 'Attach a brief, SOW or email. Claude keeps the original and writes a summary next to it.', prompt: '' , attach: true },
  { title: 'Paste meeting notes', body: 'Paste rough notes. You get a tidy note with decisions, owners and dates.', prompt: 'Here are my notes from today\'s meeting:\n\n' },
  { title: 'Ask what was decided', body: 'Ask anything about what is already in pm/, with links to the sources.', prompt: 'What did the client decide about ' },
];

export function App() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [gitUser, setGitUser] = useState('');
  const [convs, setConvs] = useState<Record<string, ConversationSummary[]>>({});
  const [pid, setPid] = useState<string | undefined>();
  const [conv, setConv] = useState<Conversation | null>(null);
  const [running, setRunning] = useState(false);
  const [model, setModel] = useState<ModelId>('claude-sonnet-5-5');
  const [effort, setEffort] = useState<Effort>('medium');
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [modal, setModal] = useState<'settings' | 'add' | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [claude, setClaude] = useState<ClaudeAuthStatus | null>(null);
  const [gh, setGh] = useState<GitHubAuthStatus | null>(null);
  const [dragging, setDragging] = useState(0);
  const [sideOpen, setSideOpen] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const streamingConv = useRef<string | null>(null);
  const project = projects.find((p) => p.id === pid);

  const toast = useCallback((text: string, bad = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  // ---------- boot ----------
  useEffect(() => {
    api.state().then((s) => {
      setSettings(s.settings);
      setProjects(s.projects);
      setGitUser(s.gitUser);
      setModel(s.settings.defaultModel);
      setEffort(s.settings.defaultEffort);
      const h = readHash();
      const first = s.projects.find((p) => p.id === h.pid) ?? s.projects[0];
      if (first) selectProject(first.id, first.id === h.pid ? h.cid : undefined);
    });
    api.claudeStatus().then(setClaude, () => setClaude({ ok: false, detail: 'Could not check Claude.' }));
    api.githubStatus().then(setGh, () => setGh(null));
  }, []);

  // theme
  useEffect(() => {
    if (!settings) return;
    if (settings.theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings?.theme]);

  // ---------- data loaders ----------
  const loadConvs = useCallback(async (projectId: string) => {
    const list = await api.conversations(projectId);
    setConvs((c) => ({ ...c, [projectId]: list }));
    return list;
  }, []);

  const refreshSync = useCallback(
    async (fetchRemote = false) => {
      if (!pid) return;
      setSyncBusy(true);
      try {
        setSync(await api.sync(pid, fetchRemote, fetchRemote));
      } catch {
        /* keep last */
      } finally {
        setSyncBusy(false);
      }
    },
    [pid],
  );

  const openConv = useCallback(async (projectId: string, cid: string) => {
    const c = await api.conversation(projectId, cid).catch(() => null);
    if (!c) return;
    setConv(c);
    setRunning(c.running && streamingConv.current === c.id);
    stickToBottom.current = true;
    window.location.hash = `#/p/${encodeURIComponent(projectId)}/c/${cid}`;
    setSideOpen(false);
  }, []);

  const selectProject = useCallback(
    async (projectId: string, cid?: string) => {
      setPid(projectId);
      setSync(null);
      setConv(null);
      const list = await loadConvs(projectId);
      const target = cid && list.some((c) => c.id === cid) ? cid : undefined;
      if (target) openConv(projectId, target);
      else window.location.hash = `#/p/${encodeURIComponent(projectId)}`;
    },
    [loadConvs, openConv],
  );

  useEffect(() => {
    if (!pid) return;
    refreshSync(true);
    const t = window.setInterval(() => refreshSync(true), 90_000);
    return () => window.clearInterval(t);
  }, [pid, refreshSync]);

  // live "pm changed" events from the server
  useEffect(() => {
    const es = new EventSource('/api/events');
    let timer: number | undefined;
    es.onmessage = (ev) => {
      const data = JSON.parse(ev.data) as { type: string; projectId: string };
      if (data.type === 'pm-changed' && data.projectId === pid) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => refreshSync(false), 400);
      }
    };
    return () => {
      window.clearTimeout(timer);
      es.close();
    };
  }, [pid, refreshSync]);

  // poll a conversation that is still answering after a reload
  useEffect(() => {
    if (!conv || !pid || streamingConv.current === conv.id) return;
    if (!(conv as Conversation & { running?: boolean }).running) return;
    const t = window.setInterval(async () => {
      const c = await api.conversation(pid, conv.id).catch(() => null);
      if (c) setConv(c);
      if (!c?.running) window.clearInterval(t);
    }, 1500);
    return () => window.clearInterval(t);
  }, [conv?.id, pid]);

  // autoscroll while streaming, unless the PM scrolled up
  useEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [conv]);

  // ---------- actions ----------
  const newChat = useCallback(() => {
    if (!pid) return;
    setConv(null);
    setRunning(false);
    window.location.hash = `#/p/${encodeURIComponent(pid)}`;
    setTimeout(() => composer.current?.focus(), 0);
  }, [pid]);

  const send = async (text: string, attachments: Attachment[]) => {
    if (!pid) return;
    let c = conv;
    if (!c) {
      c = await api.newConversation(pid);
      window.location.hash = `#/p/${encodeURIComponent(pid)}/c/${c.id}`;
    }
    const cid = c.id;
    const now = new Date().toISOString();
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', createdAt: now, text, attachments };
    const reply: ChatMessage = { id: `a-${Date.now()}`, role: 'assistant', createdAt: now, blocks: [], model, effort };
    const base = c;
    setConv({ ...base, messages: [...base.messages, userMsg, reply] });
    setRunning(true);
    streamingConv.current = cid;
    stickToBottom.current = true;

    const update = (fn: (m: ChatMessage) => ChatMessage) =>
      setConv((cur) => {
        if (!cur || cur.id !== cid) return cur;
        const msgs = [...cur.messages];
        const i = msgs.findIndex((m) => m.id === reply.id);
        if (i >= 0) msgs[i] = fn(msgs[i]);
        return { ...cur, messages: msgs };
      });

    try {
      await api.sendMessage(pid, cid, { text, attachments, model, effort }, (e) => {
        if (e.type === 'title') {
          setConv((cur) => (cur && cur.id === cid ? { ...cur, title: e.title } : cur));
          loadConvs(pid);
        } else if (e.type === 'error') update((m) => ({ ...m, error: e.message }));
        else if (e.type === 'done') update((m) => ({ ...m, stopped: e.stopped }));
        else if (e.type === 'text' || e.type === 'tool_start' || e.type === 'tool_end') update((m) => ({ ...m, blocks: applyEvent(m.blocks ?? [], e) }));
      });
    } catch (err) {
      update((m) => ({ ...m, error: (err as Error).message }));
    } finally {
      streamingConv.current = null;
      setRunning(false);
      update((m) => ({ ...m, blocks: (m.blocks ?? []).map((b) => (b.type === 'tool' && !b.done ? { ...b, done: true } : b)) }));
      loadConvs(pid);
      refreshSync(false);
    }
  };

  const stop = async () => {
    if (pid && conv) await api.stop(pid, conv.id);
  };

  const pending = sync ? sync.changes.length + sync.unpushed.length : 0;
  const needsSetup = projects.length === 0;
  const recheckClaude = () => {
    api.claudeStatus().then(setClaude, () => setClaude({ ok: false, detail: 'Could not check Claude.' }));
  };

  return (
    <div className={`app ${sideOpen ? 'side-open' : ''}`}>
      <Sidebar
        projects={projects}
        activeProjectId={pid}
        activeConvId={conv?.id}
        conversations={convs}
        onSelectProject={(id) => selectProject(id)}
        onOpenConv={(p, c) => (p !== pid ? selectProject(p, c) : openConv(p, c))}
        onNewChat={newChat}
        onRenameConv={async (p, c, t) => {
          await api.renameConversation(p, c, t);
          if (conv?.id === c) setConv({ ...conv, title: t });
          loadConvs(p);
        }}
        onDeleteConv={async (p, c) => {
          await api.deleteConversation(p, c);
          if (conv?.id === c) newChat();
          loadConvs(p);
          toast('Chat deleted.');
        }}
        onAddProject={() => setModal('add')}
        onSettings={() => setModal('settings')}
      />

      <main
        className="main"
        onDragEnter={(e) => {
          if (!project || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDragging((d) => d + 1);
        }}
        onDragOver={(e) => project && e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDragLeave={() => setDragging((d) => Math.max(0, d - 1))}
        onDrop={(e) => {
          if (!project) return;
          e.preventDefault();
          setDragging(0);
          composer.current?.addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <header className="header">
          <button type="button" className="icon-btn menu-toggle" aria-label="Show projects" onClick={() => setSideOpen((o) => !o)}>
            <IconMenu size={20} />
          </button>
          <div className="header-title">
            {project ? (
              <>
                <h1>{conv?.title && conv.title !== 'New chat' ? conv.title : project.repo}</h1>
                <span className="meta">
                  <a href={project.url} target="_blank" rel="noreferrer">
                    {project.owner}/{project.repo} <IconExternal size={12} />
                  </a>
                  {sync?.branch ? ` · ${sync.branch}` : ''}
                </span>
              </>
            ) : (
              <h1>PM Hub</h1>
            )}
          </div>
          {project && (
            <button
              type="button"
              className={`sync-pill ${sync?.state ?? ''} ${syncBusy ? 'busy' : ''}`}
              onClick={() => setSyncOpen((o) => !o)}
              aria-expanded={syncOpen}
              title="Review and push your changes"
            >
              <span className="dot" />
              {sync ? sync.label : 'Checking…'}
            </button>
          )}
        </header>

        <div
          className="chat-scroll"
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {needsSetup ? (
            <div className="onboard">
              <h2>File every reference in one place.</h2>
              <p className="lead">
                PM Hub puts your briefs, SOWs, meeting notes, client emails, screenshots and links into your project's GitHub repo, sorted and summarised by Claude. Three steps to start.
              </p>
              <ol>
                <li className={gh?.ok ? 'done' : ''}>
                  <div>
                    <b>Sign in to GitHub</b>
                    <p>So PM Hub can download your project and push your references back.</p>
                    <GitHubSignIn status={gh} onSignedIn={setGh} />
                  </div>
                </li>
                <li className={claude?.ok ? 'done' : ''}>
                  <div>
                    <b>Connect Claude</b>
                    <p>PM Hub uses your Claude Code sign-in on this computer, or an Anthropic API key from Settings.</p>
                    {claude ? <StatusLine ok={claude.ok}>{claude.detail}</StatusLine> : <StatusLine ok={null}>Checking…</StatusLine>}
                    {claude?.signedOut ? (
                      <ClaudeSignIn onSignedIn={recheckClaude} />
                    ) : (
                      claude &&
                      !claude.ok && (
                        <button type="button" className="btn ghost small" onClick={() => setModal('settings')}>
                          Open Settings
                        </button>
                      )
                    )}
                  </div>
                </li>
                <li>
                  <div>
                    <b>Add your project</b>
                    <p>Paste the GitHub link of the project repo. PM Hub keeps its own copy, so your other folders are never touched.</p>
                    <button type="button" className="btn" onClick={() => setModal('add')}>
                      Add a project
                    </button>
                  </div>
                </li>
              </ol>
            </div>
          ) : !conv || conv.messages.length === 0 ? (
            <div className="welcome">
              {claude && !claude.ok && !claude.signedOut && (
                <div className="notice bad" role="alert" style={{ marginBottom: 24 }}>
                  <b>Claude isn't connected.</b> {claude.detail}{' '}
                  <button type="button" className="btn ghost small" onClick={() => setModal('settings')}>
                    Open Settings
                  </button>
                </div>
              )}
              <h2>What should we file{gitUser ? `, ${gitUser.split(' ')[0]}` : ''}?</h2>
              <p className="lead">
                Drop in anything for <b>{project?.repo}</b>. Claude saves the original in pm/, writes a short summary, keeps the index up to date, and answers questions about what's already there.
              </p>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s.title}
                    type="button"
                    className="suggestion"
                    onClick={() => {
                      if (s.attach) document.querySelector<HTMLInputElement>('.composer input[type=file]')?.click();
                      else composer.current?.setText(s.prompt);
                    }}
                  >
                    <span className="bar" />
                    <b>{s.title}</b>
                    <span>{s.body}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="thread">
              {conv.messages.map((m, i) => (
                <MessageView key={m.id} m={m} streaming={running && i === conv.messages.length - 1} onOpenPath={setViewer} />
              ))}
            </div>
          )}
        </div>

        {project && claude?.signedOut ? (
          <div className="composer-signin" role="region" aria-label="Sign in to Claude">
            <p>
              <b>Sign in to Claude to start chatting.</b> PM Hub uses your Claude subscription. Your browser opens so you can approve it.
            </p>
            <ClaudeSignIn onSignedIn={recheckClaude} />
          </div>
        ) : project && (
          <Composer
            ref={composer}
            projectId={project.id}
            running={running}
            model={model}
            effort={effort}
            onModel={setModel}
            onEffort={setEffort}
            onSend={send}
            onStop={stop}
            placeholder={conv?.messages.length ? 'Reply to Claude…' : undefined}
          />
        )}

        {dragging > 0 && (
          <div className="drop-overlay">
            <div>
              <b>Drop to add</b>
              PDFs, Word, Excel, emails, images: anything goes.
            </div>
          </div>
        )}

        {syncOpen && project && (
          <SyncPanel
            project={project}
            status={sync}
            gitUser={gitUser}
            onClose={() => setSyncOpen(false)}
            onRefresh={refreshSync}
            onProjectChange={(p) => setProjects((all) => all.map((x) => (x.id === p.id ? p : x)))}
          />
        )}
      </main>

      {modal === 'settings' && settings && (
        <SettingsModal
          settings={settings}
          projects={projects}
          onClose={() => {
            setModal(null);
            api.claudeStatus().then(setClaude);
            api.githubStatus().then(setGh);
          }}
          onSaved={setSettings}
          onProjectRemoved={(id) => {
            const rest = projects.filter((p) => p.id !== id);
            setProjects(rest);
            if (pid === id) {
              setPid(undefined);
              setConv(null);
              if (rest[0]) selectProject(rest[0].id);
            }
          }}
        />
      )}
      {modal === 'add' && (
        <AddProjectModal
          onClose={() => setModal(null)}
          onAdded={(p) => {
            setProjects((all) => [...all.filter((x) => x.id !== p.id), p].sort((a, b) => a.id.localeCompare(b.id)));
            setModal(null);
            selectProject(p.id);
            toast(`Added ${p.owner}/${p.repo}.`);
            api.githubStatus().then(setGh);
          }}
        />
      )}
      {viewer && pid && <FileViewer projectId={pid} path={viewer} onClose={() => setViewer(null)} onOpenPath={setViewer} />}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
      {pending > 0 && <span className="sr-only">{pending} changes not pushed</span>}
    </div>
  );
}
