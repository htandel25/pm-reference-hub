import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { checkPmWrite, cleanFolder, cleanExtension, datedFileName, isoDate, PM_ROOT, toRepoRelative, uniquePath } from './pmPaths.js';
import { linkFromIndex, upsertIndex, type IndexEntry } from './pmIndex.js';
import { extractText } from './extract.js';
import type { Attachment, Project } from '../shared/types.js';

export const PM_SERVER = 'pm';
export const PM_TOOL_NAMES = ['read_attachment', 'save_reference', 'write_note', 'update_index', 'search_pm', 'move_pm_file'] as const;
export const pmToolId = (name: string) => `mcp__${PM_SERVER}__${name}`;

export interface PmToolContext {
  project: Project;
  attachments: Map<string, Attachment>;
  addedBy: string;
  /** Called after every file PM Hub writes, so the UI can refresh the sync indicator. */
  onWrite?: (repoRelative: string) => void;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

function resolveInPm(ctx: PmToolContext, repoRelative: string) {
  const g = checkPmWrite(ctx.project.path, repoRelative);
  if (!g.allowed) throw new Error(g.reason);
  return g;
}

/** "pm/meetings/x.md" or "meetings/x.md" -> "pm/meetings/x.md" */
function pmRelative(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/^\.?\//, '');
  return s.toLowerCase().startsWith(`${PM_ROOT}/`) ? s : `${PM_ROOT}/${s}`;
}

async function walk(dir: string, out: string[] = [], limit = 5000): Promise<string[]> {
  let entries: fs.Dirent[] = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (out.length >= limit) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out, limit);
    else out.push(p);
  }
  return out;
}

const TEXTISH = /\.(md|markdown|txt|csv|json|ya?ml|html?|eml)$/i;

/** Search pm/ by file name and text content. Pure enough to unit test with a temp folder. */
export async function searchPm(repoRoot: string, query: string, folder = ''): Promise<string> {
  const base = path.join(repoRoot, PM_ROOT, cleanFolder(folder));
  const files = await walk(base);
  if (!files.length) return `Nothing in ${toRepoRelative(repoRoot, base)}/ yet.`;
  const q = query.trim().toLowerCase();
  const rel = (f: string) => toRepoRelative(repoRoot, f);
  if (!q) {
    return [`${files.length} file(s) under ${toRepoRelative(repoRoot, base)}/:`, ...files.slice(0, 300).map((f) => `- ${rel(f)}`)].join('\n');
  }
  const words = q.split(/\s+/).filter(Boolean);
  const nameHits: string[] = [];
  const lineHits: string[] = [];
  for (const f of files) {
    const r = rel(f).toLowerCase();
    if (words.every((w) => r.includes(w))) nameHits.push(rel(f));
    if (!TEXTISH.test(f) || lineHits.length > 120) continue;
    let text = '';
    try {
      const stat = await fsp.stat(f);
      if (stat.size > 2_000_000) continue;
      text = await fsp.readFile(f, 'utf8');
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      const l = line.toLowerCase();
      if (words.some((w) => l.includes(w)) && lineHits.length <= 120) {
        lineHits.push(`${rel(f)}:${i + 1}: ${line.trim().slice(0, 240)}`);
      }
    });
  }
  const out: string[] = [];
  if (nameHits.length) out.push('Files whose name matches:', ...nameHits.slice(0, 50).map((n) => `- ${n}`));
  if (lineHits.length) out.push('Matching lines:', ...lineHits.slice(0, 120));
  return out.length ? out.join('\n') : `No matches for “${query}” in pm/.`;
}

