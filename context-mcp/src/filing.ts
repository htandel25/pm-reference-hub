// Copied from mcp/src/filing.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs. Do not edit here.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkPmWrite, cleanExtension, cleanFolder, datedFileName, isoDate, PM_ROOT, toRepoRelative } from './core/server/pmPaths.js';
import { updateIndexFile } from './core/server/pmFiles.js';
import { extractText } from './core/server/extract.js';

/** Largest original the connector copies into pm/ (GitHub refuses files over 100 MB; keep well below). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export class FilingError extends Error {}

// ---------------- the pm/-only guard, for every write ----------------

/** True when anything (a file, a folder or a link, even a broken one) is at this path. */
function taken(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where a new file may go: inside pm/ (the same guard as the app, `checkPmWrite`: no "..", no absolute
 * paths elsewhere, no symlink or junction out of pm/, never .git), and never over an existing file.
 */
export function newPmTarget(repoRoot: string, repoRelative: string): string {
  const g = checkPmWrite(repoRoot, repoRelative);
  if (!g.allowed) throw new FilingError(g.reason);
  const ext = path.extname(g.absolute);
  const stem = g.absolute.slice(0, g.absolute.length - ext.length);
  let candidate = g.absolute;
  for (let i = 2; taken(candidate); i++) candidate = i < 1000 ? `${stem}-${i}${ext}` : `${stem}-${Date.now()}${ext}`;
  const again = checkPmWrite(repoRoot, candidate);
  if (!again.allowed) throw new FilingError(again.reason);
  return again.absolute;
}

/** Create a new file inside pm/. 'wx' refuses to write if something (or a link) appeared there meanwhile. */
async function writeNew(repoRoot: string, abs: string, data: string | Buffer): Promise<string> {
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  // mkdir may have walked through a folder link: check the final place once more before writing.
  const g = checkPmWrite(repoRoot, abs);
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

// ---------------- folders ----------------

/**
 * The folder a reference goes in, as a path under pm/: the PM's working subfolder (e.g. "hub-test")
 * plus the category ("meetings"). "pm/hub-test/meetings", "hub-test/meetings" and "meetings" all give
 * "hub-test/meetings" when the working subfolder is "hub-test".
 */
export function targetFolder(workRoot: string, folder: string | undefined, fallback: string): string {
  const root = cleanFolder(workRoot);
  const f = cleanFolder(folder) || fallback;
  if (!root) return f;
  return f === root || f.startsWith(`${root}/`) ? f : `${root}/${f}`;
}

function category(workRoot: string, folder: string): string {
  const root = cleanFolder(workRoot);
  return root && folder.startsWith(`${root}/`) ? folder.slice(root.length + 1) : folder;
}

// ---------------- the PM's original files ----------------

/** Folders searched when the PM gives just a file name (what they attached in the chat). */
export function sourceFolders(home = os.homedir()): string[] {
  const dirs = ['Downloads', 'Desktop', 'Documents', path.join('OneDrive', 'Desktop'), path.join('OneDrive', 'Documents')];
  return dirs.map((d) => path.join(home, d)).filter((d) => fs.existsSync(d));
}

function findByName(dir: string, name: string, depth: number, out: string[]): void {
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length > 20) return;
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name) out.push(p);
    else if (e.isDirectory() && depth > 0) findByName(p, name, depth - 1, out);
  }
}

/**
 * The PM's original file: a full path, or a bare file name looked up in Downloads, Desktop and Documents
 * (two folders deep). With several matches the newest wins.
 */
