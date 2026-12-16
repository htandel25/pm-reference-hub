/**
 * The quality filter: every entry is checked here before anything is written. It lives in the server
 * and not in Claude's instructions, so it runs on every write whatever the chat says.
 *
 * - safe: no secrets (never overridable)
 * - worth keeping: real content, not a placeholder (not overridable)
 * - complete: the folder's sections are there and filled in (not overridable)
 * - not a duplicate: needs the person's go-ahead, or supersedes
 * - no contradiction: entries on the same topic must have been read (related_checked) or be replaced (supersedes)
 */
import fs from 'node:fs';
import path from 'node:path';
import { FOLDERS, type FolderName, type FolderRule } from './folders.js';

export type CheckName = 'safe' | 'worth-keeping' | 'complete' | 'duplicate' | 'related';

export interface Issue {
  check: CheckName;
  message: string;
  /** Existing entries (repo-relative) this issue is about. */
  paths?: string[];
}

// ---------------- safe ----------------

const SECRET_PATTERNS: [string, RegExp][] = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['an API key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['an Azure storage key', /\bAccountKey=[A-Za-z0-9+/=]{20,}/i],
  ['a signed access token (SAS)', /[?&]sig=[A-Za-z0-9%+/=]{20,}/],
  ['a login token (JWT)', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['a connection string with a password', /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|redis|rediss|amqps?|mssql|sqlserver):\/\/[^:/\s]+:[^@\s]+@/i],
  ['a database password', /\b(?:Password|Pwd)\s*=\s*[^;\s]{4,}\s*;/i],
];

/** "password: hunter22", "api_key = abc...". Placeholders such as <ask Sam>, ${VAR}, *** or "in the vault" are fine. */
const ASSIGNED_SECRET = /\b(pass(?:word|wd|phrase)?|pwd|secret|client[_ -]?secret|api[_ -]?key|access[_ -]?key|auth[_ -]?token|token)\b[ \t]{0,3}[:=][ \t]{0,3}["'`]?([^\s"'`<>]{6,200})/gi;
const PLACEHOLDER_VALUE = /^(?:\$\{?[A-Z0-9_]+\}?|%[A-Z0-9_]+%|\*+|x{4,}|\.{3,}|changeme|redacted|hidden|none|null|n\/a|tbd|todo|example\S*|your[-_]?\S*)$/i;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function mask(s: string): string {
  return s.length <= 6 ? '***' : `${s.slice(0, 4)}…`;
}

/**
 * Pieces of a text to scan: each line, and very long lines in overlapping windows. Running the patterns
 * on bounded pieces keeps every scan linear, so a hostile entry can't freeze the server (one thread).
 */
function pieces(text: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  text.split('\n').forEach((l, i) => {
    if (l.length <= 1200) out.push({ line: i + 1, text: l });
    else for (let at = 0; at < l.length; at += 1000) out.push({ line: i + 1, text: l.slice(at, at + 1200) });
  });
  return out;
}

/** Secrets found in a text, described without repeating them. */
export function findSecrets(text: string, where = 'the entry'): string[] {
  const found: string[] = [];
  const parts = pieces(text);
  // A private key header spans no lines; everything else is matched within a piece.
  for (const [what, re] of SECRET_PATTERNS) {
    for (const p of parts) {
      const m = re.exec(p.text);
      if (m) {
        found.push(`${what} in ${where}, line ${p.line} (${mask(m[0])})`);
        break;
      }
    }
  }
  for (const p of parts) found.push(...assigned(p.text, p.line, where));
  return [...new Set(found)];
}

function assigned(text: string, line: number, where: string): string[] {
  const found: string[] = [];
  const lineOf = () => line;
  for (const m of text.matchAll(ASSIGNED_SECRET)) {
    const value = m[2].replace(/[.,;)]+$/, '');
    if (value.length < 6 || PLACEHOLDER_VALUE.test(value) || /^(?:in|see|ask|from|stored|kept)$/i.test(value)) continue;
    if (/^https?:\/\//i.test(value)) continue;
    found.push(`what looks like a ${m[1].toLowerCase()} in ${where}, line ${lineOf()} (${mask(value)})`);
  }
  for (const m of text.matchAll(/\b(?:\d[ -]?){12,18}\d\b/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits) && !/^(\d)\1+$/.test(digits)) {
      found.push(`what looks like a card number in ${where}, line ${lineOf()} (${mask(digits)})`);
    }
  }
  return found;
}

// ---------------- worth keeping, complete ----------------

const PLACEHOLDER_TEXT = /\b(lorem ipsum|tbd|todo|to be (?:added|written|confirmed)|fill (?:this )?in|placeholder|coming soon|test test)\b/gi;