/** Add or update entries in <indexFolder>/INDEX.md. Returns the index's repo-relative path. */
export async function updateIndexFile(
  repoRoot: string,
  indexFolder: string,
  entries: { path: string; title: string; summary: string; date?: string; category?: string }[],
  addedBy: string,
  remove: string[] = [],
): Promise<string> {
  const folder = cleanFolder(indexFolder);
  const indexRel = [PM_ROOT, folder, 'INDEX.md'].filter(Boolean).join('/');
  const g = checkPmWrite(repoRoot, indexRel);
  if (!g.allowed) throw new Error(g.reason);
  const current = fs.existsSync(g.absolute) ? await fsp.readFile(g.absolute, 'utf8') : '';
  const updates: IndexEntry[] = entries.map((e) => {
    const target = pmRelative(e.path);
    const link = linkFromIndex(indexRel, target);
    const category = e.category || link.split('/').slice(0, -1).join('/') || 'general';
    return {
      date: isoDate(e.date ?? new Date()),
      title: e.title.trim() || path.posix.basename(target),
      link,
      category,
      addedBy,
      summary: e.summary.trim(),
    };
  });
  const removeLinks = remove.map((r) => linkFromIndex(indexRel, pmRelative(r)));
  await fsp.mkdir(path.dirname(g.absolute), { recursive: true });
  await fsp.writeFile(g.absolute, upsertIndex(current, updates, removeLinks), 'utf8');
  return indexRel;
}

