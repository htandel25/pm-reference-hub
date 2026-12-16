import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { checkPmWrite, cleanExtension, datedFileName, isoDate, toRepoRelative } from './core/server/pmPaths.js';
import { updateIndexFile } from './core/server/pmFiles.js';
import { parseIndex } from './core/server/pmIndex.js';
import { discardFile, syncStatus } from './core/server/git.js';
import type { Project } from './core/shared/types.js';
import { FilingError, newPmTarget, readDocument, resolveSource, type SourceText } from './filing.js';
import { canWrite, FOLDER_NAMES, isFolder, ROLES, type FolderName, type RoleName } from './folders.js';
import { checkEntry, readEntries, type Issue } from './quality.js';

export interface EntryRequest {
  folder: string;
  title: string;
  /** The entry in markdown, starting with "# Title". */
  content?: string;
  /** A document on this computer to keep next to the entry (full path, or a file name in Downloads, Desktop or Documents). */
  source_path?: string;
  /** YYYY-MM-DD the entry is about. Defaults to today. */
  date?: string;
  index_line?: string;
  related_checked?: string[];
  supersedes?: string;
  go_ahead?: string;
}

export type EntryOutcome =
  | { status: 'added'; saved: string[]; index: string; superseded?: string; source?: string }
  | { status: 'refused'; issues: Issue[] }
  /** A document was given but no content yet: its text comes back so Claude can write the entry. */
  | { status: 'needs-content'; source: string; content: SourceText };

/** Who may write where, checked before anything else. */
export function checkFolder(role: RoleName | undefined, folder: string): FolderName {
  const f = folder.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (!isFolder(f)) throw new FilingError(`"${folder}" isn't one of the project-context folders: ${FOLDER_NAMES.join(', ')}.`);
  if (!role) throw new FilingError('No role is set for this project, so nothing can be added yet. Ask the person their role and call pc_connect with it.');
  if (!canWrite(role, f)) {
    throw new FilingError(`As ${ROLES[role].label} (${role}) you can add to ${ROLES[role].writes.join(', ')}, not ${f}/. Ask someone whose role covers ${f}/ to add it.`);
  }
  return f;
}

async function writeNew(repoRoot: string, abs: string, data: string): Promise<string> {
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const g = checkPmWrite(repoRoot, abs); // mkdir may have walked through a folder link
  if (!g.allowed) throw new FilingError(g.reason);
  await fsp.writeFile(abs, data, { flag: 'wx' });
  return toRepoRelative(repoRoot, abs);
}

async function copyNew(repoRoot: string, src: string, abs: string): Promise<string> {
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const g = checkPmWrite(repoRoot, abs);
  if (!g.allowed) throw new FilingError(g.reason);
  await fsp.copyFile(src, abs, fs.constants.COPYFILE_EXCL);
  return toRepoRelative(repoRoot, abs);
}

function withTitle(markdown: string, title: string): string {
  const t = markdown.replace(/\r\n/g, '\n').trim();
  return /^#\s/.test(t) ? t : `# ${title}\n\n${t}`;
}

function firstLine(markdown: string, fallback: string): string {
  for (const raw of markdown.split(/\r?\n/)) {
    const l = raw.replace(/^[-*>\s]+|^\d+\.\s+|\[[ x]\]\s*/g, '').trim();
    if (l && !l.startsWith('#') && !/^_.*_$/.test(l) && !/^\*\*\w+:\*\*/.test(l)) return l.length > 160 ? `${l.slice(0, 157)}…` : l;
  }
  return fallback;
}

/**
 * Add one entry to the project context: role check, quality filter, then the entry (and the original
 * document, if one was given) under a clean dated name that never overwrites, and a row in INDEX.md.
 * Every write goes through the same guard as PM Hub's, pointed at the context root.
 */
/** Files whose whole text can be read straight from disk, however long. */
const PLAIN_TEXT = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|log|eml|ics|ini|cfg|conf|env|sql|sh|ps1|js|ts)$/i;