export function resolveSource(source: string, folders = sourceFolders()): string {
  const s = source.trim().replace(/^["']|["']$/g, '').replace(/^~(?=[\\/])/, os.homedir());
  if (!s) throw new FilingError('No file was given.');
  let abs: string | undefined;
  if (path.isAbsolute(s)) {
    abs = s;
  } else if (!/[\\/]/.test(s)) {
    const hits: string[] = [];
    for (const d of folders) findByName(d, s.toLowerCase(), 2, hits);
    hits.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    abs = hits[0];
    if (!abs) {
      throw new FilingError(
        `Couldn't find "${s}" in Downloads, Desktop or Documents on this computer. Ask the PM where the file is saved and pass its full path (for example C:\\Users\\name\\Downloads\\${s}).`,
      );
    }
  } else {
    throw new FilingError(`Give the full path of the file (for example C:\\Users\\name\\Downloads\\${path.basename(s)}), or just its name.`);
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    throw new FilingError(`There is no file at ${abs}.`);
  }
  if (!st.isFile()) throw new FilingError(`${abs} is a folder, not a file. File the documents in it one by one.`);
  if (st.size > MAX_FILE_BYTES) throw new FilingError(`${path.basename(abs)} is over 50 MB, too big to keep in GitHub. Put it in SharePoint or Drive and file a link instead.`);
  return abs;
}

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

export type SourceText =
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'image'; mimeType: string; data: string }
  | { kind: 'unreadable'; reason: string };

/** Readable content of a document: text for documents (PDF, Word, Excel, email, text), the picture for images. */
export async function readDocument(abs: string): Promise<SourceText> {
  const ext = path.extname(abs).toLowerCase();
  if (IMAGE_TYPES[ext]) {
    const size = fs.statSync(abs).size;
    if (size > 5 * 1024 * 1024) return { kind: 'unreadable', reason: 'The picture is too large to show here.' };
    return { kind: 'image', mimeType: IMAGE_TYPES[ext], data: (await fsp.readFile(abs)).toString('base64') };
  }
  if (ext === '.pdf') {
    try {
      const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(await fsp.readFile(abs)));
      const { text } = await pdfText(pdf, { mergePages: true });
      const t = String(text).replace(/\n{3,}/g, '\n\n').trim();
      if (!t) return { kind: 'unreadable', reason: 'This PDF has no text layer (probably a scan).' };
      return t.length > 60_000 ? { kind: 'text', text: t.slice(0, 60_000), truncated: true } : { kind: 'text', text: t, truncated: false };
    } catch (err) {
      return { kind: 'unreadable', reason: `Couldn't read the PDF: ${(err as Error).message}` };
    }
  }
  const r = await extractText(abs);
  if (r.kind === 'text') return { kind: 'text', text: r.text, truncated: r.truncated };
  return { kind: 'unreadable', reason: r.reason };
}

// ---------------- filing ----------------

export interface FileRequest {
  kind: 'file' | 'note' | 'link';
  title: string;
  /** Category folder, e.g. "meetings". Goes under the working subfolder. */
  folder?: string;
  /** YYYY-MM-DD the reference is about. */
  date?: string;
  /** kind=file: full path or file name of the original. */
  source_path?: string;
  /** kind=note: the PM's own words. kind=link: what the PM said about the link. */
  text?: string;
  /** kind=link */
  url?: string;
  /** The markdown summary Claude wrote (file, note) or the link card (link). */
  summary?: string;
  /** One line for INDEX.md. */
  index_line?: string;
}

export type FileOutcome =
  | { status: 'filed'; saved: string[]; index: string; source?: string }
  /** The document is readable but no summary was given: nothing saved; Claude reads this and calls again. */
  | { status: 'needs-summary'; source: string; content: SourceText };

function withTitle(markdown: string, title: string): string {
  const t = markdown.replace(/\r\n/g, '\n').trim();
  return /^#\s/.test(t) ? t : `# ${title}\n\n${t}`;
}

function firstLine(markdown: string, fallback: string): string {
  for (const raw of markdown.split(/\r?\n/)) {
    const l = raw.replace(/^[-*>\s]+|^\d+\.\s+|\[[ x]\]\s*/g, '').trim();
    if (l && !l.startsWith('#') && !/^_.*_$/.test(l) && !/^(date|source|added)\b/i.test(l)) return l.length > 160 ? `${l.slice(0, 157)}…` : l;
  }
  return fallback;
}

function isWebLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * File one reference into pm/ the PM Hub way: originals kept unchanged under a clean dated name,
 * a markdown summary next to them, notes and link cards as dated markdown, never overwriting,
 * and a row in INDEX.md (in the working subfolder when there is one). Every write is checked
 * against the pm/-only guard.
 */