export function createPmServer(ctx: PmToolContext) {
  const root = ctx.project.path;

  const readAttachment = tool(
    'read_attachment',
    'Read the text of a file the PM attached in this conversation (docx, xlsx, eml, txt, csv, html...). For PDFs and images it tells you to use the Read tool on the staged path instead.',
    { attachment_id: z.string().describe('The id shown next to the attachment in the PM message') },
    async ({ attachment_id }) => {
      const a = ctx.attachments.get(attachment_id);
      if (!a) return fail(`No attachment with id ${attachment_id}. Known ids: ${[...ctx.attachments.keys()].join(', ') || 'none'}`);
      const r = await extractText(path.join(root, a.stagedPath));
      if (r.kind === 'text') return ok(`Text of ${a.name}${r.truncated ? ' (truncated)' : ''}:\n\n${r.text}`);
      if (r.kind === 'use-read-tool') return ok(`${r.reason} Path: ${a.stagedPath}`);
      return ok(r.reason);
    },
    { annotations: { readOnlyHint: true } },
  );

  const saveReference = tool(
    'save_reference',
    'Save an attached original file into pm/<folder>/ with a clean dated name (YYYY-MM-DD-short-title.ext). Never overwrites: adds -2, -3... if the name is taken. Returns the saved repo path.',
    {
      attachment_id: z.string(),
      folder: z.string().describe('Folder under pm/, e.g. "briefs", "meetings", "client-feedback", or "hub-test/meetings"'),
      title: z.string().describe('Short human title used for the file name, e.g. "Statement of work v2"'),
      date: z.string().optional().describe('YYYY-MM-DD the document is about (meeting date, sent date). Defaults to today.'),
    },
    async ({ attachment_id, folder, title, date }) => {
      const a = ctx.attachments.get(attachment_id);
      if (!a) return fail(`No attachment with id ${attachment_id}.`);
      const dir = cleanFolder(folder);
      if (!dir) return fail('Pick a folder under pm/ (for example "briefs").');
      const ext = cleanExtension(path.extname(a.name)) || cleanExtension(a.mime.split('/')[1] ?? '');
      try {
        const g = resolveInPm(ctx, `${PM_ROOT}/${dir}/${datedFileName(title, ext, date)}`);
        const dest = uniquePath(g.absolute);
        resolveInPm(ctx, dest);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.copyFile(path.join(root, a.stagedPath), dest);
        const rel = toRepoRelative(root, dest);
        ctx.onWrite?.(rel);
        return ok(`Saved ${rel}`);
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  );

  const writeNote = tool(
    'write_note',
    'Write a markdown file under pm/. Use it for pasted meeting notes, decisions, link cards and for the short summary that sits next to an original document (pass summary_of). To edit an existing file pass replace_path.',
    {
      content: z.string().describe('Full markdown content'),
      folder: z.string().optional().describe('Folder under pm/ for a new note, e.g. "meetings"'),
      title: z.string().optional().describe('Short title used for the dated file name'),
      date: z.string().optional().describe('YYYY-MM-DD; defaults to today'),
      summary_of: z.string().optional().describe('Repo path of the original this summarises, e.g. "pm/briefs/2026-12-09-sow.pdf"; the note is saved next to it with the same name and .md'),
      replace_path: z.string().optional().describe('Repo path of an existing file under pm/ to overwrite'),
    },
    async ({ content, folder, title, date, summary_of, replace_path }) => {
      try {
        let target: string;
        if (replace_path) {
          target = resolveInPm(ctx, pmRelative(replace_path)).absolute;
        } else if (summary_of) {
          const orig = resolveInPm(ctx, pmRelative(summary_of)).absolute;
          const ext = path.extname(orig);
          const stem = orig.slice(0, orig.length - ext.length);
          target = uniquePath(ext.toLowerCase() === '.md' ? `${stem}-summary.md` : `${stem}.md`);
        } else {
          const dir = cleanFolder(folder);
          if (!dir) return fail('Give a folder under pm/ (e.g. "meetings") or summary_of / replace_path.');
          target = uniquePath(resolveInPm(ctx, `${PM_ROOT}/${dir}/${datedFileName(title || 'note', '.md', date)}`).absolute);
        }
        resolveInPm(ctx, target);
        await fsp.mkdir(path.dirname(target), { recursive: true });
        const body = content.endsWith('\n') ? content : `${content}\n`;
        await fsp.writeFile(target, body, 'utf8');
        const rel = toRepoRelative(root, target);
        ctx.onWrite?.(rel);
        return ok(`${replace_path ? 'Updated' : 'Wrote'} ${rel}`);
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  );

  const updateIndex = tool(
    'update_index',
    'Add or update rows in INDEX.md, the catalogue of every reference (date, title + link, category, who added it, one-line summary). By default the index is pm/INDEX.md; if the PM told you to work inside a subfolder (e.g. pm/hub-test), pass index_folder so the index lives there. Call it after every save. Rows are matched by path, so calling it again updates a row.',
    {
      entries: z
        .array(
          z.object({
            path: z.string().describe('Repo path of the reference, e.g. "pm/meetings/2026-12-09-kickoff.md"'),
            title: z.string(),
            summary: z.string().describe('One line, plain language'),
            date: z.string().optional(),
            category: z.string().optional(),
          }),
        )
        .min(1),
      index_folder: z.string().optional().describe('Folder under pm/ that holds INDEX.md, e.g. "hub-test". Omit for pm/INDEX.md.'),
      remove_paths: z.array(z.string()).optional().describe('Repo paths whose rows should be removed (file deleted or moved)'),
    },
    async ({ entries, index_folder, remove_paths }) => {
      try {
        const rel = await updateIndexFile(root, index_folder ?? '', entries, ctx.addedBy, remove_paths);
        ctx.onWrite?.(rel);
        return ok(`Updated ${rel} (${entries.length} ${entries.length === 1 ? 'entry' : 'entries'})`);
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  );

  const search = tool(
    'search_pm',
    'Search everything under pm/ by file name and text. Use an empty query to list all files. Use it before answering questions about what is already filed.',
    { query: z.string(), folder: z.string().optional().describe('Limit to a folder under pm/') },
    async ({ query, folder }) => ok(await searchPm(root, query, folder ?? '')),
    { annotations: { readOnlyHint: true } },
  );

  const move = tool(
    'move_pm_file',
    'Move or rename a file inside pm/ (for re-filing). Both paths must be under pm/. Remember to update the index afterwards.',
    { from: z.string(), to: z.string().describe('New repo path under pm/') },
    async ({ from, to }) => {
      try {
        const src = resolveInPm(ctx, pmRelative(from)).absolute;
        const dest = uniquePath(resolveInPm(ctx, pmRelative(to)).absolute);
        resolveInPm(ctx, dest);
        if (!fs.existsSync(src)) return fail(`${from} doesn't exist.`);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.rename(src, dest);
        const rel = toRepoRelative(root, dest);
        ctx.onWrite?.(rel);
        return ok(`Moved ${toRepoRelative(root, src)} to ${rel}`);
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  );

  return createSdkMcpServer({
    name: PM_SERVER,
    version: '0.1.0',
    tools: [readAttachment, saveReference, writeNote, updateIndex, search, move],
  });
}