export async function addEntry(projectPath: string, root: string, role: RoleName | undefined, req: EntryRequest, addedBy: string): Promise<EntryOutcome> {
  const repoRoot = fs.realpathSync.native(projectPath);
  const folder = checkFolder(role, req.folder);
  const title = req.title?.trim();
  if (!title) throw new FilingError('Give the entry a short title.');
  const date = isoDate(req.date || new Date());

  let source: string | undefined;
  let originalText: string | undefined;
  if (req.source_path) {
    source = resolveSource(req.source_path);
    const doc = await readDocument(source);
    // An original is only kept when all of it can be checked for secrets. Pictures can't be read as text;
    // they are kept as they are (documented in SETUP.md).
    if (doc.kind === 'unreadable') {
      throw new FilingError(`${path.basename(source)} can't be read (${doc.reason}), so it can't be checked for secrets and won't be kept. Write the entry from what the person tells you, without the original, or attach a PDF, Word or text version.`);
    }
    if (doc.kind === 'text') {
      originalText = doc.text;
      if (doc.truncated) {
        if (!PLAIN_TEXT.test(source)) throw new FilingError(`${path.basename(source)} is too long to check all of it for secrets, so it won't be kept. Write the entry without the original, or keep the document in SharePoint or Drive and link to it.`);
        originalText = await fsp.readFile(source, 'utf8');
      }
    }
    if (!req.content?.trim()) return { status: 'needs-content', source, content: doc };
  }
  const content = withTitle(req.content ?? '', title);

  const rootAbs = path.join(repoRoot, root);
  const existing = readEntries(rootAbs, root);
  let supersedes = rootPath(root, req.supersedes);
  if (supersedes) {
    const old = existing.find((e) => e.path.toLowerCase() === supersedes!.toLowerCase());
    if (!old) throw new FilingError(`There is no entry at ${supersedes} to replace. Use pc_search to find its path.`);
    supersedes = old.path;
    checkFolder(role, old.folder); // replacing marks the old entry, so the role must cover its folder too
  }

  const relatedChecked = req.related_checked?.map((r) => rootPath(root, r) ?? r);
  const issues = checkEntry({ folder, title, content, originalText, existing, relatedChecked, supersedes, goAhead: req.go_ahead, indexLine: req.index_line });
  if (issues.length) return { status: 'refused', issues };

  const saved: string[] = [];
  const entryAbs = newPmTarget(repoRoot, `${root}/${folder}/${datedFileName(title, '.md', date)}`);
  const entryRel = toRepoRelative(repoRoot, entryAbs);
  let body = content;
  if (source) {
    const ext = cleanExtension(path.extname(source));
    const stem = entryAbs.slice(0, entryAbs.length - 3);
    const orig = newPmTarget(repoRoot, ext === '.md' ? `${stem}-original.md` : `${stem}${ext}`);
    const origRel = await copyNew(repoRoot, source, orig);
    saved.push(origRel);
    body += `\n\n**Original:** [${path.posix.basename(origRel)}](${path.posix.basename(origRel)})`;
  }
  if (supersedes) body += `\n\n**Replaces:** [${path.posix.basename(supersedes)}](${path.posix.relative(path.posix.dirname(entryRel), supersedes)})`;
  if (req.go_ahead?.trim()) body += `\n\n_Added with the go-ahead of ${addedBy}: "${req.go_ahead.trim().replace(/\s+/g, ' ').slice(0, 300)}"_`;
  saved.unshift(await writeNew(repoRoot, entryAbs, `${body}\n`));

  if (supersedes) {
    const g = checkPmWrite(repoRoot, supersedes);
    if (!g.allowed) throw new FilingError(g.reason);
    await fsp.appendFile(g.absolute, replacedNote(date, supersedes, entryRel), 'utf8');
  }

  const index = await updateIndexFile(
    repoRoot,
    '',
    [{ path: entryRel, title, summary: req.index_line?.trim() || firstLine(content, title), date, category: folder }],
    addedBy,
  );
  return { status: 'added', saved, index, superseded: supersedes, source };
}