export async function fileReference(projectPath: string, workRoot: string, req: FileRequest, addedBy: string): Promise<FileOutcome> {
  // The guard resolves short names (C:\Users\RUNNER~1) and links (/var -> /private/var); repo paths are
  // measured from the same resolved folder.
  const repoRoot = fs.realpathSync.native(projectPath);
  const title = req.title?.trim();
  if (!title) throw new FilingError('Give the reference a short title.');
  const date = isoDate(req.date || new Date());
  const saved: string[] = [];
  let indexTarget: string;
  let oneLine = req.index_line?.trim();
  let folder: string;
  let source: string | undefined;

  if (req.kind === 'file') {
    if (!req.source_path) throw new FilingError('Give source_path: the full path of the file on this computer, or its file name.');
    source = resolveSource(req.source_path);
    const summary = req.summary?.trim();
    if (!summary) {
      const content = await readDocument(source);
      if (content.kind === 'text') return { status: 'needs-summary', source, content };
      // Pictures and files that can't be read are kept with a one-line description in the index.
      if (!oneLine) {
        if (content.kind === 'image') return { status: 'needs-summary', source, content };
        oneLine = `${path.basename(source)} (kept as is; it can't be read)`;
      }
    }
    folder = targetFolder(workRoot, req.folder, IMAGE_TYPES[path.extname(source).toLowerCase()] ? 'assets' : '');
    if (!folder || folder === cleanFolder(workRoot)) throw new FilingError('Pick a folder for it, e.g. "briefs", "sows", "meetings", "emails" or "assets".');
    const ext = cleanExtension(path.extname(source));
    const orig = newPmTarget(repoRoot, `${PM_ROOT}/${folder}/${datedFileName(title, ext, date)}`);
    indexTarget = await copyNew(repoRoot, source, orig);
    saved.push(indexTarget);
    if (summary) {
      const stem = orig.slice(0, orig.length - path.extname(orig).length);
      const next = newPmTarget(repoRoot, ext === '.md' ? `${stem}-summary.md` : `${stem}.md`);
      saved.push(await writeNew(repoRoot, next, `${withTitle(summary, title)}\n`));
      oneLine ||= firstLine(summary, title);
    }
  } else if (req.kind === 'note') {
    const text = req.text?.trim();
    const summary = req.summary?.trim();
    if (!text && !summary) throw new FilingError('Give the note: text (the PM\'s words) and summary (your structured summary).');
    if (!summary) return { status: 'needs-summary', source: 'pasted note', content: { kind: 'text', text: text!, truncated: false } };
    folder = targetFolder(workRoot, req.folder, 'notes');
    let body = withTitle(summary, title);
    if (text && !body.includes('## Notes as written')) body += `\n\n## Notes as written\n\n${text}`;
    indexTarget = await writeNew(repoRoot, newPmTarget(repoRoot, `${PM_ROOT}/${folder}/${datedFileName(title, '.md', date)}`), `${body}\n`);
    saved.push(indexTarget);
    oneLine ||= firstLine(summary, title);
  } else if (req.kind === 'link') {
    const url = req.url?.trim() ?? '';
    if (!isWebLink(url)) throw new FilingError('Give the link as a full web address starting with https://');
    folder = targetFolder(workRoot, req.folder, 'links');
    const said = req.text?.trim();
    let card = req.summary?.trim()
      ? withTitle(req.summary, title)
      : [`# ${title}`, '', `**Link:** <${url}>`, `**Added:** ${date} by ${addedBy}`, ...(said ? ['', '## Why it matters', '', said] : [])].join('\n');
    if (!card.includes(url)) card = card.replace(/^(# .*)$/m, `$1\n\n**Link:** <${url}>`);
    indexTarget = await writeNew(repoRoot, newPmTarget(repoRoot, `${PM_ROOT}/${folder}/${datedFileName(title, '.md', date)}`), `${card}\n`);
    saved.push(indexTarget);
    oneLine ||= said ? firstLine(said, title) : firstLine(req.summary ?? '', `Link: ${new URL(url).hostname}`);
  } else {
    throw new FilingError('kind must be "file", "note" or "link".');
  }

  const index = await updateIndexFile(
    repoRoot,
    cleanFolder(workRoot),
    [{ path: indexTarget, title, summary: oneLine ?? title, date, category: category(workRoot, folder) }],
    addedBy,
  );
  return { status: 'filed', saved, index, source };
}

// ---------------- reading what is filed ----------------

/** A file under pm/ (or the project's top-level files) to read. Never anything outside the project. */
export function resolveProjectFile(repoRoot: string, p: string): string {
  const rel = p.replace(/\\/g, '/').replace(/^\.?\//, '');
  const root = fs.realpathSync.native(repoRoot);
  let abs: string;
  try {
    abs = fs.realpathSync.native(path.resolve(root, rel));
  } catch {
    throw new FilingError(`There is no ${rel} in the project.`);
  }
  const fold = (s: string) => (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s);
  const r = path.relative(fold(root), fold(abs));
  if (r === '' || r.startsWith('..') || path.isAbsolute(r)) throw new FilingError('Only files inside the project can be read.');
  if (r.split(path.sep).some((s) => s === '.git')) throw new FilingError('That is git\'s own folder.');
  if (!fs.statSync(abs).isFile()) throw new FilingError(`${rel} is a folder: use pm_list to see what is in it.`);
  return abs;
}
