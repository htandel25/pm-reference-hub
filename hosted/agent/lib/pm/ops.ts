/**
 * What the PM tools do, written against the Workspace interface so they run the same on a Drive and in tests.
 * Ported from app/src/server/pmTools.ts. Every write goes through Workspace.write, which applies checkPmWrite.
 */
import { posix } from "node:path";
import { linkFromIndex, upsertIndex, type IndexEntry } from "./pm-index";
import { checkPmWrite, cleanExtension, cleanFolder, datedFileName, isoDate, PM_ROOT, pmRelative, uniquePath } from "./paths";
import type { Workspace } from "./workspace";

const TEXTISH = /\.(md|markdown|txt|csv|json|ya?ml|html?|eml)$/i;

function mustBeInPm(p: string): string {
  const g = checkPmWrite(p);
  if (!g.allowed || !g.path) throw new Error(g.reason);
  return g.path;
}

/** Search pm/ by file name and text content. */
export async function searchPm(ws: Workspace, query: string, folder = ""): Promise<string> {
  const prefix = [PM_ROOT, cleanFolder(folder)].filter(Boolean).join("/") + "/";
  const files = Object.keys(await ws.list())
    .filter((f) => f.startsWith(prefix))
    .sort();
  if (!files.length) return `Nothing in ${prefix} yet.`;
  const q = query.trim().toLowerCase();
  if (!q) return [`${files.length} file(s) under ${prefix}:`, ...files.slice(0, 300).map((f) => `- ${f}`)].join("\n");
  const words = q.split(/\s+/).filter(Boolean);
  const nameHits: string[] = [];
  const lineHits: string[] = [];
  for (const f of files) {
    if (words.every((w) => f.toLowerCase().includes(w))) nameHits.push(f);
    if (!TEXTISH.test(f) || lineHits.length > 120) continue;
    const bytes = await ws.read(f);
    if (!bytes || bytes.length > 2_000_000) continue;
    const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
    lines.forEach((line, i) => {
      const l = line.toLowerCase();
      if (words.some((w) => l.includes(w)) && lineHits.length <= 120) lineHits.push(`${f}:${i + 1}: ${line.trim().slice(0, 240)}`);
    });
  }
  const out: string[] = [];
  if (nameHits.length) out.push("Files whose name matches:", ...nameHits.slice(0, 50).map((n) => `- ${n}`));
  if (lineHits.length) out.push("Matching lines:", ...lineHits.slice(0, 120));
  return out.length ? out.join("\n") : `No matches for “${query}” in pm/.`;
}

async function existsFn(ws: Workspace) {
  const known = new Set(Object.keys(await ws.list()));
  return (p: string) => known.has(p);
}

/** Save an attached original as pm/<folder>/<date>-<title>.<ext>. Never overwrites. */
export async function saveReference(
  ws: Workspace,
  file: { name: string; mediaType?: string; bytes: Uint8Array },
  opts: { folder: string; title: string; date?: string },
): Promise<string> {
  const dir = cleanFolder(opts.folder);
  if (!dir) throw new Error('Pick a folder under pm/ (for example "briefs").');
  const ext = cleanExtension(posix.extname(file.name)) || cleanExtension((file.mediaType ?? "").split("/")[1] ?? "");
  const target = mustBeInPm(`${PM_ROOT}/${dir}/${datedFileName(opts.title, ext, opts.date)}`);
  const dest = uniquePath(target, await existsFn(ws));
  return ws.write(dest, file.bytes);
}

/** Write a markdown note: a new dated note, a summary next to an original, or a replacement of an existing file. */
export async function writeNote(
  ws: Workspace,
  opts: { content: string; folder?: string; title?: string; date?: string; summary_of?: string; replace_path?: string },
): Promise<{ path: string; replaced: boolean }> {
  const exists = await existsFn(ws);
  let target: string;
  if (opts.replace_path) {
    target = mustBeInPm(pmRelative(opts.replace_path));
  } else if (opts.summary_of) {
    const orig = mustBeInPm(pmRelative(opts.summary_of));
    const ext = posix.extname(orig);
    const stem = orig.slice(0, orig.length - ext.length);
    target = uniquePath(ext.toLowerCase() === ".md" ? `${stem}-summary.md` : `${stem}.md`, exists);
  } else {
    const dir = cleanFolder(opts.folder);
    if (!dir) throw new Error('Give a folder under pm/ (e.g. "meetings") or summary_of / replace_path.');
    target = uniquePath(mustBeInPm(`${PM_ROOT}/${dir}/${datedFileName(opts.title || "note", ".md", opts.date)}`), exists);
  }
  const body = opts.content.endsWith("\n") ? opts.content : `${opts.content}\n`;
  return { path: await ws.write(target, body), replaced: Boolean(opts.replace_path) };
}

/** Add or update entries in pm/<indexFolder>/INDEX.md. Returns the index's repo path. */
export async function updateIndexFile(
  ws: Workspace,
  indexFolder: string,
  entries: { path: string; title: string; summary: string; date?: string; category?: string }[],
  addedBy: string,
  remove: string[] = [],
): Promise<string> {
  const folder = cleanFolder(indexFolder);
  const indexRel = mustBeInPm([PM_ROOT, folder, "INDEX.md"].filter(Boolean).join("/"));
  const currentBytes = await ws.read(indexRel);
  const current = currentBytes ? new TextDecoder().decode(currentBytes) : "";
  const updates: IndexEntry[] = entries.map((e) => {
    const target = pmRelative(e.path);
    const link = linkFromIndex(indexRel, target);
    const category = e.category || link.split("/").slice(0, -1).join("/") || "general";
    return {
      date: isoDate(e.date ?? new Date()),
      title: e.title.trim() || posix.basename(target),
      link,
      category,
      addedBy,
      summary: e.summary.trim(),
    };
  });
  const removeLinks = remove.map((r) => linkFromIndex(indexRel, pmRelative(r)));
  return ws.write(indexRel, upsertIndex(current, updates, removeLinks));
}

/** Move or rename a file inside pm/. */
export async function movePmFile(ws: Workspace, from: string, to: string): Promise<{ from: string; to: string }> {
  const src = mustBeInPm(pmRelative(from));
  const exists = await existsFn(ws);
  if (!exists(src)) throw new Error(`${from} doesn't exist.`);
  const dest = uniquePath(mustBeInPm(pmRelative(to)), exists);
  const bytes = await ws.read(src);
  if (!bytes) throw new Error(`${from} doesn't exist.`);
  await ws.write(dest, bytes);
  await ws.remove(src);
  return { from: src, to: dest };
}
