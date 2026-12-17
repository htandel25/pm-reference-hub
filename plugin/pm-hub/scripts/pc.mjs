// Built from context-mcp/src/cli.ts by context-mcp/scripts/build-plugin.mjs (npm run plugin). Do not edit.
import { createRequire as __pcRequire } from 'node:module'; const require = __pcRequire(import.meta.url);

// src/cli.ts
import fs6 from "node:fs";

// src/core/server/pmPaths.ts
import path from "node:path";
import fs from "node:fs";
var PM_ROOT = "pm";
function setPmRoot(root) {
  PM_ROOT = root;
}
function slugify(input, maxLength = 60) {
  const ascii = input.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/['’`]/g, "").toLowerCase();
  let slug = ascii.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug.length > maxLength) {
    slug = slug.slice(0, maxLength);
    const cut = slug.lastIndexOf("-");
    if (cut > maxLength * 0.5) slug = slug.slice(0, cut);
    slug = slug.replace(/-+$/g, "");
  }
  return slug || "untitled";
}
function cleanExtension(ext) {
  const e = ext.trim().toLowerCase().replace(/^.*\./, "");
  return /^[a-z0-9]{1,10}$/.test(e) ? `.${e}` : "";
}
function isoDate(d = /* @__PURE__ */ new Date()) {
  if (typeof d === "string") {
    const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.trim());
    if (m2) return `${m2[1]}-${m2[2]}-${m2[3]}`;
    const parsed = new Date(d);
    if (!Number.isNaN(parsed.getTime())) return isoDate(parsed);
    return isoDate(/* @__PURE__ */ new Date());
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function datedFileName(title, ext, date = /* @__PURE__ */ new Date()) {
  const day = isoDate(date);
  let stem = slugify(title);
  if (stem.startsWith(day)) stem = stem.slice(day.length).replace(/^-+/, "") || "untitled";
  return `${day}-${stem}${cleanExtension(ext)}`;
}
function cleanFolder(folder) {
  if (!folder) return "";
  const parts = folder.replace(/\\/g, "/").split("/").map((p) => p.trim()).filter((p) => p && p !== "." && p !== "..");
  if (parts[0]?.toLowerCase() === PM_ROOT) parts.shift();
  return parts.map((p) => slugify(p, 40)).join("/");
}
function toRepoRelative(repoRoot, abs) {
  return path.relative(repoRoot, abs).split(path.sep).join("/");
}
function samePathCase() {
  return process.platform === "win32" || process.platform === "darwin";
}
function realpathOfExistingPrefix(p) {
  let current = p;
  const rest = [];
  for (; ; ) {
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
function hasUnresolvableLink(p) {
  let current = p;
  for (; ; ) {
    try {
      fs.realpathSync.native(current);
      return false;
    } catch {
      try {
        fs.lstatSync(current);
        return true;
      } catch {
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}
function checkPmWrite(repoRoot, target) {
  if (!target || typeof target !== "string") {
    return { allowed: false, absolute: "", reason: "No file path was given." };
  }
  if (target.includes("\0")) return { allowed: false, absolute: target, reason: "Invalid path." };
  const rootReal = realpathOfExistingPrefix(path.resolve(repoRoot));
  const abs = path.resolve(rootReal, target);
  const real = realpathOfExistingPrefix(abs);
  const pmRoot = path.join(rootReal, PM_ROOT);
  const norm = (p) => samePathCase() ? p.toLowerCase() : p;
  const rel = path.relative(norm(pmRoot), norm(real));
  const inside = rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  const relative = toRepoRelative(rootReal, real);
  if (!inside) {
    return {
      allowed: false,
      absolute: real,
      relative: relative.startsWith("..") ? void 0 : relative,
      reason: `PM Hub can only write inside the ${PM_ROOT}/ folder. "${relative.startsWith("..") ? target : relative}" is outside it.`
    };
  }
  if (hasUnresolvableLink(abs)) {
    return { allowed: false, absolute: real, relative, reason: `"${relative}" is a link to something that doesn't exist, so PM Hub won't write through it.` };
  }
  if (real.split(path.sep).some((seg) => seg.toLowerCase() === ".git")) {
    return { allowed: false, absolute: real, relative, reason: "Writing into .git is never allowed." };
  }
  return { allowed: true, absolute: real, relative };
}

// src/entries.ts
import fs5 from "node:fs";
import fsp4 from "node:fs/promises";
import path7 from "node:path";

// src/core/server/pmFiles.ts
import fs2 from "node:fs";
import fsp from "node:fs/promises";
import path3 from "node:path";

// src/core/server/pmIndex.ts
import path2 from "node:path";
var INDEX_HEADER = [
  "# PM reference index",
  "",
  "A catalogue of every reference in this folder: briefs, SOWs, meeting notes, client feedback, decisions, links and assets.",
  "Kept up to date by [PM Hub](https://github.com/htandel25/pm-reference-hub). Newest first.",
  ""
];
var TABLE_HEAD = ["| Date | Reference | Category | Added by | Summary |", "| --- | --- | --- | --- | --- |"];
function cell(value) {
  return value.replace(/\r?\n+/g, " ").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}
function unescapeCell(value) {
  return value.replace(/\\\|/g, "|").trim();
}
function splitRow(line) {
  const t = line.trim();
  if (!t.startsWith("|") || !t.endsWith("|")) return null;
  const inner = t.slice(1, -1);
  const out = [];
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\" && inner[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (ch === "|") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}
var LINK_RE = /^\[(.*)\]\(<?([^)>]*)>?\)$/;
function encodeLink(link) {
  return link.split("/").map((s) => encodeURIComponent(s)).join("/");
}
function decodeLink(link) {
  try {
    return link.split("/").map((s) => decodeURIComponent(s)).join("/");
  } catch {
    return link;
  }
}
function parseIndex(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headAt = lines.findIndex((l) => /^\|\s*Date\s*\|\s*Reference\s*\|/i.test(l.trim()));
  if (headAt === -1) {
    const preamble2 = markdown.trim() ? lines : [...INDEX_HEADER];
    while (preamble2.length && preamble2[preamble2.length - 1].trim() === "") preamble2.pop();
    preamble2.push("");
    return { preamble: preamble2, entries: [], trailer: [] };
  }
  const preamble = lines.slice(0, headAt);
  const entries = [];
  let i = headAt + 1;
  if (lines[i] && /^\|\s*:?-{3,}/.test(lines[i].trim())) i++;
  for (; i < lines.length; i++) {
    const cells = splitRow(lines[i]);
    if (!cells) break;
    const [date = "", ref = "", category = "", addedBy = "", summary = ""] = cells;
    const m = LINK_RE.exec(ref);
    entries.push({
      date,
      title: unescapeCell(m ? m[1] : ref),
      link: m ? decodeLink(m[2]) : "",
      category: unescapeCell(category),
      addedBy: unescapeCell(addedBy),
      summary: unescapeCell(summary)
    });
  }
  const trailer = lines.slice(i);
  while (trailer.length && trailer[0].trim() === "") trailer.shift();
  return { preamble, entries, trailer };
}
function renderIndex(parsed) {
  const sorted = [...parsed.entries].sort(
    (a, b) => a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? 1 : -1
  );
  const rows = sorted.map(
    (e) => `| ${cell(e.date)} | [${cell(e.title).replace(/[[\]]/g, "")}](${encodeLink(e.link)}) | ${cell(e.category)} | ${cell(e.addedBy)} | ${cell(e.summary)} |`
  );
  const pre = [...parsed.preamble];
  while (pre.length && pre[pre.length - 1].trim() === "") pre.pop();
  const parts = [...pre, "", ...TABLE_HEAD, ...rows];
  if (parsed.trailer.length) parts.push("", ...parsed.trailer);
  let out = parts.join("\n");
  if (!out.endsWith("\n")) out += "\n";
  return out;
}
function upsertIndex(markdown, updates, removeLinks = []) {
  const parsed = parseIndex(markdown);
  const key = (l) => l.replace(/^\.\//, "").toLowerCase();
  const drop = new Set(removeLinks.map(key));
  const byLink = /* @__PURE__ */ new Map();
  for (const e of parsed.entries) if (!drop.has(key(e.link))) byLink.set(key(e.link), e);
  for (const u of updates) {
    const existing = byLink.get(key(u.link));
    byLink.set(key(u.link), existing ? { ...existing, ...u, addedBy: existing.addedBy || u.addedBy } : u);
  }
  parsed.entries = [...byLink.values()];
  return renderIndex(parsed);
}
function linkFromIndex(indexRepoPath, targetRepoPath) {
  return path2.posix.relative(path2.posix.dirname(indexRepoPath), targetRepoPath);
}

// src/core/server/pmFiles.ts
function pmRelative(p) {
  const s = p.replace(/\\/g, "/").replace(/^\.?\//, "");
  return s.toLowerCase().startsWith(`${PM_ROOT}/`) ? s : `${PM_ROOT}/${s}`;
}
async function updateIndexFile(repoRoot, indexFolder, entries, addedBy, remove = []) {
  const folder = cleanFolder(indexFolder);
  const indexRel = [PM_ROOT, folder, "INDEX.md"].filter(Boolean).join("/");
  const g = checkPmWrite(repoRoot, indexRel);
  if (!g.allowed) throw new Error(g.reason);
  const current = fs2.existsSync(g.absolute) ? await fsp.readFile(g.absolute, "utf8") : "";
  const updates = entries.map((e) => {
    const target = pmRelative(e.path);
    const link = linkFromIndex(indexRel, target);
    const category = e.category || link.split("/").slice(0, -1).join("/") || "general";
    return {
      date: isoDate(e.date ?? /* @__PURE__ */ new Date()),
      title: e.title.trim() || path3.posix.basename(target),
      link,
      category,
      addedBy,
      summary: e.summary.trim()
    };
  });
  const removeLinks = remove.map((r) => linkFromIndex(indexRel, pmRelative(r)));
  await fsp.mkdir(path3.dirname(g.absolute), { recursive: true });
  await fsp.writeFile(g.absolute, upsertIndex(current, updates, removeLinks), "utf8");
  return indexRel;
}

// src/core/server/github.ts
var QUIET_ENV = { ...process.env, GCM_INTERACTIVE: "never", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", LANG: "C" };
var GH_ENV = { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_NO_UPDATE_NOTIFIER: "1" };

// src/core/server/git.ts
var GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  // never hang waiting for a username on a hidden terminal
  GIT_OPTIONAL_LOCKS: "0",
  LC_ALL: "C",
  // English messages, so errors can be explained in plain language
  LANG: "C"
};

// src/filing.ts
import fs3 from "node:fs";
import fsp3 from "node:fs/promises";
import os from "node:os";
import path5 from "node:path";

// src/core/server/extract.ts
import fsp2 from "node:fs/promises";
import path4 from "node:path";
var MAX_CHARS = 6e4;
function clip(text) {
  const t = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > MAX_CHARS ? { text: t.slice(0, MAX_CHARS), truncated: true } : { text: t, truncated: false };
}
function stripHtml(html) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
async function extractText(absPath) {
  const ext = path4.extname(absPath).toLowerCase();
  try {
    if ([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext)) {
      return { kind: "use-read-tool", reason: "Claude reads PDFs and images directly: use the Read tool on this path." };
    }
    if ([".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".yaml", ".yml", ".log", ".ics", ".vtt", ".srt"].includes(ext)) {
      return { kind: "text", ...clip(await fsp2.readFile(absPath, "utf8")) };
    }
    if ([".html", ".htm"].includes(ext)) {
      return { kind: "text", ...clip(stripHtml(await fsp2.readFile(absPath, "utf8"))) };
    }
    if (ext === ".docx") {
      const mammoth = await import("mammoth");
      const r = await mammoth.extractRawText({ path: absPath });
      return { kind: "text", ...clip(r.value) };
    }
    if (ext === ".xlsx") {
      const { default: ExcelJS } = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(absPath);
      const parts = [];
      wb.eachSheet((sheet) => {
        parts.push(`## Sheet: ${sheet.name}`);
        sheet.eachRow({ includeEmpty: false }, (row) => {
          const values = row.values.slice(1).map((v) => {
            if (v == null) return "";
            if (typeof v === "object") {
              const o = v;
              if (o.richText) return o.richText.map((r) => r.text).join("");
              if (o.text) return o.text;
              if (o.result !== void 0) return String(o.result);
              if (v instanceof Date) return v.toISOString().slice(0, 10);
              return "";
            }
            return String(v);
          });
          parts.push(values.join(" | "));
        });
      });
      return { kind: "text", ...clip(parts.join("\n")) };
    }
    if (ext === ".eml") {
      const { simpleParser } = await import("mailparser");
      const mail = await simpleParser(await fsp2.readFile(absPath));
      const addr = (a) => {
        if (!a) return "";
        const list = Array.isArray(a) ? a : [a];
        return list.map((x) => x.text ?? "").join(", ");
      };
      const header = [
        `From: ${addr(mail.from)}`,
        `To: ${addr(mail.to)}`,
        mail.cc ? `Cc: ${addr(mail.cc)}` : "",
        `Date: ${mail.date ? mail.date.toISOString() : ""}`,
        `Subject: ${mail.subject ?? ""}`,
        mail.attachments?.length ? `Attachments: ${mail.attachments.map((a) => a.filename).join(", ")}` : ""
      ].filter(Boolean).join("\n");
      const body = mail.text || (mail.html ? stripHtml(mail.html) : "");
      return { kind: "text", ...clip(`${header}

${body}`) };
    }
    if (ext === ".msg") {
      return {
        kind: "unsupported",
        reason: "Outlook .msg files can be kept but not read. Ask the PM to also paste the email text, or save it as .eml."
      };
    }
    if ([".pptx", ".doc", ".xls", ".ppt", ".zip", ".mp4", ".mov", ".mp3"].includes(ext)) {
      return { kind: "unsupported", reason: `PM Hub can keep ${ext} files but can't read inside them.` };
    }
    const buf = await fsp2.readFile(absPath);
    if (!buf.subarray(0, 4096).includes(0)) return { kind: "text", ...clip(buf.toString("utf8")) };
    return { kind: "unsupported", reason: `PM Hub can keep this file but can't read inside it.` };
  } catch (err) {
    return { kind: "unsupported", reason: `Couldn't read the file: ${err.message}` };
  }
}

// src/filing.ts
var MAX_FILE_BYTES = 50 * 1024 * 1024;
var FilingError = class extends Error {
};
function taken(p) {
  try {
    fs3.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}
function newPmTarget(repoRoot, repoRelative) {
  const g = checkPmWrite(repoRoot, repoRelative);
  if (!g.allowed) throw new FilingError(g.reason);
  const ext = path5.extname(g.absolute);
  const stem = g.absolute.slice(0, g.absolute.length - ext.length);
  let candidate = g.absolute;
  for (let i = 2; taken(candidate); i++) candidate = i < 1e3 ? `${stem}-${i}${ext}` : `${stem}-${Date.now()}${ext}`;
  const again = checkPmWrite(repoRoot, candidate);
  if (!again.allowed) throw new FilingError(again.reason);
  return again.absolute;
}
function sourceFolders(home = os.homedir()) {
  const dirs = ["Downloads", "Desktop", "Documents", path5.join("OneDrive", "Desktop"), path5.join("OneDrive", "Documents")];
  return dirs.map((d) => path5.join(home, d)).filter((d) => fs3.existsSync(d));
}
function findByName(dir, name, depth, out) {
  let entries = [];
  try {
    entries = fs3.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length > 20) return;
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path5.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name) out.push(p);
    else if (e.isDirectory() && depth > 0) findByName(p, name, depth - 1, out);
  }
}
function resolveSource(source, folders = sourceFolders()) {
  const s = source.trim().replace(/^["']|["']$/g, "").replace(/^~(?=[\\/])/, os.homedir());
  if (!s) throw new FilingError("No file was given.");
  let abs;
  if (path5.isAbsolute(s)) {
    abs = s;
  } else if (!/[\\/]/.test(s)) {
    const hits = [];
    for (const d of folders) findByName(d, s.toLowerCase(), 2, hits);
    hits.sort((a, b) => fs3.statSync(b).mtimeMs - fs3.statSync(a).mtimeMs);
    abs = hits[0];
    if (!abs) {
      throw new FilingError(
        `Couldn't find "${s}" in Downloads, Desktop or Documents on this computer. Ask the PM where the file is saved and pass its full path (for example C:\\Users\\name\\Downloads\\${s}).`
      );
    }
  } else {
    throw new FilingError(`Give the full path of the file (for example C:\\Users\\name\\Downloads\\${path5.basename(s)}), or just its name.`);
  }
  let st;
  try {
    st = fs3.statSync(abs);
  } catch {
    throw new FilingError(`There is no file at ${abs}.`);
  }
  if (!st.isFile()) throw new FilingError(`${abs} is a folder, not a file. File the documents in it one by one.`);
  if (st.size > MAX_FILE_BYTES) throw new FilingError(`${path5.basename(abs)} is over 50 MB, too big to keep in GitHub. Put it in SharePoint or Drive and file a link instead.`);
  return abs;
}
var IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
async function readDocument(abs) {
  const ext = path5.extname(abs).toLowerCase();
  if (IMAGE_TYPES[ext]) {
    const size = fs3.statSync(abs).size;
    if (size > 5 * 1024 * 1024) return { kind: "unreadable", reason: "The picture is too large to show here." };
    return { kind: "image", mimeType: IMAGE_TYPES[ext], data: (await fsp3.readFile(abs)).toString("base64") };
  }
  if (ext === ".pdf") {
    try {
      const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(await fsp3.readFile(abs)));
      const { text } = await pdfText(pdf, { mergePages: true });
      const t = String(text).replace(/\n{3,}/g, "\n\n").trim();
      if (!t) return { kind: "unreadable", reason: "This PDF has no text layer (probably a scan)." };
      return t.length > 6e4 ? { kind: "text", text: t.slice(0, 6e4), truncated: true } : { kind: "text", text: t, truncated: false };
    } catch (err) {
      return { kind: "unreadable", reason: `Couldn't read the PDF: ${err.message}` };
    }
  }
  const r = await extractText(abs);
  if (r.kind === "text") return { kind: "text", text: r.text, truncated: r.truncated };
  return { kind: "unreadable", reason: r.reason };
}

// src/folders.ts
var FOLDERS = {
  project: {
    holds: "Project facts: scope, goals, people and roles, timeline, environments, specs (FSDs), status.",
    sections: [],
    template: "# <Title>\n\n<What this is and why it matters, in plain words.>"
  },
  decisions: {
    holds: "Decisions that were made: what was decided, why, who agreed, when.",
    sections: [["Decision"], ["Why", "Reason", "Rationale", "Context"]],
    template: "# <Decision in a few words>\n\n## Decision\n<What was decided.>\n\n## Why\n<The reason, and what else was considered.>\n\n## Agreed by\n<Who, and when.>"
  },
  "how-to": {
    holds: "How to do a recurring task on this project, step by step.",
    sections: [["Steps", "How"]],
    template: "# How to <task>\n\n## Steps\n1. <step>\n2. <step>"
  },
  glossary: {
    holds: "One term per entry: what a word, acronym or name means on this project.",
    sections: [["Meaning", "Definition", "What it means"]],
    template: "# <Term>\n\n## Meaning\n<What it means here, and what it is not.>"
  },
  components: {
    holds: "One component or module per entry: what it is for and how to use it.",
    sections: [["Purpose", "What it does", "What it is"], ["Usage", "How to use", "Fields", "Options"]],
    template: "# <Component>\n\n## Purpose\n<What it is for.>\n\n## Usage\n<Fields, options, variants, and how to use them.>"
  },
  mistakes: {
    holds: "Mistakes made on this project so they are not made again: what happened, the fix, how to avoid it.",
    sections: [["What happened", "Problem"], ["Fix", "Fixed by", "Resolution"], ["Avoid", "How to avoid", "Prevention", "Lesson"]],
    template: "# <Mistake in a few words>\n\n## What happened\n<...>\n\n## Fix\n<...>\n\n## How to avoid it\n<...>"
  },
  patterns: {
    holds: "Approaches that work well here and should be reused.",
    sections: [["When to use", "When"], ["How", "Example"]],
    template: "# <Pattern>\n\n## When to use\n<...>\n\n## How\n<Steps or an example.>"
  },
  "qa-findings": {
    holds: "Problems found in testing: how to reproduce, what was expected, what happened.",
    sections: [["Steps", "Steps to reproduce", "Reproduce"], ["Expected"], ["Actual"]],
    template: "# <Finding in a few words>\n\n## Steps to reproduce\n1. <...>\n\n## Expected\n<...>\n\n## Actual\n<...>"
  },
  rules: {
    holds: "Rules everyone on the project follows, with the reason.",
    sections: [["Rule"], ["Why", "Reason"]],
    template: "# <Rule in a few words>\n\n## Rule\n<...>\n\n## Why\n<...>"
  }
};
var FOLDER_NAMES = Object.keys(FOLDERS);
var ROLES = {
  pm: { label: "Project manager", writes: ["project", "decisions", "how-to", "glossary"] },
  ba: { label: "Business analyst", writes: ["project", "decisions", "how-to", "glossary"] },
  strategy: { label: "Strategy", writes: ["project", "decisions", "glossary"] },
  content: { label: "Content author", writes: ["how-to", "glossary"] },
  "dev-lead": { label: "Dev lead", writes: ["decisions", "rules", "patterns", "components", "mistakes", "how-to", "glossary"] },
  dev: { label: "Developer", writes: ["components", "patterns", "mistakes", "how-to"] },
  qa: { label: "QA", writes: ["qa-findings", "mistakes", "how-to"] }
};
var ROLE_NAMES = Object.keys(ROLES);
function isFolder(f) {
  return Object.hasOwn(FOLDERS, f);
}
function isRole(r) {
  return Object.hasOwn(ROLES, r);
}
function canWrite(role, folder) {
  return ROLES[role].writes.includes(folder);
}
var DEFAULT_ROOT = "project-context";

// src/quality.ts
import fs4 from "node:fs";
import path6 from "node:path";
var SECRET_PATTERNS = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["an AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["an API key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/],
  ["a Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["an Azure storage key", /\bAccountKey=[A-Za-z0-9+/=]{20,}/i],
  ["a signed access token (SAS)", /[?&]sig=[A-Za-z0-9%+/=]{20,}/],
  ["a login token (JWT)", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["a connection string with a password", /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|redis|rediss|amqps?|mssql|sqlserver):\/\/[^:/\s]+:[^@\s]+@/i],
  ["a database password", /\b(?:Password|Pwd)\s*=\s*[^;\s]{4,}\s*;/i]
];
var ASSIGNED_SECRET = /\b(pass(?:word|wd|phrase)?|pwd|secret|client[_ -]?secret|api[_ -]?key|access[_ -]?key|auth[_ -]?token|token)\b[ \t]{0,3}[:=][ \t]{0,3}["'`]?([^\s"'`<>]{6,200})/gi;
var PLACEHOLDER_VALUE = /^(?:\$\{?[A-Z0-9_]+\}?|%[A-Z0-9_]+%|\*+|x{4,}|\.{3,}|changeme|redacted|hidden|none|null|n\/a|tbd|todo|example\S*|your[-_]?\S*)$/i;
function luhn(digits) {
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
function mask(s) {
  return s.length <= 6 ? "***" : `${s.slice(0, 4)}\u2026`;
}
function pieces(text) {
  const out = [];
  text.split("\n").forEach((l, i) => {
    if (l.length <= 1200) out.push({ line: i + 1, text: l });
    else for (let at = 0; at < l.length; at += 1e3) out.push({ line: i + 1, text: l.slice(at, at + 1200) });
  });
  return out;
}
function findSecrets(text, where = "the entry") {
  const found = [];
  const parts = pieces(text);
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
function assigned(text, line, where) {
  const found = [];
  const lineOf = () => line;
  for (const m of text.matchAll(ASSIGNED_SECRET)) {
    const value = m[2].replace(/[.,;)]+$/, "");
    if (value.length < 6 || PLACEHOLDER_VALUE.test(value) || /^(?:in|see|ask|from|stored|kept)$/i.test(value)) continue;
    if (/^https?:\/\//i.test(value)) continue;
    found.push(`what looks like a ${m[1].toLowerCase()} in ${where}, line ${lineOf()} (${mask(value)})`);
  }
  for (const m of text.matchAll(/\b(?:\d[ -]?){12,18}\d\b/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits) && !/^(\d)\1+$/.test(digits)) {
      found.push(`what looks like a card number in ${where}, line ${lineOf()} (${mask(digits)})`);
    }
  }
  return found;
}
var PLACEHOLDER_TEXT = /\b(lorem ipsum|tbd|todo|to be (?:added|written|confirmed)|fill (?:this )?in|placeholder|coming soon|test test)\b/gi;
function proseWords(markdown) {
  return markdown.replace(/<(?!https?:)[^<>\n]*>/g, " ").split("\n").filter((l) => !/^\s*#/.test(l)).join(" ").replace(/[`*_>#\-[\]()|]/g, " ").split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
}
function stripTrailingHashes(s) {
  let end = s.length;
  while (end > 0 && (s[end - 1] === "#" || /\s/.test(s[end - 1]))) end--;
  return s.slice(0, end).trim();
}
function sections(markdown) {
  const out = [];
  let cur;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const h = /^##[ \t]/.test(line) ? stripTrailingHashes(line.slice(2)) : void 0;
    if (h !== void 0 && h) {
      cur = { heading: h, body: "" };
      out.push(cur);
    } else if (/^#\s/.test(line)) {
      cur = void 0;
    } else if (cur) {
      cur.body += `${line}
`;
    }
  }
  return out;
}
function hasText(body) {
  if (/^\s*(?:[-*]\s*)?(?:tbd|todo|n\/a|none|\?+|\.\.\.)\s*$/i.test(body)) return false;
  return proseWords(body).filter((w) => !/^(?:tbd|todo|\.\.\.)$/i.test(w)).length >= 2;
}
function checkWorthKeeping(content) {
  const words2 = proseWords(content);
  if (words2.length < 15) {
    return [{ check: "worth-keeping", message: `There's too little here to be useful later (${words2.length} words). Say what it is, why it matters and where it came from, or don't add it.` }];
  }
  const placeholders = content.match(PLACEHOLDER_TEXT) ?? [];
  if (placeholders.length && placeholders.length * 12 >= words2.length) {
    return [{ check: "worth-keeping", message: `It is mostly placeholders (${[...new Set(placeholders.map((p) => p.toLowerCase()))].join(", ")}). Add it when the content is known.` }];
  }
  return [];
}
function checkComplete(folder, content) {
  const rule = FOLDERS[folder];
  const issues = [];
  if (!/^#\s+\S/m.test(content)) issues.push({ check: "complete", message: 'Start the entry with a "# Title" line.' });
  const have = sections(content);
  for (const names of rule.sections) {
    const hit = have.find((s) => names.some((n) => s.heading.toLowerCase().startsWith(n.toLowerCase())));
    if (!hit) issues.push({ check: "complete", message: `${folder}/ entries need a "## ${names[0]}" section${names.length > 1 ? ` (or ${names.slice(1).map((n) => `"${n}"`).join(", ")})` : ""}.` });
    else if (!hasText(hit.body)) issues.push({ check: "complete", message: `The "## ${hit.heading}" section is empty or only a placeholder. Fill it in from the sources, or ask the person.` });
  }
  return issues;
}
var STOP = new Set(
  "the and for with that this from are was were been have has had not but you your our its they them their what when where which who will would should could can may into onto over under about after before than then also only just very more most some such each other any all one two use used using how why page project".split(" ")
);
function words(text) {
  return new Set(
    text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w))
  );
}
function shared(a, b) {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both;
}
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  const both = shared(a, b);
  return both / (a.size + b.size - both);
}
function overlap(a, b) {
  return a.size && b.size ? shared(a, b) / Math.min(a.size, b.size) : 0;
}
function titleOf(markdown, fallback) {
  return /^#\s+(.+)$/m.exec(markdown)?.[1].trim() ?? fallback;
}
function readEntries(rootAbs, rootRel, limit = 3e3) {
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try {
      entries = fs4.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= limit || e.name.startsWith(".")) continue;
      const abs = path6.join(dir, e.name);
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(abs, r);
      else if (e.isFile() && /\.md$/i.test(e.name) && e.name.toUpperCase() !== "INDEX.MD") {
        try {
          if (fs4.statSync(abs).size > 1e6) continue;
          const body = fs4.readFileSync(abs, "utf8");
          out.push({ path: r, folder: r.slice(rootRel.length + 1).split("/")[0], title: titleOf(body, e.name), body });
        } catch {
        }
      }
    }
  };
  walk(rootAbs, rootRel);
  return out;
}
var stripDate = (t) => t.replace(/^\d{4}-\d{2}-\d{2}[- ]?/, "");
function findSimilar(folder, title, content, existing) {
  const t = words(stripDate(title));
  const b = words(content);
  const duplicates = [];
  const related = [];
  for (const e of existing) {
    const te = words(stripDate(e.title));
    const be = words(e.body);
    const titleScore = jaccard(t, te);
    const bodyScore = jaccard(b, be);
    const sameTitle = stripDate(e.title).trim().toLowerCase() === stripDate(title).trim().toLowerCase();
    const sameTopic = titleScore >= 0.5 || shared(t, te) >= 2 && overlap(t, te) >= 0.6 || bodyScore >= 0.3 || shared(b, be) >= 8 && overlap(b, be) >= 0.4 && bodyScore >= 0.15;
    if (e.folder === folder && (sameTitle || titleScore >= 0.8 || bodyScore >= 0.6)) duplicates.push(e);
    else if (sameTopic) related.push({ e, score: Math.max(titleScore, overlap(t, te), bodyScore) });
  }
  related.sort((x, y) => y.score - x.score);
  return { duplicates, related: related.slice(0, 8).map((r) => r.e) };
}
var MAX_ENTRY_CHARS = 1e5;
var samePath = (a, b) => a.replace(/\\/g, "/").replace(/^\.?\//, "").toLowerCase() === b.toLowerCase();
function checkEntry(input) {
  if (input.content.length > MAX_ENTRY_CHARS) {
    return [{ check: "worth-keeping", message: `This is too long for one entry (${input.content.length.toLocaleString("en")} characters; the most is ${MAX_ENTRY_CHARS.toLocaleString("en")}). Split it into one entry per topic, and keep the full document as the original.` }];
  }
  const secrets = [
    ...findSecrets(`${input.title}
${input.content}`),
    ...findSecrets(`${input.goAhead ?? ""}
${input.indexLine ?? ""}`, "the go-ahead or INDEX line"),
    ...input.originalText ? findSecrets(input.originalText, "the attached original") : []
  ];
  const issues = secrets.length ? [{ check: "safe", message: `This contains ${secrets.join("; ")}. Take it out and say where it is kept instead (for example "in the team vault"). This check can't be overridden.` }] : [];
  issues.push(...checkWorthKeeping(input.content), ...checkComplete(input.folder, input.content));
  const { duplicates, related } = findSimilar(input.folder, input.title, input.content, input.existing);
  const replaced = (e) => Boolean(input.supersedes && samePath(input.supersedes, e.path));
  const goAhead = Boolean(input.goAhead?.trim());
  const dups = duplicates.filter((e) => !replaced(e));
  if (dups.length && !goAhead) {
    issues.push({
      check: "duplicate",
      message: `${input.folder}/ already has an entry on this: ${dups.map((d) => d.path).join(", ")}. Add to that one by replacing it (supersedes, with the person's go_ahead), or pass go_ahead with the person's own words if they want both.`,
      paths: dups.map((d) => d.path)
    });
  }
  const unchecked = related.filter((e) => !replaced(e) && !(input.relatedChecked ?? []).some((p) => samePath(p, e.path)));
  if (unchecked.length) {
    issues.push({
      check: "related",
      message: `These entries are on the same topic: ${unchecked.map((e) => e.path).join(", ")}. Read them (pc_read). If none contradicts the new entry, add again with their paths in related_checked. If one does, ask the person which is right; if the new one is, pass supersedes with the old path and go_ahead with their words.`,
      paths: unchecked.map((e) => e.path)
    });
  }
  if (input.supersedes && !goAhead) {
    issues.push({ check: "related", message: "Replacing an entry needs the person's go-ahead: pass go_ahead with their own words." });
  }
  return issues;
}

// src/entries.ts
function checkFolder(role, folder) {
  const f = folder.trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  if (!isFolder(f)) throw new FilingError(`"${folder}" isn't one of the project-context folders: ${FOLDER_NAMES.join(", ")}.`);
  if (!role) throw new FilingError("No role is set for this project, so nothing can be added yet. Ask the person their role and call pc_connect with it.");
  if (!canWrite(role, f)) {
    throw new FilingError(`As ${ROLES[role].label} (${role}) you can add to ${ROLES[role].writes.join(", ")}, not ${f}/. Ask someone whose role covers ${f}/ to add it.`);
  }
  return f;
}
async function writeNew(repoRoot, abs, data) {
  await fsp4.mkdir(path7.dirname(abs), { recursive: true });
  const g = checkPmWrite(repoRoot, abs);
  if (!g.allowed) throw new FilingError(g.reason);
  await fsp4.writeFile(abs, data, { flag: "wx" });
  return toRepoRelative(repoRoot, abs);
}
async function copyNew(repoRoot, src, abs) {
  await fsp4.mkdir(path7.dirname(abs), { recursive: true });
  const g = checkPmWrite(repoRoot, abs);
  if (!g.allowed) throw new FilingError(g.reason);
  await fsp4.copyFile(src, abs, fs5.constants.COPYFILE_EXCL);
  return toRepoRelative(repoRoot, abs);
}
function withTitle(markdown, title) {
  const t = markdown.replace(/\r\n/g, "\n").trim();
  return /^#\s/.test(t) ? t : `# ${title}

${t}`;
}
function firstLine(markdown, fallback) {
  for (const raw of markdown.split(/\r?\n/)) {
    const l = raw.replace(/^[-*>\s]+|^\d+\.\s+|\[[ x]\]\s*/g, "").trim();
    if (l && !l.startsWith("#") && !/^_.*_$/.test(l) && !/^\*\*\w+:\*\*/.test(l)) return l.length > 160 ? `${l.slice(0, 157)}\u2026` : l;
  }
  return fallback;
}
var PLAIN_TEXT = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|log|eml|ics|ini|cfg|conf|env|sql|sh|ps1|js|ts)$/i;
async function addEntry(projectPath, root, role, req, addedBy) {
  const repoRoot = fs5.realpathSync.native(projectPath);
  const folder = checkFolder(role, req.folder);
  const title = req.title?.trim();
  if (!title) throw new FilingError("Give the entry a short title.");
  const date = isoDate(req.date || /* @__PURE__ */ new Date());
  let source;
  let originalText;
  if (req.source_path) {
    source = resolveSource(req.source_path);
    const doc = await readDocument(source);
    if (doc.kind === "unreadable") {
      throw new FilingError(`${path7.basename(source)} can't be read (${doc.reason}), so it can't be checked for secrets and won't be kept. Write the entry from what the person tells you, without the original, or attach a PDF, Word or text version.`);
    }
    if (doc.kind === "text") {
      originalText = doc.text;
      if (doc.truncated) {
        if (!PLAIN_TEXT.test(source)) throw new FilingError(`${path7.basename(source)} is too long to check all of it for secrets, so it won't be kept. Write the entry without the original, or keep the document in SharePoint or Drive and link to it.`);
        originalText = await fsp4.readFile(source, "utf8");
      }
    }
    if (!req.content?.trim()) return { status: "needs-content", source, content: doc };
  }
  const content = withTitle(req.content ?? "", title);
  const rootAbs = path7.join(repoRoot, root);
  const existing = readEntries(rootAbs, root);
  let supersedes = rootPath(root, req.supersedes);
  if (supersedes) {
    const old = existing.find((e) => e.path.toLowerCase() === supersedes.toLowerCase());
    if (!old) throw new FilingError(`There is no entry at ${supersedes} to replace. Use pc_search to find its path.`);
    supersedes = old.path;
    checkFolder(role, old.folder);
  }
  const relatedChecked = req.related_checked?.map((r) => rootPath(root, r) ?? r);
  const issues = checkEntry({ folder, title, content, originalText, existing, relatedChecked, supersedes, goAhead: req.go_ahead, indexLine: req.index_line });
  if (issues.length) return { status: "refused", issues };
  const saved = [];
  const entryAbs = newPmTarget(repoRoot, `${root}/${folder}/${datedFileName(title, ".md", date)}`);
  const entryRel = toRepoRelative(repoRoot, entryAbs);
  let body = content;
  if (source) {
    const ext = cleanExtension(path7.extname(source));
    const stem = entryAbs.slice(0, entryAbs.length - 3);
    const orig = newPmTarget(repoRoot, ext === ".md" ? `${stem}-original.md` : `${stem}${ext}`);
    const origRel = await copyNew(repoRoot, source, orig);
    saved.push(origRel);
    body += `

**Original:** [${path7.posix.basename(origRel)}](${path7.posix.basename(origRel)})`;
  }
  if (supersedes) body += `

**Replaces:** [${path7.posix.basename(supersedes)}](${path7.posix.relative(path7.posix.dirname(entryRel), supersedes)})`;
  if (req.go_ahead?.trim()) body += `

_Added with the go-ahead of ${addedBy}: "${req.go_ahead.trim().replace(/\s+/g, " ").slice(0, 300)}"_`;
  saved.unshift(await writeNew(repoRoot, entryAbs, `${body}
`));
  if (supersedes) {
    const g = checkPmWrite(repoRoot, supersedes);
    if (!g.allowed) throw new FilingError(g.reason);
    await fsp4.appendFile(g.absolute, replacedNote(date, supersedes, entryRel), "utf8");
  }
  const index = await updateIndexFile(
    repoRoot,
    "",
    [{ path: entryRel, title, summary: req.index_line?.trim() || firstLine(content, title), date, category: folder }],
    addedBy
  );
  return { status: "added", saved, index, superseded: supersedes, source };
}
function rootPath(root, p) {
  if (!p?.trim()) return void 0;
  const s = p.trim().replace(/\\/g, "/").replace(/^\.?\//, "");
  return s.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? s : `${root}/${s}`;
}
function checkOnly(projectPath, root, role, req) {
  const repoRoot = fs5.realpathSync.native(projectPath);
  const folder = checkFolder(role, req.folder);
  const content = withTitle(req.content ?? "", req.title?.trim() || "Untitled");
  return checkEntry({
    folder,
    title: req.title ?? "",
    content,
    existing: readEntries(path7.join(repoRoot, root), root),
    relatedChecked: req.related_checked?.map((r) => rootPath(root, r) ?? r),
    supersedes: rootPath(root, req.supersedes),
    goAhead: req.go_ahead,
    indexLine: req.index_line
  });
}
function replacedNote(date, oldRel, newRel) {
  return `

> **Replaced** on ${date} by [${path7.posix.basename(newRel)}](${path7.posix.relative(path7.posix.dirname(oldRel), newRel)}).
`;
}

// src/state.ts
function cleanRoot(input) {
  const parts = (input ?? "").replace(/\\/g, "/").split("/").map(
    (p) => p.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").replace(/[.-]+$/, "")
    // Windows ignores trailing dots: ".git." is .git
  ).filter((p) => p && p !== "." && p !== ".." && !/^\.+$/.test(p));
  if (parts.some((p) => p === ".git" || p.startsWith(".git"))) return DEFAULT_ROOT;
  return parts.join("/") || DEFAULT_ROOT;
}

// src/cli.ts
function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const value = argv[i + 1] ?? "";
    i++;
    if (key === "related-checked") out[key] = [...out[key] ?? [], value];
    else out[key] = value;
  }
  return out;
}
var LABEL = { safe: "Not safe", "worth-keeping": "Not worth keeping yet", complete: "Incomplete", duplicate: "Duplicate", related: "Check related entries" };
var refused = (issues) => ({ code: 3, out: ["REFUSED", ...issues.map((i) => `- ${LABEL[i.check]}: ${i.message}`)].join("\n") });
async function runCli(argv, stdin) {
  const [cmd, ...rest] = argv;
  if (cmd !== "add" && cmd !== "check") return { code: 1, out: "ERROR Usage: pc.mjs add|check --repo <dir> --role <role> --folder <folder> --title <title> (entry on stdin)" };
  const o = parse(rest);
  const str = (k) => typeof o[k] === "string" ? o[k] : void 0;
  const repo = str("repo");
  const role = str("role") ?? "";
  if (!repo || !fs6.existsSync(repo)) return { code: 1, out: `ERROR No project folder: ${repo ?? "(none given)"}` };
  if (!isRole(role)) return { code: 1, out: `ERROR "${role}" isn't a role. Roles: ${ROLE_NAMES.join(", ")}.` };
  const root = cleanRoot(str("root"));
  setPmRoot(root);
  const req = {
    folder: str("folder") ?? "",
    title: str("title") ?? "",
    content: stdin,
    date: str("date"),
    index_line: str("index-line"),
    related_checked: o["related-checked"] ?? void 0,
    supersedes: str("supersedes"),
    go_ahead: str("go-ahead")
  };
  try {
    if (cmd === "check") {
      const issues = checkOnly(repo, root, role, req);
      return issues.length ? refused(issues) : { code: 0, out: "OK All checks pass." };
    }
    const r = await addEntry(repo, root, role, req, str("added-by") || "someone");
    if (r.status === "refused") return refused(r.issues);
    if (r.status !== "added") return { code: 1, out: "ERROR Nothing was added." };
    return { code: 0, out: ["ADDED", ...r.saved.map((s) => `FILE=${s}`), `INDEX=${r.index}`, ...r.superseded ? [`REPLACED=${r.superseded}`] : []].join("\n") };
  } catch (err) {
    return { code: err instanceof FilingError ? 3 : 1, out: err instanceof FilingError ? `REFUSED
- ${err.message}` : `ERROR ${err.message}` };
  }
}
async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}
if (process.argv[1] && /pc\.mjs$|cli\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  const r = await runCli(process.argv.slice(2), await readStdin());
  process.stdout.write(`${r.out}
`);
  process.exitCode = r.code;
}
export {
  runCli
};
