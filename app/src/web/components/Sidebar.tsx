import { useEffect, useRef, useState } from 'react';
import type { ConversationSummary, Project } from '../../shared/types';
import { HztlLogo, IconChevron, IconDots, IconFolder, IconPlus, IconSettings } from './icons';

function ConvItem({
  c,
  active,
  onOpen,
  onRename,
  onDelete,
}: {
  c: ConversationSummary;
  active: boolean;
  onOpen: () => void;
  onRename: (t: string) => void;
  onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [title, setTitle] = useState(c.title);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setTitle(c.title), [c.title]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && (setMenu(false), setConfirm(false));
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  if (editing) {
    const commit = () => {
      setEditing(false);
      if (title.trim() && title !== c.title) onRename(title.trim());
      else setTitle(c.title);
    };
    return (
      <div className="conv active">
        <input
          className="conv-rename"
          autoFocus
          value={title}
          aria-label="Chat name"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setTitle(c.title);
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }
  return (
    <div className={`conv ${active ? 'active' : ''}`} ref={ref}>
      <button type="button" className="conv-btn" onClick={onOpen} onDoubleClick={() => setEditing(true)} title={c.title} aria-current={active ? 'page' : undefined}>
        {c.title}
      </button>
      <div className="menu-anchor">
        <button type="button" className="icon-btn conv-menu" aria-label={`Options for ${c.title}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <IconDots size={16} />
        </button>
        {menu && (
          <div className="menu down" role="menu" style={{ minWidth: 200 }}>
            {confirm ? (
              <>
                <div className="menu-title">Delete this chat?</div>
                <button type="button" role="menuitem" className="menu-item danger" onClick={() => (setMenu(false), onDelete())}>
                  <span className="t">Delete</span>
                </button>
                <button type="button" role="menuitem" className="menu-item" onClick={() => setConfirm(false)}>
                  <span className="t">Cancel</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" role="menuitem" className="menu-item" onClick={() => (setMenu(false), setEditing(true))}>
                  <span className="t">Rename</span>
                </button>
                <button type="button" role="menuitem" className="menu-item danger" onClick={() => setConfirm(true)}>
                  <span>
                    <span className="t">Delete</span>
                    <span className="h">Files already saved in pm/ stay</span>
                  </span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function Sidebar({
  projects,
  activeProjectId,
  activeConvId,
  conversations,
  onSelectProject,
  onOpenConv,
  onNewChat,
  onRenameConv,
  onDeleteConv,
  onAddProject,
  onSettings,
}: {
  projects: Project[];
  activeProjectId?: string;
  activeConvId?: string;
  conversations: Record<string, ConversationSummary[]>;
  onSelectProject: (id: string) => void;
  onOpenConv: (pid: string, cid: string) => void;
  onNewChat: () => void;
  onRenameConv: (pid: string, cid: string, t: string) => void;
  onDeleteConv: (pid: string, cid: string) => void;
  onAddProject: () => void;
  onSettings: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  return (
    <nav className="side" aria-label="Projects and chats">
      <div className="side-top">
        <HztlLogo className="side-logo" />
      </div>
      <div className="side-product">PM Hub</div>
      <button type="button" className="side-new" onClick={onNewChat} disabled={!activeProjectId}>
        <IconPlus size={16} /> New chat
      </button>
      <div className="side-scroll">
        <div className="side-section">
          <span>Projects</span>
          <button type="button" className="icon-btn" aria-label="Add a project" title="Add a project" onClick={onAddProject}>
            <IconPlus size={16} />
          </button>
        </div>
        {projects.length === 0 && <div className="side-empty" style={{ paddingLeft: 8 }}>No projects yet.</div>}
        {projects.map((p) => {
          const open = !collapsed[p.id];
          const convs = conversations[p.id] ?? [];
          return (
            <div className="proj" key={p.id}>
              <button
                type="button"
                className={`proj-head ${p.id === activeProjectId ? 'active' : ''}`}
                aria-expanded={open}
                onClick={() => {
                  if (p.id === activeProjectId) setCollapsed((c) => ({ ...c, [p.id]: open }));
                  else {
                    setCollapsed((c) => ({ ...c, [p.id]: false }));
                    onSelectProject(p.id);
                  }
                }}
              >
                <IconChevron size={14} style={{ transform: open ? 'rotate(90deg)' : undefined, flex: 'none' }} />
                <span className="grow">
                  <span className="name">{p.repo}</span>
                  <span className="owner">{p.owner}</span>
                </span>
              </button>
              {open && (
                <>
                  {convs.map((c) => (
                    <ConvItem
                      key={c.id}
                      c={c}
                      active={c.id === activeConvId}
                      onOpen={() => onOpenConv(p.id, c.id)}
                      onRename={(t) => onRenameConv(p.id, c.id, t)}
                      onDelete={() => onDeleteConv(p.id, c.id)}
                    />
                  ))}
                  {convs.length === 0 && <div className="side-empty">No chats yet</div>}
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="side-arc" aria-hidden="true" />
      <div className="side-foot">
        <button type="button" onClick={onAddProject}>
          <IconFolder size={16} /> Add project
        </button>
        <button type="button" onClick={onSettings}>
          <IconSettings size={16} /> Settings
        </button>
      </div>
    </nav>
  );
}
