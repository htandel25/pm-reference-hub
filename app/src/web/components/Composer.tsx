import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent } from 'react';
import { EFFORTS, MODELS, type Attachment, type Effort, type ModelId } from '../../shared/types';
import { api } from '../api';
import { AttachmentChip } from './Message';
import { IconBrain, IconCheck, IconChevronDown, IconGlobe, IconPaperclip, IconSend, IconSpark, IconStop } from './icons';

export interface PendingFile {
  key: string;
  name: string;
  size: number;
  state: 'uploading' | 'ready' | 'failed';
  attachment?: Attachment;
  previewUrl?: string;
}

export interface ComposerHandle {
  addFiles: (files: File[]) => void;
  setText: (t: string) => void;
  focus: () => void;
}

function screenshotName(file: File): string {
  if (file.name && file.name !== 'image.png' && file.name !== 'image.jpg') return file.name;
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  return `screenshot-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
}

function Picker<T extends string>({
  label,
  icon,
  title,
  value,
  options,
  onChange,
}: {
  label: string;
  icon: React.ReactNode;
  title: string;
  value: T;
  options: readonly { id: T; label: string; hint: string }[];
  onChange: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const current = options.find((o) => o.id === value);
  return (
    <div className="menu-anchor" ref={ref}>
      <button type="button" className="tool-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${current?.label}`} onClick={() => setOpen((o) => !o)}>
        {icon}
        {current?.label}
        <IconChevronDown size={14} />
      </button>
      {open && (
        <div className="menu up" role="menu">
          <div className="menu-title">{title}</div>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.id === value}
              className="menu-item"
              onClick={() => {
                onChange(o.id);
                setOpen(false);
              }}
            >
              <span className="check">{o.id === value ? <IconCheck size={16} /> : null}</span>
              <span>
                <span className="t">{o.label}</span>
                <span className="h">{o.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  projectId: string;
  running: boolean;
  disabled?: boolean;
  model: ModelId;
  effort: Effort;
  onModel: (m: ModelId) => void;
  onEffort: (e: Effort) => void;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  placeholder?: string;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  { projectId, running, disabled, model, effort, onModel, onEffort, onSend, onStop, placeholder },
  ref,
) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const ta = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const autosize = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  };
  useEffect(autosize, [text]);

  const addFiles = (list: File[]) => {
    if (!list.length) return;
    const items: PendingFile[] = list.map((f) => {
      const name = screenshotName(f);
      return {
        key: crypto.randomUUID(),
        name,
        size: f.size,
        state: 'uploading',
        previewUrl: f.type.startsWith('image/') && f.size < 15 * 1024 * 1024 ? URL.createObjectURL(f) : undefined,
      };
    });
    setFiles((cur) => [...cur, ...items]);
    list.forEach((f, i) => {
      const item = items[i];
      const renamed = item.name === f.name ? f : new File([f], item.name, { type: f.type });
      api
        .upload(projectId, [renamed])
        .then(([att]) => setFiles((cur) => cur.map((x) => (x.key === item.key ? { ...x, state: 'ready', attachment: att } : x))))
        .catch(() => setFiles((cur) => cur.map((x) => (x.key === item.key ? { ...x, state: 'failed' } : x))));
    });
  };

  useImperativeHandle(ref, () => ({
    addFiles,
    setText: (t: string) => {
      setText(t);
      setTimeout(() => ta.current?.focus(), 0);
    },
    focus: () => ta.current?.focus(),
  }));

  const uploading = files.some((f) => f.state === 'uploading');
  const ready = files.filter((f) => f.state === 'ready' && f.attachment).map((f) => f.attachment!);
  const canSend = !running && !disabled && !uploading && (text.trim().length > 0 || ready.length > 0);
  const links = [...new Set(text.match(/https?:\/\/[^\s<>()]+/g) ?? [])].slice(0, 4);

  const submit = () => {
    if (!canSend) return;
    onSend(text, ready);
    setText('');
    for (const f of files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    setFiles([]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="composer-wrap">
      <div className="composer">
        {(files.length > 0 || links.length > 0) && (
          <div className="att-strip">
            {files.map((f) => (
              <AttachmentChip
                key={f.key}
                a={{ name: f.name, size: f.size }}
                state={f.state === 'ready' ? undefined : f.state}
                previewUrl={f.previewUrl}
                onRemove={() => setFiles((cur) => cur.filter((x) => x.key !== f.key))}
              />
            ))}
            {links.map((l) => {
              let host = l;
              try {
                host = new URL(l).hostname.replace(/^www\./, '');
              } catch {
                /* keep raw */
              }
              return (
                <span className="link-chip" key={l} title={l}>
                  <IconGlobe size={14} /> Link: {host}
                </span>
              );
            })}
          </div>
        )}
        <label className="sr-only" htmlFor="composer-input">
          Message
        </label>
        <textarea
          id="composer-input"
          ref={ta}
          rows={1}
          value={text}
          disabled={disabled}
          placeholder={placeholder ?? 'Paste notes, a link or a question… or drop files here'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData.files ?? []);
            if (pasted.length) {
              e.preventDefault();
              addFiles(pasted);
            }
          }}
        />
        <div className="composer-bar">
          <button type="button" className="tool-btn" onClick={() => picker.current?.click()} disabled={disabled} title="Attach files">
            <IconPaperclip size={16} />
            Attach
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          <Picker label="Model" title="Model" icon={<IconSpark size={16} />} value={model} options={MODELS} onChange={onModel} />
          <Picker label="Effort" title="Effort" icon={<IconBrain size={16} />} value={effort} options={EFFORTS} onChange={onEffort} />
          <span className="grow" />
          {running ? (
            <button type="button" className="send-btn stop" onClick={onStop} aria-label="Stop" title="Stop">
              <IconStop size={16} />
            </button>
          ) : (
            <button type="button" className="send-btn" onClick={submit} disabled={!canSend} aria-label="Send" title={uploading ? 'Waiting for uploads…' : 'Send (Enter)'}>
              <IconSend size={18} />
            </button>
          )}
        </div>
      </div>
      <div className="composer-hint">Claude files things in your local copy only. Nothing reaches GitHub until you press Push in the Sync panel.</div>
    </div>
  );
});
