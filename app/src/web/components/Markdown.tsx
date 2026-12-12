import { memo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return '';
}

function CodeBlock({ children, lang }: { children: ReactNode; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <pre>
      <div className="code-head">
        <span>{lang || 'text'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(textOf(children)).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {children}
    </pre>
  );
}

/** pm/ paths (as links or plain) open inside PM Hub; everything else opens in the browser. */
export function isPmPath(href: string | undefined): href is string {
  if (!href) return false;
  if (/^[a-z]+:/i.test(href) || href.startsWith('#')) return false;
  return /^(\.\/)?pm\//i.test(decodeURIComponent(href)) || /(^|\/)INDEX\.md$/i.test(href);
}

function resolveRelative(baseDir: string, href: string): string {
  const parts = baseDir ? baseDir.split('/') : [];
  for (const seg of decodeURIComponent(href).split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

export const Markdown = memo(function Markdown({ text, onOpenPath, baseDir }: { text: string; onOpenPath?: (p: string) => void; baseDir?: string }) {
  const components: Components = {
    a({ href, children }) {
      if (baseDir !== undefined && href && onOpenPath && !/^[a-z]+:/i.test(href) && !href.startsWith('#') && !/^(\.\/)?pm\//i.test(href)) {
        const p = resolveRelative(baseDir, href);
        return (
          <a href={`#${p}`} className="pm-link" title={`Open ${p}`} onClick={(e) => (e.preventDefault(), onOpenPath(p))}>
            {children}
          </a>
        );
      }
      if (isPmPath(href) && onOpenPath) {
        const p = decodeURIComponent(href).replace(/^\.\//, '');
        return (
          <a
            href={`#${p}`}
            className="pm-link"
            title={`Open ${p}`}
            onClick={(e) => {
              e.preventDefault();
              onOpenPath(p.startsWith('pm/') ? p : `pm/${p}`);
            }}
          >
            {children}
          </a>
        );
      }
      return (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      );
    },
    pre({ children }) {
      const child = Array.isArray(children) ? children[0] : children;
      const cls = (child as { props?: { className?: string } })?.props?.className ?? '';
      const lang = /language-(\w+)/.exec(cls)?.[1];
      return <CodeBlock lang={lang}>{children}</CodeBlock>;
    },
  };
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
