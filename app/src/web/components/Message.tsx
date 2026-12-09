import { useState } from 'react';
import type { Attachment, ChatBlock, ChatMessage } from '../../shared/types';
import { formatBytes } from '../api';
import { Markdown } from './Markdown';
import { HBug, IconBlock, IconBook, IconCheck, IconChevron, IconFile, IconGlobe, IconSearch } from './icons';
import { MODELS } from '../../shared/types';

export function extLabel(name: string): { label: string; kind: 'img' | 'mail' | 'doc' } {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'].includes(ext)) return { label: ext.slice(0, 4), kind: 'img' };
  if (['eml', 'msg'].includes(ext)) return { label: ext, kind: 'mail' };
  return { label: (ext || 'file').slice(0, 4), kind: 'doc' };
}

export function AttachmentChip({ a, onRemove, state, previewUrl }: { a: Pick<Attachment, 'name' | 'size'>; onRemove?: () => void; state?: 'uploading' | 'failed'; previewUrl?: string }) {
  const e = extLabel(a.name);
  return (
    <span className={`att-chip ${state ?? ''}`} title={a.name}>
      {previewUrl ? <img className="thumb" src={previewUrl} alt="" /> : <span className={`ext ${e.kind}`}>{e.label}</span>}
      <span className="info">
        <span className="nm">{a.name}</span>
        <span className="sz">{state === 'uploading' ? 'Uploading…' : state === 'failed' ? 'Upload failed' : formatBytes(a.size)}</span>
      </span>
      {onRemove && (
        <button type="button" className="icon-btn x" aria-label={`Remove ${a.name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </span>
  );
}

function stepIcon(b: Extract<ChatBlock, { type: 'tool' }>) {
  if (!b.done) return <span className="spinner" />;
  if (b.isError) return <IconBlock size={16} />;
  const n = b.name;
  if (/save_reference|write_note|update_index|move_pm_file|^Write$|^Edit$/.test(n)) return <IconCheck size={16} />;
  if (/search_pm|Grep|Glob/.test(n)) return <IconSearch size={16} />;
  if (/WebFetch|WebSearch/.test(n)) return <IconGlobe size={16} />;
  if (/read_attachment|Read/.test(n)) return <IconBook size={16} />;
  return <IconFile size={16} />;
}

function ToolStep({ b, onOpenPath }: { b: Extract<ChatBlock, { type: 'tool' }>; onOpenPath: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  const saved = b.done && !b.isError && /^(Saved|Wrote|Updated|Moved|Edited)\b/.test(b.label);
  const savedPath = saved ? /(pm\/\S+)/.exec(b.label)?.[1]?.replace(/[).,]+$/, '') : undefined;
  return (
    <div className={`step ${saved ? 'saved' : ''} ${b.isError ? 'error' : ''}`}>
      <button type="button" className="step-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="ico">{stepIcon(b)}</span>
        <span className="lbl">{b.label}</span>
        <IconChevron size={14} className="chev" />
      </button>
      {open && (
        <div className="step-detail">
          {savedPath && (
            <button type="button" className="btn ghost small" style={{ marginBottom: 8 }} onClick={() => onOpenPath(savedPath)}>
              Open {savedPath.split('/').pop()}
            </button>
          )}
          <span className="k">Tool</span>
          {b.name}
          <span className="k">Input</span>
          {JSON.stringify(b.input, null, 2)}
          {b.result !== undefined && (
            <>
              <span className="k">Result</span>
              {b.result}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Group consecutive tool blocks so steps read as one compact list between paragraphs. */
function groupBlocks(blocks: ChatBlock[]): (ChatBlock | ChatBlock[])[] {
  const out: (ChatBlock | ChatBlock[])[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    if (b.type === 'tool') {
      if (Array.isArray(last)) last.push(b);
      else out.push([b]);
    } else out.push(b);
  }
  return out;
}

export function MessageView({ m, streaming, onOpenPath }: { m: ChatMessage; streaming: boolean; onOpenPath: (p: string) => void }) {
  if (m.role === 'user') {
    return (
      <div className="msg msg-user">
        {!!m.attachments?.length && (
          <div className="att-row">
            {m.attachments.map((a) => (
              <AttachmentChip key={a.id} a={a} />
            ))}
          </div>
        )}
        {m.text?.trim() && <div className="bubble">{m.text}</div>}
      </div>
    );
  }
  const blocks = m.blocks ?? [];
  const groups = groupBlocks(blocks);
  const empty = !blocks.length && !m.error;
  const model = MODELS.find((x) => x.id === m.model)?.label ?? m.model;
  return (
    <div className="msg msg-assistant">
      <div className="avatar" aria-hidden="true">
        <HBug />
      </div>
      <div className="assistant-body">
        {groups.map((g, i) =>
          Array.isArray(g) ? (
            <div className="steps" key={i}>
              {g.map((b) => (b.type === 'tool' ? <ToolStep key={b.id} b={b} onOpenPath={onOpenPath} /> : null))}
            </div>
          ) : g.type === 'text' ? (
            <Markdown key={i} text={g.text} onOpenPath={onOpenPath} />
          ) : null,
        )}
        {streaming && (empty || blocks[blocks.length - 1]?.type === 'tool') && (
          <div className="typing" aria-label="Claude is working">
            <i />
            <i />
            <i />
          </div>
        )}
        {m.error && (
          <div className="err-box" role="alert">
            <strong>Claude couldn't finish</strong>
            {m.error}
          </div>
        )}
        {m.stopped && <div className="stopped-note">Stopped.</div>}
        {!streaming && (
          <div className="msg-meta">
            {model}
            {m.effort ? ` · ${m.effort} effort` : ''}
          </div>
        )}
      </div>
    </div>
  );
}
