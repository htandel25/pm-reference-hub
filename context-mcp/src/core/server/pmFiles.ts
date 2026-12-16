// Copied from app/src/server/pmFiles.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs. Do not edit here.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { checkPmWrite, cleanFolder, isoDate, PM_ROOT, toRepoRelative } from './pmPaths.js';
import { linkFromIndex, upsertIndex, type IndexEntry } from './pmIndex.js';

// Filing helpers shared by the app (pmTools.ts) and the PM Hub connector (mcp/). No Claude SDK here,
// so the connector can bundle this without it.

/** "pm/meetings/x.md" or "meetings/x.md" -> "pm/meetings/x.md" */
export function pmRelative(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/^\.?\//, '');
  return s.toLowerCase().startsWith(`${PM_ROOT}/`) ? s : `${PM_ROOT}/${s}`;
}

export async function walk(dir: string, out: string[] = [], limit = 5000): Promise<string[]> {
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

