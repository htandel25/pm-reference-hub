// Copied from app/src/server/pmPaths.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs (PM_ROOT made settable, see there). Do not edit here.
import path from 'node:path';
import fs from 'node:fs';

/** The only folder in a project repo that PM Hub (and its agent) may write to. */
export let PM_ROOT = 'pm';

/** Project Context connector: the project's context root ("project-context"), set per project. */
export function setPmRoot(root: string): void {
  PM_ROOT = root;
}

/** Turn any title into a short, clean, lowercase file-name stem ("Kick-off: Acme / Q1!" -> "kick-off-acme-q1"). */
export function slugify(input: string, maxLength = 60): string {
  const ascii = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/['’`]/g, '')
    .toLowerCase();
  let slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > maxLength) {
    slug = slug.slice(0, maxLength);
    const cut = slug.lastIndexOf('-');
    if (cut > maxLength * 0.5) slug = slug.slice(0, cut);
    slug = slug.replace(/-+$/g, '');
  }
  return slug || 'untitled';
}

/** Normalise a file extension: ".PDF" -> ".pdf", "tar.gz" -> ".gz", junk -> "". */
export function cleanExtension(ext: string): string {
  const e = ext.trim().toLowerCase().replace(/^.*\./, '');
  return /^[a-z0-9]{1,10}$/.test(e) ? `.${e}` : '';
}

/** YYYY-MM-DD for a date (local time), or validate one given as text. */
export function isoDate(d: Date | string = new Date()): string {
  if (typeof d === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.trim());
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    const parsed = new Date(d);
    if (!Number.isNaN(parsed.getTime())) return isoDate(parsed);
    return isoDate(new Date());
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** A clean dated file name: "2026-12-09-kickoff-meeting.md". The title's leading date is not repeated. */
export function datedFileName(title: string, ext: string, date: Date | string = new Date()): string {
  const day = isoDate(date);
  let stem = slugify(title);
  if (stem.startsWith(day)) stem = stem.slice(day.length).replace(/^-+/, '') || 'untitled';
  return `${day}-${stem}${cleanExtension(ext)}`;
}

/**
 * Clean a folder path the agent asked for, relative to pm/.
 * "Meetings/Client Calls" -> "meetings/client-calls"; "pm/briefs" -> "briefs"; ".." segments are dropped.
 */
export function cleanFolder(folder: string | undefined): string {
  if (!folder) return '';
  const parts = folder
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  if (parts[0]?.toLowerCase() === PM_ROOT) parts.shift();
  return parts.map((p) => slugify(p, 40)).join('/');
}

/** Repo-relative POSIX path ("pm/meetings/x.md") for an absolute path inside the repo. */
export function toRepoRelative(repoRoot: string, abs: string): string {
  return path.relative(repoRoot, abs).split(path.sep).join('/');
}

function samePathCase(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

/** Resolve symlinks for the longest existing prefix of a path, so a link inside pm/ can't point outside it. */
function realpathOfExistingPrefix(p: string): string {
  let current = p;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(current);
      return rest.length ? path.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return p;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * True when part of the path exists but can't be resolved: a link to something missing ("dangling").
 * Writing through one would create its target, which may be outside pm/, so the guard refuses it.
 */
function hasUnresolvableLink(p: string): boolean {
  let current = p;
  for (;;) {
    try {
      fs.realpathSync.native(current);
      return false;
    } catch {
      try {
        fs.lstatSync(current);
        return true;
      } catch {
        /* doesn't exist: look at the parent */
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

export interface GuardResult {
  allowed: boolean;
  /** Absolute, resolved path the write would go to. */
  absolute: string;
  /** Repo-relative POSIX path, when inside the repo. */
  relative?: string;
  reason?: string;
}

/**
 * The pm/-only write guard. A write is allowed only when the target resolves (after "..", symlinks and
 * case folding) to a file strictly inside <repoRoot>/pm/. Anything in .git is always refused.
 */
export function checkPmWrite(repoRoot: string, target: string): GuardResult {
  if (!target || typeof target !== 'string') {
    return { allowed: false, absolute: '', reason: 'No file path was given.' };
  }
  if (target.includes('\0')) return { allowed: false, absolute: target, reason: 'Invalid path.' };
  const rootReal = realpathOfExistingPrefix(path.resolve(repoRoot));
  const abs = path.resolve(rootReal, target);
  const real = realpathOfExistingPrefix(abs);
  const pmRoot = path.join(rootReal, PM_ROOT);

  const norm = (p: string) => (samePathCase() ? p.toLowerCase() : p);
  const rel = path.relative(norm(pmRoot), norm(real));
  const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  const relative = toRepoRelative(rootReal, real);

  if (!inside) {
    return {
      allowed: false,
      absolute: real,
      relative: relative.startsWith('..') ? undefined : relative,
      reason: `PM Hub can only write inside the ${PM_ROOT}/ folder. "${relative.startsWith('..') ? target : relative}" is outside it.`,
    };
  }
  if (hasUnresolvableLink(abs)) {
    return { allowed: false, absolute: real, relative, reason: `"${relative}" is a link to something that doesn't exist, so PM Hub won't write through it.` };
  }
  if (real.split(path.sep).some((seg) => seg.toLowerCase() === '.git')) {
    return { allowed: false, absolute: real, relative, reason: 'Writing into .git is never allowed.' };
  }
  return { allowed: true, absolute: real, relative };
}

/** Pick a path that doesn't exist yet: x.md, x-2.md, x-3.md ... */
export function uniquePath(absPath: string, exists: (p: string) => boolean = fs.existsSync): string {
  if (!exists(absPath)) return absPath;
  const ext = path.extname(absPath);
  const base = absPath.slice(0, absPath.length - ext.length);
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}${ext}`;
    if (!exists(candidate)) return candidate;
  }
  return `${base}-${Date.now()}${ext}`;
}

/** Parse "owner/repo" out of any GitHub link form. Returns null if it isn't a GitHub repo link. */
export function parseGitHubRepo(input: string): { owner: string; repo: string } | null {
  const s = input.trim();
  const patterns = [
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:[/?#].*)?$/,
    /^git@github\.com:([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/,
    /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m && m[2] !== '.' && m[2] !== '..') return { owner: m[1], repo: m[2] };
  }
  return null;
}
