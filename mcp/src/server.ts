import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { describeChangesForCommit, gitUserName, pushToGitHub, syncStatus, withProjectLock } from './core/server/git.js';
import { searchPm } from './core/server/pmFiles.js';
import { PM_ROOT } from './core/server/pmPaths.js';
import type { Project, SyncResult, SyncStatus } from './core/shared/types.js';
import { connect, describeProject, gitInstalled, NO_GIT, useAccount } from './connect.js';
import { FILING_RULES } from './filingRules.js';
import { fileReference, FilingError, readDocument, resolveProjectFile, type FileRequest } from './filing.js';
import { Connector } from './state.js';

export const VERSION = '0.1.0';

/** What Claude needs to know to use the connector; sent as the server's instructions and the pm-hub-rules prompt. */
export const CONNECTOR_GUIDE = `PM Hub files a project manager's references (documents, meeting notes, decisions, links) into the pm/ folder of their project's GitHub repo, then pushes them to GitHub.

How to use these tools:
- Start with pm_connect and the repo's GitHub link (once; it is remembered). If the PM says to work in a subfolder ("use pm/hub-test"), pass folder.
- You never write files yourself: pm_file does the saving. For each reference, read it, write the summary in the format below, pick the folder, then call pm_file once. pm_file keeps the original under a clean dated name, never overwrites, puts your summary next to it and updates INDEX.md.
- A file the PM attached in this chat: you can read it, but the original can only be kept if it is on this computer. Pass its file name as source_path (pm_file looks in Downloads, Desktop and Documents) or the full path the PM gives. If it isn't found, ask the PM where it is saved. If it only exists in the chat, file it as a note with your summary and say the original wasn't kept.
- A path or file name with no summary yet: call pm_file without summary; it returns the document's text without saving anything. Then call pm_file again with the summary.
- Nothing reaches GitHub until pm_push. After filing, say what was filed where and that it isn't on GitHub yet. pm_status shows what is waiting.
- Questions about the project: pm_list (search) and pm_read, then answer briefly and cite the pm/ paths you used.
- Never ask the PM for a GitHub token or password. Sign-in happens in the browser through Git Credential Manager when git first needs it.

Where this guide and the rules below differ (they were written for tools that write files directly), this guide wins: "save", "write" and "update INDEX.md" all happen through pm_file.

${FILING_RULES}`;

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Content[]; isError?: boolean };
const ok = (text: string, more: Content[] = []): ToolResult => ({ content: [{ type: 'text', text }, ...more] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

/** The app's git messages point at its own buttons; in chat the PM just asks Claude. */
export function forChat(message: string): string {
  return message
    .replace(/ \(Settings → GitHub\)/g, '')
    .replace(/ from Settings → GitHub/g, '')
    .replace(/Open Sync settings and switch this project to “Open a pull request”, then push again\./g, 'Ask Claude to push again: PM Hub will use a pull request instead.')
    .replace(/Choose “Keep my version and push” to overwrite just the clashing lines, or “Pull latest” and ask Claude to merge the two\./g, 'Ask Claude to push again keeping your version (keep_mine), or to look at both versions and merge them.')
    .replace(/Click “Push to GitHub” again/g, 'Ask Claude to push again');
}

const KIND_WORD: Record<string, string> = { added: 'new', modified: 'changed', deleted: 'deleted', renamed: 'renamed', untracked: 'new', conflicted: 'clashing' };

export function describeStatus(p: Project, s: SyncStatus): string {
  if (!s.ok) return `Couldn't read the project folder: ${s.fetchError ?? 'unknown problem'}`;
  const lines = [`${p.owner}/${p.repo}: ${s.label}.`];
  if (s.changes.length) {
    lines.push('', `Changed in pm/ and not pushed yet (${s.changes.length}):`);
    for (const ch of s.changes.slice(0, 60)) lines.push(`- ${KIND_WORD[ch.kind] ?? ch.kind}: ${ch.path}`);
    if (s.changes.length > 60) lines.push(`- …and ${s.changes.length - 60} more`);
  }
  if (s.unpushed.length) {
    lines.push('', `Saved on this computer but not on GitHub yet (${s.unpushed.length} commit${s.unpushed.length === 1 ? '' : 's'}):`);
    for (const u of s.unpushed.slice(0, 20)) lines.push(`- ${u.subject}${u.files.length ? ` (${u.files.slice(0, 5).join(', ')}${u.files.length > 5 ? ', …' : ''})` : ''}`);
  }
  if (!s.changes.length && !s.unpushed.length) lines.push('', 'Nothing is waiting: GitHub has everything filed here.');
  if (s.behind) lines.push('', `GitHub has ${s.behind} newer change${s.behind === 1 ? '' : 's'} from others; pushing brings them in first.`);
  if (s.remoteEmpty) lines.push('', 'The repo is empty on GitHub; the first push creates its main branch.');
  if (s.otherChanges) lines.push('', `(${s.otherChanges} change${s.otherChanges === 1 ? '' : 's'} outside pm/ in this folder are ignored: PM Hub only ever pushes pm/.)`);
  if (s.pullRequestUrl) lines.push('', `Open pull request: ${s.pullRequestUrl}`);
  if (s.fetchError) lines.push('', `Couldn't check GitHub just now: ${forChat(s.fetchError)}`);
  return lines.join('\n');
}

export function describePush(r: SyncResult): string {
  const lines = [forChat(r.message)];
  if (r.commitUrl) lines.push(`Commit: ${r.commitUrl}`);
  if (r.pullRequestUrl) lines.push(`Pull request: ${r.pullRequestUrl}`);
  return lines.join('\n');
}

/** A commit message from what changed: "PM Hub: add 2 references in pm/hub-test (kickoff notes, SOW)". */
export function defaultCommitMessage(files: string[], folder: string): string {
  const paths = files.map((f) => f.replace(/^[a-z]+: /, ''));
  const refs = paths.filter((f) => !/(^|\/)INDEX\.md$/i.test(f) && !(f.endsWith('.md') && paths.some((o) => o !== f && o.replace(/\.[^./]+$/, '') === f.replace(/\.md$/, ''))));
  const names = refs.map((f) => path.posix.basename(f).replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.[^.]+$/, '').replace(/-/g, ' '));
  const where = folder ? `pm/${folder}` : 'pm';
  if (!names.length) return `PM Hub: update ${where}`;
  const shown = names.slice(0, 4).join(', ') + (names.length > 4 ? ', …' : '');
  return `PM Hub: file ${names.length} reference${names.length === 1 ? '' : 's'} in ${where} (${shown})`;
}

export interface ServerOptions {
  connector?: Connector;
  /** Who is shown as "Added by" in INDEX.md; defaults to git's user.name. */
  addedBy?: () => Promise<string>;
}

export function createServer(opts: ServerOptions = {}): McpServer {
  const c = opts.connector ?? new Connector();
  useAccount(c);
  const addedBy = opts.addedBy ?? (async () => gitUserName(c.current()?.path));

  const server = new McpServer({ name: 'pm-hub', title: 'PM Hub', version: VERSION }, { instructions: CONNECTOR_GUIDE });

  const needProject = (): Project => {
    const p = c.current();
    if (!p) throw new FilingError('No project connected yet. Ask the PM for the GitHub link of their project and call pm_connect with it.');
    return p;
  };
  const guarded = async (fn: () => Promise<ToolResult>): Promise<ToolResult> => {
    try {
      return await fn();
    } catch (err) {
      return fail(err instanceof FilingError ? err.message : `Something went wrong: ${(err as Error).message}`);
    }
  };

  server.registerTool(
    'pm_connect',
    {
      title: 'Connect a project',
      description:
        'Connect PM Hub to a project\'s GitHub repo so references can be filed into its pm/ folder. Reuses a copy already on this computer or downloads a light copy with only pm/ and the top-level files (fine for multi-GB repos; a slow download carries on in the background: call again to check). Works with empty repos. Remembered between chats. Call it again to switch project or working folder.',
      inputSchema: {
        repo_url: z.string().describe('GitHub link, e.g. https://github.com/acme/website or acme/website'),
        folder: z.string().optional().describe('Subfolder of pm/ to work inside, when the PM asks (e.g. "hub-test" for pm/hub-test). Pass "" to go back to pm/ itself.'),
        account: z.string().optional().describe('GitHub login to use when several are signed in. Normally leave out: PM Hub picks the one that can see the repo.'),
      },
      annotations: { openWorldHint: true },
    },
    ({ repo_url, folder, account }) => guarded(async () => ok(await connect(c, repo_url, { folder, account }))),
  );

  server.registerTool(
    'pm_file',
    {
      title: 'File a reference',
      description:
        'File ONE reference into the project\'s pm/ folder: a document on this computer (kind "file"), pasted text such as meeting notes (kind "note"), or a web link (kind "link"). Read it and write the summary first (format in the PM Hub instructions: "# Title", a line with date, source and who added it, then Key points, Decisions, Action items as "- [ ] Owner: task (due)", Dates and deadlines, Open questions; never invent owners, dates or decisions). PM Hub keeps the original unchanged under a dated name, never overwrites, saves your summary next to it as .md, and adds a row to INDEX.md. Only ever writes inside pm/. Without a summary, a readable document is not saved: its text comes back so you can summarise it and call again. Nothing goes to GitHub until pm_push.',
      inputSchema: {
        kind: z.enum(['file', 'note', 'link']),
        title: z.string().describe('Short human title, used for the dated file name, e.g. "Kickoff meeting"'),
        folder: z
          .string()
          .optional()
          .describe('Category folder: reuse existing ones (see pm_list) or briefs, sows, meetings, decisions, client-feedback, emails, links, assets, research, status-reports, risks. Goes inside the working subfolder automatically.'),
        date: z.string().optional().describe('YYYY-MM-DD the reference is about (meeting date, sent date). Defaults to today.'),
        source_path: z.string().optional().describe('kind "file": full path of the document on this computer, or just its file name (looked up in Downloads, Desktop, Documents).'),
        text: z.string().optional().describe('kind "note": the PM\'s words exactly as given (kept under "Notes as written"). kind "link": what the PM said about it.'),
        url: z.string().optional().describe('kind "link": the web address.'),
        summary: z.string().optional().describe('Your markdown summary (file, note) or link card (title, URL, what it is, why it matters).'),
        index_line: z.string().optional().describe('One plain line for INDEX.md. For pictures, a one-line description.'),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      guarded(async () => {
        const p = needProject();
        const who = await addedBy();
        const r = await withProjectLock(p.id, () => fileReference(p.path, c.folder(p.id), args as FileRequest, who));
        if (r.status === 'needs-summary') {
          if (r.content.kind === 'image') {
            return ok(`Nothing saved yet. This is the picture ${r.source}. Call pm_file again with the same arguments plus index_line (a one-line description).`, [
              { type: 'image', data: r.content.data, mimeType: r.content.mimeType },
            ]);
          }
          const t = r.content.kind === 'text' ? r.content : undefined;
          return ok(
            `Nothing saved yet: write the summary first. Text of ${r.source}${t?.truncated ? ' (first 60,000 characters)' : ''}:\n\n${t?.text ?? ''}\n\n---\nNow call pm_file again with the same arguments plus summary (and index_line).`,
          );
        }
        const lines = [`Filed in ${p.owner}/${p.repo}:`, ...r.saved.map((s) => `- ${s}`), `Updated ${r.index}.`];
        if (r.source) lines.push(`Original copied from ${r.source} (left where it was).`);
        lines.push('Not on GitHub yet: say "push" when ready (pm_push).');
        return ok(lines.join('\n'));
      }),
  );

  server.registerTool(
    'pm_status',
    {
      title: 'What is not pushed yet',
      description: 'Which project is connected, and in plain words what changed in pm/ and is not on GitHub yet, and whether GitHub has newer changes.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      guarded(async () => {
        if (!(await gitInstalled())) return fail(NO_GIT);
        const p = c.current();
        if (!p) return ok('No project connected yet. Ask the PM for the GitHub link of their project and call pm_connect with it.');
        return ok(`${describeProject(c, p)}\n\n${describeStatus(p, await syncStatus(p, { fetch: true }))}`);
      }),
  );

  server.registerTool(
    'pm_push',
    {
      title: 'Push to GitHub',
      description:
        'Send everything filed in pm/ to GitHub: stages pm/ only (never anything else), commits, brings in newer changes from GitHub (pull --rebase), pushes. The first push to an empty repo creates its main branch; a protected branch gets a pm-hub/<login> branch and a pull request link. Only when the PM asks to push or save to GitHub.',
      inputSchema: {
        message: z.string().optional().describe('Commit message; leave out for one that lists what was filed.'),
        keep_mine: z.boolean().optional().describe('Only after a clash the PM chose to settle in favour of their version.'),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    ({ message, keep_mine }) =>
      guarded(async () => {
        if (!(await gitInstalled())) return fail(NO_GIT);
        let p = needProject();
        const msg = message?.trim() || defaultCommitMessage((await describeChangesForCommit(p)).files, c.folder(p.id));
        let r = await pushToGitHub(p, msg, { keepMine: keep_mine });
        if (!r.ok && /protected/i.test(r.message) && p.pushMode === 'direct') {
          p = { ...p, pushMode: 'pull-request' };
          await c.store.saveProject(p);
          r = await pushToGitHub(p, msg, { keepMine: keep_mine });
        }
        return r.ok ? ok(describePush(r)) : fail(describePush(r) + (r.detail ? `\n\nGit said: ${r.detail.split('\n').slice(-3).join(' ')}` : ''));
      }),
  );

  server.registerTool(
    'pm_list',
    {
      title: 'Search what is filed',
      description: 'List or search everything filed under pm/ (file names and text). Empty query lists all files. Use before answering questions about the project, and to see which folders already exist.',
      inputSchema: {
        query: z.string().optional().describe('Words to look for, e.g. "footer decision". Leave out to list files.'),
        folder: z.string().optional().describe('Limit to a folder under pm/, e.g. "hub-test/meetings".'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, folder }) =>
      guarded(async () => {
        const p = needProject();
        const f = folder ?? c.folder(p.id);
        let text = await searchPm(p.path, query ?? '', f);
        if (!query) {
          const index = path.join(p.path, PM_ROOT, f, 'INDEX.md');
          if (fs.existsSync(index)) text += `\n\nINDEX.md:\n${(await fsp.readFile(index, 'utf8')).slice(0, 20_000)}`;
        }
        return ok(text);
      }),
  );

  server.registerTool(
    'pm_read',
    {
      title: 'Read a filed reference',
      description: 'Read a file in the project, e.g. "pm/meetings/2026-12-09-kickoff.md": text for notes, summaries, PDFs, Word, Excel and emails; the picture for images.',
      inputSchema: { path: z.string().describe('Path in the project, e.g. "pm/INDEX.md"') },
      annotations: { readOnlyHint: true },
    },
    ({ path: rel }) =>
      guarded(async () => {
        const p = needProject();
        const abs = resolveProjectFile(p.path, rel);
        const doc = await readDocument(abs);
        if (doc.kind === 'image') return ok(rel, [{ type: 'image', data: doc.data, mimeType: doc.mimeType }]);
        if (doc.kind === 'unreadable') return ok(`${rel}: ${doc.reason}`);
        return ok(`${rel}${doc.truncated ? ' (first 60,000 characters)' : ''}:\n\n${doc.text}`);
      }),
  );

  server.registerPrompt(
    'pm-hub-rules',
    { title: 'PM Hub filing rules', description: 'How PM Hub files references: folders, names, summaries, INDEX.md.' },
    () => ({ messages: [{ role: 'user', content: { type: 'text', text: CONNECTOR_GUIDE } }] }),
  );

  server.registerResource(
    'filing-rules',
    'pm-hub://filing-rules',
    { title: 'PM Hub filing rules', description: 'How PM Hub files references (shared with the PM Hub app and the Claude Code plugin).', mimeType: 'text/markdown' },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: CONNECTOR_GUIDE }] }),
  );

  return server;
}
