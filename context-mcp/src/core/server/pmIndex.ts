// Copied from app/src/server/pmIndex.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs. Do not edit here.
import path from 'node:path';

/** One reference in pm/INDEX.md. `link` is relative to the folder that holds the INDEX.md. */
export interface IndexEntry {
  date: string; // YYYY-MM-DD
  title: string;
  link: string;
  category: string;
  addedBy: string;
  summary: string;
}

export const INDEX_HEADER = [
  '# PM reference index',
  '',
  'A catalogue of every reference in this folder: briefs, SOWs, meeting notes, client feedback, decisions, links and assets.',
  'Kept up to date by [PM Hub](https://github.com/htandel25/pm-reference-hub). Newest first.',
  '',
];

const TABLE_HEAD = ['| Date | Reference | Category | Added by | Summary |', '| --- | --- | --- | --- | --- |'];

/** Escape a value for a single markdown table cell. */
export function cell(value: string): string {
  return value.replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function unescapeCell(value: string): string {
  return value.replace(/\\\|/g, '|').trim();
}

/** Split a table row on unescaped pipes. */
function splitRow(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith('|') || !t.endsWith('|')) return null;
  const inner = t.slice(1, -1);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      cur += '\\|';
      i++;
    } else if (ch === '|') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

const LINK_RE = /^\[(.*)\]\(<?([^)>]*)>?\)$/;

export function encodeLink(link: string): string {
  return link.split('/').map((s) => encodeURIComponent(s)).join('/');
}

export function decodeLink(link: string): string {
  try {
    return link.split('/').map((s) => decodeURIComponent(s)).join('/');
  } catch {
    return link;
  }
}

export interface ParsedIndex {
  preamble: string[];
  entries: IndexEntry[];
  /** Anything after the table, kept as is. */
  trailer: string[];
}

export function parseIndex(markdown: string): ParsedIndex {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const headAt = lines.findIndex((l) => /^\|\s*Date\s*\|\s*Reference\s*\|/i.test(l.trim()));
  if (headAt === -1) {
    const preamble = markdown.trim() ? lines : [...INDEX_HEADER];
    while (preamble.length && preamble[preamble.length - 1].trim() === '') preamble.pop();
    preamble.push('');
    return { preamble, entries: [], trailer: [] };
  }
  const preamble = lines.slice(0, headAt);
  const entries: IndexEntry[] = [];
  let i = headAt + 1;
  if (lines[i] && /^\|\s*:?-{3,}/.test(lines[i].trim())) i++;
  for (; i < lines.length; i++) {
    const cells = splitRow(lines[i]);
    if (!cells) break;
    const [date = '', ref = '', category = '', addedBy = '', summary = ''] = cells;
    const m = LINK_RE.exec(ref);
    entries.push({
      date,
      title: unescapeCell(m ? m[1] : ref),
      link: m ? decodeLink(m[2]) : '',
      category: unescapeCell(category),
      addedBy: unescapeCell(addedBy),
      summary: unescapeCell(summary),
    });
  }
  const trailer = lines.slice(i);
  while (trailer.length && trailer[0].trim() === '') trailer.shift();
  return { preamble, entries, trailer };
}

export function renderIndex(parsed: ParsedIndex): string {
  const sorted = [...parsed.entries].sort((a, b) =>
    a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? 1 : -1,
  );
  const rows = sorted.map(
    (e) =>
      `| ${cell(e.date)} | [${cell(e.title).replace(/[[\]]/g, '')}](${encodeLink(e.link)}) | ${cell(e.category)} | ${cell(e.addedBy)} | ${cell(e.summary)} |`,
  );
  const pre = [...parsed.preamble];
  while (pre.length && pre[pre.length - 1].trim() === '') pre.pop();
  const parts = [...pre, '', ...TABLE_HEAD, ...rows];
  if (parsed.trailer.length) parts.push('', ...parsed.trailer);
  let out = parts.join('\n');
  if (!out.endsWith('\n')) out += '\n';
  return out;
}

/**
 * Add or replace entries (matched by link) and return the new INDEX.md text.
 * Existing rows for other files are kept untouched, so concurrent edits merge line by line.
 */
export function upsertIndex(markdown: string, updates: IndexEntry[], removeLinks: string[] = []): string {
  const parsed = parseIndex(markdown);
  const key = (l: string) => l.replace(/^\.\//, '').toLowerCase();
  const drop = new Set(removeLinks.map(key));
  const byLink = new Map<string, IndexEntry>();
  for (const e of parsed.entries) if (!drop.has(key(e.link))) byLink.set(key(e.link), e);
  for (const u of updates) {
    const existing = byLink.get(key(u.link));
    byLink.set(key(u.link), existing ? { ...existing, ...u, addedBy: existing.addedBy || u.addedBy } : u);
  }
  parsed.entries = [...byLink.values()];
  return renderIndex(parsed);
}

/** Link from an index file to a target, both repo-relative ("pm/INDEX.md", "pm/briefs/x.pdf" -> "briefs/x.pdf"). */
export function linkFromIndex(indexRepoPath: string, targetRepoPath: string): string {
  return path.posix.relative(path.posix.dirname(indexRepoPath), targetRepoPath);
}
