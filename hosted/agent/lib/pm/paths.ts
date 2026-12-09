/**
 * Path rules for the hosted PM Hub. Everything works on repo-relative POSIX paths ("pm/meetings/x.md"):
 * the repo's files live in a Vercel Drive, so there is no local checkout and no symlinks to resolve.
 * Ported from app/src/server/pmPaths.ts.
 */

/** The only folder in a project repo that PM Hub (and its agent) may write to. */
export const PM_ROOT = "pm";

/** Turn any title into a short, clean, lowercase file-name stem ("Kick-off: Acme / Q1!" -> "kick-off-acme-q1"). */
export function slugify(input: string, maxLength = 60): string {
  const ascii = input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`]/g, "")
    .toLowerCase();
  let slug = ascii.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug.length > maxLength) {
    slug = slug.slice(0, maxLength);
    const cut = slug.lastIndexOf("-");
    if (cut > maxLength * 0.5) slug = slug.slice(0, cut);
    slug = slug.replace(/-+$/g, "");
  }
  return slug || "untitled";
}

/** Normalise a file extension: ".PDF" -> ".pdf", "tar.gz" -> ".gz", junk -> "". */
export function cleanExtension(ext: string): string {
  const e = ext.trim().toLowerCase().replace(/^.*\./, "");
  return /^[a-z0-9]{1,10}$/.test(e) ? `.${e}` : "";
}

/** YYYY-MM-DD for a date (UTC on the server), or validate one given as text. */
export function isoDate(d: Date | string = new Date()): string {
  if (typeof d === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.trim());
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    const parsed = new Date(d);
    if (!Number.isNaN(parsed.getTime())) return isoDate(parsed);
    return isoDate(new Date());
  }
  return d.toISOString().slice(0, 10);
}

/** A clean dated file name: "2026-12-09-kickoff-meeting.md". The title's leading date is not repeated. */
export function datedFileName(title: string, ext: string, date: Date | string = new Date()): string {
  const day = isoDate(date);
  let stem = slugify(title);
  if (stem.startsWith(day)) stem = stem.slice(day.length).replace(/^-+/, "") || "untitled";
  return `${day}-${stem}${cleanExtension(ext)}`;
}

/**
 * Clean a folder path the agent asked for, relative to pm/.
 * "Meetings/Client Calls" -> "meetings/client-calls"; "pm/briefs" -> "briefs"; ".." segments are dropped.
 */
export function cleanFolder(folder: string | undefined): string {
  if (!folder) return "";
  const parts = folder
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p && p !== "." && p !== "..");
  if (parts[0]?.toLowerCase() === PM_ROOT) parts.shift();
  return parts.map((p) => slugify(p, 40)).join("/");
}

/** Normalise a repo path: backslashes, "./", "a/../b", duplicate slashes. Returns null if it climbs above the root. */
export function normalizeRepoPath(p: string): string | null {
  const segs = p.replace(/\\/g, "/").split("/");
  const out: string[] = [];
  for (const s of segs) {
    if (s === "" || s === ".") continue;
    if (s === "..") {
      if (!out.length) return null;
      out.pop();
      continue;
    }
    out.push(s);
  }
  return out.join("/");
}

/** "pm/meetings/x.md" or "meetings/x.md" -> "pm/meetings/x.md" (no validation). */
export function pmRelative(p: string): string {
  const s = p.replace(/\\/g, "/").replace(/^\.?\//, "");
  return s.toLowerCase().startsWith(`${PM_ROOT}/`) ? s : `${PM_ROOT}/${s}`;
}

export interface GuardResult {
  allowed: boolean;
  /** Normalised repo-relative POSIX path, when it could be worked out. */
  path?: string;
  reason?: string;
}

const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The pm/-only write guard. A write is allowed only when the target, after normalising "..", backslashes and
 * case, is a file strictly inside pm/. Absolute paths, .git, control characters and over-long paths are refused.
 * Every write PM Hub makes to a project's Drive goes through this function.
 */
export function checkPmWrite(target: string): GuardResult {
  if (!target || typeof target !== "string") return { allowed: false, reason: "No file path was given." };
  if (CONTROL.test(target)) return { allowed: false, reason: "Invalid path." };
  const raw = target.replace(/\\/g, "/").trim();
  if (raw.startsWith("/") || /^[a-zA-Z]:/.test(raw) || raw.startsWith("~")) {
    return { allowed: false, reason: `PM Hub can only write inside the ${PM_ROOT}/ folder. "${target}" is an absolute path.` };
  }
  const norm = normalizeRepoPath(raw);
  if (norm === null) {
    return { allowed: false, reason: `PM Hub can only write inside the ${PM_ROOT}/ folder. "${target}" is outside the repo.` };
  }
  const segs = norm.split("/");
  if (segs.length < 2 || segs[0].toLowerCase() !== PM_ROOT) {
    return { allowed: false, path: norm, reason: `PM Hub can only write inside the ${PM_ROOT}/ folder. "${norm || target}" is outside it.` };
  }
  if (segs.some((s) => s.toLowerCase() === ".git")) return { allowed: false, path: norm, reason: "Writing into .git is never allowed." };
  if (norm.length > 400) return { allowed: false, path: norm, reason: "That path is too long." };
  // Keep the canonical lowercase "pm" prefix so pm/ and PM/ never become two folders.
  const canonical = [PM_ROOT, ...segs.slice(1)].join("/");
  return { allowed: true, path: canonical };
}

/** Pick a path that doesn't exist yet: x.md, x-2.md, x-3.md ... */
export function uniquePath(repoPath: string, exists: (p: string) => boolean): string {
  if (!exists(repoPath)) return repoPath;
  const slash = repoPath.lastIndexOf("/");
  const dot = repoPath.lastIndexOf(".");
  const ext = dot > slash ? repoPath.slice(dot) : "";
  const base = repoPath.slice(0, repoPath.length - ext.length);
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
    if (m && m[2] !== "." && m[2] !== "..") return { owner: m[1], repo: m[2] };
  }
  return null;
}