/** "decisions/x.md" or "project-context/decisions/x.md" -> "project-context/decisions/x.md" */
function rootPath(root: string, p: string | undefined): string | undefined {
  if (!p?.trim()) return undefined;
  const s = p.trim().replace(/\\/g, '/').replace(/^\.?\//, '');
  return s.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? s : `${root}/${s}`;
}

/** Run the checks without writing anything. */
export function checkOnly(projectPath: string, root: string, role: RoleName | undefined, req: EntryRequest): Issue[] {
  const repoRoot = fs.realpathSync.native(projectPath);
  const folder = checkFolder(role, req.folder);
  const content = withTitle(req.content ?? '', req.title?.trim() || 'Untitled');
  return checkEntry({
    folder,
    title: req.title ?? '',
    content,
    existing: readEntries(path.join(repoRoot, root), root),
    relatedChecked: req.related_checked?.map((r) => rootPath(root, r) ?? r),
    supersedes: rootPath(root, req.supersedes),
    goAhead: req.go_ahead,
    indexLine: req.index_line,
  });
}

export function describeIssues(issues: Issue[]): string {
  const label: Record<string, string> = { safe: 'Not safe', 'worth-keeping': 'Not worth keeping yet', complete: 'Incomplete', duplicate: 'Duplicate', related: 'Check related entries' };
  return ['Nothing was added. The quality filter found:', ...issues.map((i) => `- ${label[i.check]}: ${i.message}`)].join('\n');
}

/** The note added to an entry another one replaces. Discard removes exactly this text, nothing else. */
function replacedNote(date: string, oldRel: string, newRel: string): string {
  return `\n\n> **Replaced** on ${date} by [${path.posix.basename(newRel)}](${path.posix.relative(path.posix.dirname(oldRel), newRel)}).\n`;
}

/**
 * Take back an entry that isn't on GitHub yet (not committed): the entry, its original document, its
 * INDEX.md row, and the "Replaced" note it put on older entries. Anything already committed stays: to
 * change that, add a replacement (supersedes). Older entries are never restored from git: only the exact
 * note this entry added is cut out, so other pending changes to them (another entry's note) survive.
 */
export async function discardEntry(project: Project, root: string, role: RoleName | undefined, entryPath: string, addedBy: string): Promise<string[]> {
  const rel = rootPath(root, entryPath);
  if (!rel || !rel.toLowerCase().endsWith('.md') || /(^|\/)INDEX\.md$/i.test(rel)) throw new FilingError('Give the path of an entry (.md), e.g. from pc_status.');
  const folder = rel.slice(root.length + 1).split('/')[0];
  checkFolder(role, folder);
  const repoRoot = fs.realpathSync.native(project.path);
  const status = await syncStatus(project);
  const changed = new Map(status.changes.map((c) => [c.path.toLowerCase(), c]));
  const entry = changed.get(rel.toLowerCase());
  if (!entry || entry.kind !== 'added') {
    throw new FilingError(`${rel} isn't a new entry waiting on this computer${entry ? ' (it was changed, not added)' : ''}. What is already saved or on GitHub stays; to change it, add a replacement with supersedes.`);
  }
  const stem = entry.path.slice(0, -3);
  const undo = [entry.path];
  // its original document, saved next to it under the same name
  for (const c of status.changes) {
    if (c.path !== entry.path && c.kind === 'added' && (c.path.startsWith(`${stem}.`) || c.path === `${stem}-original.md`)) undo.push(c.path);
  }
  for (const p of undo) {
    const r = await discardFile(project, p);
    if (!r.ok) throw new FilingError(r.message);
  }
  // the "Replaced" note it put on older entries: any entry in the root carrying exactly that note
  const unmarked: string[] = [];
  for (const e of readEntries(path.join(repoRoot, root), root)) {
    // The note is new, so the entry it is on has an uncommitted change; committed entries are never touched.
    if (!['added', 'modified'].includes(changed.get(e.path.toLowerCase())?.kind ?? '')) continue;
    const link = path.posix.relative(path.posix.dirname(e.path), entry.path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\n\\n> \\*\\*Replaced\\*\\* on \\d{4}-\\d{2}-\\d{2} by \\[[^\\]\\n]*\\]\\(${link}\\)\\.\\n`, 'g');
    if (!re.test(e.body)) continue;
    const g = checkPmWrite(repoRoot, e.path);
    if (!g.allowed) throw new FilingError(g.reason);
    await fsp.writeFile(g.absolute, e.body.replace(re, ''), 'utf8');
    unmarked.push(e.path);
  }
  const index = await updateIndexFile(repoRoot, '', [], addedBy, [entry.path]);
  // An INDEX.md this entry created, now without rows, goes too.
  if (changed.get(index.toLowerCase())?.kind === 'added' && !parseIndex(fs.readFileSync(path.join(project.path, index), 'utf8')).entries.length) {
    await discardFile(project, index);
  }
  return [...undo, ...unmarked.map((u) => `${u} (its "Replaced" note removed)`)];
}