/** The words of an entry without its headings and markdown. */
function proseWords(markdown: string): string[] {
  return markdown
    .replace(/<(?!https?:)[^<>\n]*>/g, ' ') // template placeholders such as <What was decided.>
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join(' ')
    .replace(/[`*_>#\-[\]()|]/g, ' ')
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w));
}

/** "Decision ##  " -> "Decision", without a regex that backtracks on long runs of spaces. */
function stripTrailingHashes(s: string): string {
  let end = s.length;
  while (end > 0 && (s[end - 1] === '#' || /\s/.test(s[end - 1]))) end--;
  return s.slice(0, end).trim();
}

/** "## Heading" sections of an entry with the text under each. */
export function sections(markdown: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string }[] = [];
  let cur: { heading: string; body: string } | undefined;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const h = /^##[ \t]/.test(line) ? stripTrailingHashes(line.slice(2)) : undefined;
    if (h !== undefined && h) {
      cur = { heading: h, body: '' };
      out.push(cur);
    } else if (/^#\s/.test(line)) {
      cur = undefined;
    } else if (cur) {
      cur.body += `${line}\n`;
    }
  }
  return out;
}

function hasText(body: string): boolean {
  if (/^\s*(?:[-*]\s*)?(?:tbd|todo|n\/a|none|\?+|\.\.\.)\s*$/i.test(body)) return false;
  return proseWords(body).filter((w) => !/^(?:tbd|todo|\.\.\.)$/i.test(w)).length >= 2;
}

export function checkWorthKeeping(content: string): Issue[] {
  const words = proseWords(content);
  if (words.length < 15) {
    return [{ check: 'worth-keeping', message: `There's too little here to be useful later (${words.length} words). Say what it is, why it matters and where it came from, or don't add it.` }];
  }
  const placeholders = content.match(PLACEHOLDER_TEXT) ?? [];
  if (placeholders.length && placeholders.length * 12 >= words.length) {
    return [{ check: 'worth-keeping', message: `It is mostly placeholders (${[...new Set(placeholders.map((p) => p.toLowerCase()))].join(', ')}). Add it when the content is known.` }];
  }
  return [];
}

export function checkComplete(folder: FolderName, content: string): Issue[] {
  const rule: FolderRule = FOLDERS[folder];
  const issues: Issue[] = [];
  if (!/^#\s+\S/m.test(content)) issues.push({ check: 'complete', message: 'Start the entry with a "# Title" line.' });
  const have = sections(content);
  for (const names of rule.sections) {
    const hit = have.find((s) => names.some((n) => s.heading.toLowerCase().startsWith(n.toLowerCase())));
    if (!hit) issues.push({ check: 'complete', message: `${folder}/ entries need a "## ${names[0]}" section${names.length > 1 ? ` (or ${names.slice(1).map((n) => `"${n}"`).join(', ')})` : ''}.` });
    else if (!hasText(hit.body)) issues.push({ check: 'complete', message: `The "## ${hit.heading}" section is empty or only a placeholder. Fill it in from the sources, or ask the person.` });
  }
  return issues;
}

// ---------------- duplicates and related entries ----------------

const STOP = new Set(
  'the and for with that this from are was were been have has had not but you your our its they them their what when where which who will would should could can may into onto over under about after before than then also only just very more most some such each other any all one two use used using how why page project'.split(' '),
);

export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  );
}

function shared(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const both = shared(a, b);
  return both / (a.size + b.size - both);
}

/** Share of the smaller set that is also in the larger one. */
export function overlap(a: Set<string>, b: Set<string>): number {
  return a.size && b.size ? shared(a, b) / Math.min(a.size, b.size) : 0;
}

export interface Existing {
  /** Repo-relative path, e.g. "project-context/decisions/2026-12-01-footer.md". */
  path: string;
  folder: string;
  title: string;
  body: string;
}

function titleOf(markdown: string, fallback: string): string {
  return /^#\s+(.+)$/m.exec(markdown)?.[1].trim() ?? fallback;
}

/** Every markdown entry under the context root (not INDEX.md), for the duplicate and topic checks. */
export function readEntries(rootAbs: string, rootRel: string, limit = 3000): Existing[] {
  const out: Existing[] = [];
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= limit || e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(abs, r);
      else if (e.isFile() && /\.md$/i.test(e.name) && e.name.toUpperCase() !== 'INDEX.MD') {
        try {
          if (fs.statSync(abs).size > 1_000_000) continue;
          const body = fs.readFileSync(abs, 'utf8');
          out.push({ path: r, folder: r.slice(rootRel.length + 1).split('/')[0], title: titleOf(body, e.name), body });
        } catch {
          /* unreadable: skip */
        }
      }
    }
  };
  walk(rootAbs, rootRel);
  return out;
}

const stripDate = (t: string) => t.replace(/^\d{4}-\d{2}-\d{2}[- ]?/, '');

export interface Similar {
  duplicates: Existing[];
  related: Existing[];
}

/**
 * Entries that are (nearly) the same as the new one, and entries on the same topic. Duplicates are only
 * looked for in the same folder; related entries anywhere in the context.
 */
export function findSimilar(folder: string, title: string, content: string, existing: Existing[]): Similar {
  const t = words(stripDate(title));
  const b = words(content);
  const duplicates: Existing[] = [];
  const related: { e: Existing; score: number }[] = [];
  for (const e of existing) {
    const te = words(stripDate(e.title));
    const be = words(e.body);
    const titleScore = jaccard(t, te);
    const bodyScore = jaccard(b, be);
    const sameTitle = stripDate(e.title).trim().toLowerCase() === stripDate(title).trim().toLowerCase();
    // Same topic, possibly opposite conclusions ("Search results pagination" vs "Search results infinite
    // scroll"): most of the shorter title's words, or a good share of the shorter text, are in the other.
    const sameTopic =
      titleScore >= 0.5 ||
      (shared(t, te) >= 2 && overlap(t, te) >= 0.6) ||
      bodyScore >= 0.3 ||
      (shared(b, be) >= 8 && overlap(b, be) >= 0.4 && bodyScore >= 0.15);
    if (e.folder === folder && (sameTitle || titleScore >= 0.8 || bodyScore >= 0.6)) duplicates.push(e);
    else if (sameTopic) related.push({ e, score: Math.max(titleScore, overlap(t, te), bodyScore) });
  }
  related.sort((x, y) => y.score - x.score);
  return { duplicates, related: related.slice(0, 8).map((r) => r.e) };
}

export interface CheckInput {
  folder: FolderName;
  title: string;
  content: string;
  /** Text of the attached original, when it could be read. */
  originalText?: string;
  existing: Existing[];
  /** Paths of related entries Claude read and found no contradiction with. */
  relatedChecked?: string[];
  /** The entry this one replaces. */
  supersedes?: string;
  /** The person's own words agreeing to keep a near-duplicate or to replace an entry. */
  goAhead?: string;
  /** The INDEX.md line; it is written to the repo too. */
  indexLine?: string;
}

/** Longest entry accepted: an entry is one topic, and every check stays quick. */
export const MAX_ENTRY_CHARS = 100_000;

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase() === b.toLowerCase();

/** Run every check. An empty list means the entry may be written. */
export function checkEntry(input: CheckInput): Issue[] {
  if (input.content.length > MAX_ENTRY_CHARS) {
    return [{ check: 'worth-keeping', message: `This is too long for one entry (${input.content.length.toLocaleString('en')} characters; the most is ${MAX_ENTRY_CHARS.toLocaleString('en')}). Split it into one entry per topic, and keep the full document as the original.` }];
  }
  const secrets = [
    ...findSecrets(`${input.title}\n${input.content}`),
    ...findSecrets(`${input.goAhead ?? ''}\n${input.indexLine ?? ''}`, 'the go-ahead or INDEX line'),
    ...(input.originalText ? findSecrets(input.originalText, 'the attached original') : []),
  ];
  const issues: Issue[] = secrets.length
    ? [{ check: 'safe', message: `This contains ${secrets.join('; ')}. Take it out and say where it is kept instead (for example "in the team vault"). This check can't be overridden.` }]
    : [];
  issues.push(...checkWorthKeeping(input.content), ...checkComplete(input.folder, input.content));

  const { duplicates, related } = findSimilar(input.folder, input.title, input.content, input.existing);
  const replaced = (e: Existing) => Boolean(input.supersedes && samePath(input.supersedes, e.path));
  const goAhead = Boolean(input.goAhead?.trim());
  const dups = duplicates.filter((e) => !replaced(e));
  if (dups.length && !goAhead) {
    issues.push({
      check: 'duplicate',
      message: `${input.folder}/ already has an entry on this: ${dups.map((d) => d.path).join(', ')}. Add to that one by replacing it (supersedes, with the person's go_ahead), or pass go_ahead with the person's own words if they want both.`,
      paths: dups.map((d) => d.path),
    });
  }
  const unchecked = related.filter((e) => !replaced(e) && !(input.relatedChecked ?? []).some((p) => samePath(p, e.path)));
  if (unchecked.length) {
    issues.push({
      check: 'related',
      message: `These entries are on the same topic: ${unchecked.map((e) => e.path).join(', ')}. Read them (pc_read). If none contradicts the new entry, add again with their paths in related_checked. If one does, ask the person which is right; if the new one is, pass supersedes with the old path and go_ahead with their words.`,
      paths: unchecked.map((e) => e.path),
    });
  }
  if (input.supersedes && !goAhead) {
    issues.push({ check: 'related', message: 'Replacing an entry needs the person\'s go-ahead: pass go_ahead with their own words.' });
  }
  return issues;
}
