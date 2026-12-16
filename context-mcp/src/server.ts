import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { describeChangesForCommit, git, gitUserName, pushToGitHub, syncStatus, withProjectLock } from './core/server/git.js';
import { searchPm } from './core/server/pmFiles.js';
import type { Project, SyncResult, SyncStatus } from './core/shared/types.js';
import { ASK_ROLE, connect, describeProject, gitInstalled, NO_GIT, useAccount } from './connect.js';
import { addEntry, checkOnly, describeIssues, discardEntry, type EntryRequest } from './entries.js';
import { FilingError, readDocument, resolveProjectFile } from './filing.js';
import { contextRules, FOLDER_NAMES, FOLDERS, ROLE_NAMES } from './folders.js';
import { Connector } from './state.js';

export const VERSION = '0.1.0';

export const GUIDE = `Project Context is the shared memory of a project: a folder in the project's GitHub repo (by default project-context/) where every role keeps what the team needs to know: facts, decisions, how-tos, the glossary, components, mistakes, patterns, QA findings and rules. These tools read it and add to it, and push to GitHub.

How to use the tools:
- Start with pc_connect and the repo's GitHub link (once; remembered). The person's role decides which folders they can add to: if none is set, ask their role and pass it. Pass root only if the project keeps its context somewhere other than project-context/.
- Answering questions: pc_search, then pc_read the entries you use, and cite their paths. If the context doesn't cover it, say so; don't fill gaps from general knowledge as if they were project facts.
- Adding: you write the entry (markdown, following the folder's sections), then call pc_add once. The server checks it (quality filter below) and either adds it or says what to fix; nothing is written when it refuses. You can call pc_check first to see the result without writing.
- From a document: pass source_path without content; its text comes back. Write the entry, then call pc_add again with content; the original is kept next to the entry.
- Nothing reaches GitHub until pc_push, and only when the person asks. pc_status shows what is waiting; pc_recent shows what changed lately. pc_discard takes back an entry that isn't pushed yet, when the person asks.
- When the filter says an entry is too thin or incomplete, ask the person for the missing facts. Don't pad it with general knowledge: an entry holds what the project knows.
- Never ask for a GitHub token or password: sign-in happens in the browser through Git Credential Manager.

${contextRules()}`;

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Content[]; isError?: boolean };
const ok = (text: string, more: Content[] = []): ToolResult => ({ content: [{ type: 'text', text: forChat(text) }, ...more] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text: forChat(text) }], isError: true });

/** The shared app code speaks as PM Hub and points at its own buttons; in this chat the person just asks Claude. */
export function forChat(message: string): string {
  return message
    .replace(/PM Hub/g, 'Project Context')
    .replace(/ \(Settings → GitHub\)/g, '')
    .replace(/ from Settings → GitHub/g, '')
    .replace(/Open Sync settings and switch this project to “Open a pull request”, then push again\./g, 'Ask Claude to push again: it will use a pull request instead.')
    .replace(/Choose “Keep my version and push” to overwrite just the clashing lines, or “Pull latest” and ask Claude to merge the two\./g, 'Ask Claude to push again keeping your version (keep_mine), or to look at both versions and merge them.')
    .replace(/Click “Push to GitHub” again/g, 'Ask Claude to push again')
    .replace(/File something in pm\/ first\./g, 'Add something first.')
    .replace(/with your pm folder\./g, 'with the project context.')
    .replace(/unsaved edits outside pm\//g, 'unsaved edits outside the project context');
}

const KIND_WORD: Record<string, string> = { added: 'new', modified: 'changed', deleted: 'deleted', renamed: 'renamed', conflicted: 'clashing' };

export function describeStatus(p: Project, root: string, s: SyncStatus): string {
  if (!s.ok) return `Couldn't read the project folder: ${s.fetchError ?? 'unknown problem'}`;
  const lines = [`${p.owner}/${p.repo}: ${s.label}.`];
  if (s.changes.length) {
    lines.push('', `Changed in ${root}/ and not pushed yet (${s.changes.length}):`);
    for (const ch of s.changes.slice(0, 60)) lines.push(`- ${KIND_WORD[ch.kind] ?? ch.kind}: ${ch.path}`);
    if (s.changes.length > 60) lines.push(`- …and ${s.changes.length - 60} more`);
  }
  if (s.unpushed.length) {
    lines.push('', `Saved on this computer but not on GitHub yet (${s.unpushed.length} commit${s.unpushed.length === 1 ? '' : 's'}):`);
    for (const u of s.unpushed.slice(0, 20)) lines.push(`- ${u.subject}`);
  }
  if (!s.changes.length && !s.unpushed.length) lines.push('', 'Nothing is waiting: GitHub has everything added here.');
  if (s.behind) lines.push('', `GitHub has ${s.behind} newer change${s.behind === 1 ? '' : 's'} from others; pushing brings them in first.`);
  if (s.remoteEmpty) lines.push('', 'The repo is empty on GitHub; the first push creates its main branch.');
  if (s.otherChanges) lines.push('', `(${s.otherChanges} change${s.otherChanges === 1 ? '' : 's'} outside ${root}/ in this folder are ignored: only ${root}/ is ever pushed.)`);
  if (s.pullRequestUrl) lines.push('', `Open pull request: ${s.pullRequestUrl}`);
  if (s.fetchError) lines.push('', `Couldn't check GitHub just now: ${s.fetchError}`);
  return lines.join('\n');
}

function describePush(r: SyncResult): string {
  const lines = [r.message];
  if (r.commitUrl) lines.push(`Commit: ${r.commitUrl}`);
  if (r.pullRequestUrl) lines.push(`Pull request: ${r.pullRequestUrl}`);
  return lines.join('\n');
}

/** "Project context: add 2 entries (decisions: footer layout; glossary: sxa)". */
export function defaultCommitMessage(files: string[], root: string): string {
  const paths = files.map((f) => f.replace(/^[a-z]+: /, ''));
  const entries = paths.filter((f) => f.endsWith('.md') && !/(^|\/)INDEX\.md$/i.test(f) && f.startsWith(`${root}/`));
  const names = entries.map((f) => {
    const [folder, ...rest] = f.slice(root.length + 1).split('/');
    return `${folder}: ${path.posix.basename(rest.join('/') || folder).replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '').replace(/-/g, ' ')}`;
  });
  if (!names.length) return `Project context: update ${root}`;
  return `Project context: add ${names.length} entr${names.length === 1 ? 'y' : 'ies'} (${names.slice(0, 4).join('; ')}${names.length > 4 ? '; …' : ''})`;
}

/** What changed in the context root over the last days, from git history (works in a light copy). */
export async function recentChanges(p: Project, root: string, days: number): Promise<string> {
  const r = await git(p.path, ['log', `--since=${days}.days`, '--date=short', '--name-status', '--no-renames', '--format=%x1e%ad%x1f%an%x1f%s', '--', `${root}/`]);
  if (r.code !== 0) return `Couldn't read the history: ${r.stderr.trim()}`;
  const commits = r.stdout.split('\x1e').filter((c) => c.trim());
  const lines: string[] = [];
  for (const chunk of commits.slice(0, 100)) {
    const [head, ...files] = chunk.trim().split('\n');
    const [date, author, subject] = head.split('\x1f');
    const touched = files
      .map((f) => f.trim().split('\t'))
      .filter(([, f]) => f && !/INDEX\.md$/i.test(f))
      .map(([k, f]) => `${k === 'A' ? 'added' : k === 'D' ? 'deleted' : 'changed'} ${f}`);
    lines.push(`- ${date} ${author}: ${subject}${touched.length ? `\n  ${touched.slice(0, 10).join('\n  ')}` : ''}`);
  }
  return lines.length ? `Changes in ${root}/ in the last ${days} days (newest first):\n${lines.join('\n')}` : `Nothing changed in ${root}/ in the last ${days} days.`;
}

export interface ServerOptions {
  connector?: Connector;
  /** Who is shown as "Added by" in INDEX.md; defaults to git's user.name. */
  addedBy?: () => Promise<string>;
}

const entryFields = {
  folder: z.enum(FOLDER_NAMES as [string, ...string[]]).describe('Which project-context folder the entry goes in. Your role decides which you may use.'),
  title: z.string().describe('Short title, used for the dated file name, e.g. "Footer layout decision"'),
  content: z.string().optional().describe('The entry in markdown, starting with "# Title", with the sections the folder needs.'),
  source_path: z.string().optional().describe('A document on this computer to keep with the entry: full path, or its file name (looked up in Downloads, Desktop, Documents).'),
  date: z.string().optional().describe('YYYY-MM-DD the entry is about (meeting or decision date). Defaults to today.'),
  index_line: z.string().optional().describe('One plain line for INDEX.md.'),
  related_checked: z.array(z.string()).optional().describe('Paths of related entries you read and found no contradiction with (from an earlier refusal).'),
  supersedes: z.string().optional().describe('Path of the entry this one replaces. Needs go_ahead.'),
  go_ahead: z.string().optional().describe("The person's own words agreeing to keep a near-duplicate or replace an entry. Never write this yourself."),
};

export function createServer(opts: ServerOptions = {}): McpServer {
  const c = opts.connector ?? new Connector();
  useAccount(c);
  const addedBy = opts.addedBy ?? (async () => gitUserName(c.current()?.path));

  const server = new McpServer({ name: 'project-context', title: 'Project Context', version: VERSION }, { instructions: GUIDE });

  const needProject = (): Project => {
    const p = c.current();
    if (!p) throw new FilingError('No project connected yet. Ask for the GitHub link of the project and call pc_connect with it.');
    return p;
  };
  const guarded = (fn: () => Promise<ToolResult>): Promise<ToolResult> =>
    c.serial(async () => {
      try {
        return await fn();
      } catch (err) {
        return fail(err instanceof FilingError ? err.message : `Something went wrong: ${(err as Error).message}`);
      }
    });

  server.registerTool(
    'pc_connect',
    {
      title: 'Connect a project',
      description:
        "Connect to a project's GitHub repo and its project-context folder, and set the person's role. Reuses this connector's copy or downloads a light copy with only the context folder and top-level files (fine for multi-GB repos; a slow download carries on in the background: call again to check). Remembered between chats; call again to switch project, role or folder.",
      inputSchema: {
        repo_url: z.string().describe('GitHub link, e.g. https://github.com/acme/website or acme/website'),
        role: z.enum(ROLE_NAMES as [string, ...string[]]).optional().describe("The person's role on the project. Ask them; never guess."),
        root: z.string().optional().describe('Folder of the project context in the repo, if not project-context.'),
        account: z.string().optional().describe('GitHub login to use when several are signed in. Normally leave out.'),
      },
      annotations: { openWorldHint: true },
    },
    ({ repo_url, role, root, account }) => guarded(async () => ok(await connect(c, repo_url, { role, root, account }))),
  );

  server.registerTool(
    'pc_add',
    {
      title: 'Add to the project context',
      description:
        'Add ONE entry to a project-context folder. Write the entry first (markdown, "# Title", the sections the folder needs; never invent facts). The server checks role, safety (no secrets), that it is worth keeping, complete, not a duplicate and not contradicting entries on the same topic; it either adds it with a dated name and an INDEX.md row, or refuses and says what to fix (nothing written). Nothing goes to GitHub until pc_push.',
      inputSchema: entryFields,
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      guarded(async () => {
        const p = needProject();
        const who = await addedBy();
        const r = await withProjectLock(p.id, () => addEntry(p.path, c.root(p.id), c.role(p.id), args as EntryRequest, who));
        if (r.status === 'refused') return fail(describeIssues(r.issues));
        if (r.status === 'needs-content') {
          if (r.content.kind === 'image') {
            return ok(`Nothing added yet. This is the picture ${r.source}. Write the entry, then call pc_add again with content.`, [{ type: 'image', data: r.content.data, mimeType: r.content.mimeType }]);
          }
          const t = r.content.kind === 'text' ? r.content : undefined;
          return ok(`Nothing added yet. Text of ${r.source}${t?.truncated ? ' (first 60,000 characters)' : ''}:\n\n${t?.text ?? ''}\n\n---\nWrite the entry from it, then call pc_add again with the same arguments plus content.`);
        }
        const lines = [`Added to ${p.owner}/${p.repo}:`, ...r.saved.map((s) => `- ${s}`), `Updated ${r.index}.`];
        if (r.superseded) lines.push(`Marked ${r.superseded} as replaced.`);
        if (r.source) lines.push(`Original copied from ${r.source} (left where it was).`);
        lines.push('Not on GitHub yet: say "push" when ready (pc_push).');
        return ok(lines.join('\n'));
      }),
  );

  server.registerTool(
    'pc_check',
    {
      title: 'Check an entry without adding it',
      description: 'Run the same checks as pc_add (role, safety, worth keeping, complete, duplicates, related entries) and report the result. Writes nothing.',
      inputSchema: entryFields,
      annotations: { readOnlyHint: true },
    },
    (args) =>
      guarded(async () => {
        const p = needProject();
        const issues = checkOnly(p.path, c.root(p.id), c.role(p.id), args as EntryRequest);
        return ok(issues.length ? describeIssues(issues).replace('Nothing was added. ', '') : 'All checks pass: pc_add would add this entry.');
      }),
  );

  server.registerTool(
    'pc_discard',
    {
      title: 'Take back an entry not on GitHub yet',
      description:
        'Remove an entry that was added on this computer and not pushed yet: the entry, its original document, its INDEX.md row and the "Replaced" note it put on an older entry. Only when the person asks. Entries already pushed stay; replace them with pc_add supersedes instead.',
      inputSchema: { path: z.string().describe('The entry, e.g. "project-context/decisions/2026-12-16-footer.md" (see pc_status).') },
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ path: rel }) =>
      guarded(async () => {
        const p = needProject();
        const who = await addedBy();
        const undone = await withProjectLock(p.id, () => discardEntry(p, c.root(p.id), c.role(p.id), rel, who));
        return ok([`Took back (nothing of it will be pushed):`, ...undone.map((u) => `- ${u}`), 'INDEX.md row removed.'].join('\n'));
      }),
  );

  server.registerTool(
    'pc_search',
    {
      title: 'Search the project context',
      description: 'List or search the project context (file names and text). Empty query lists the files and INDEX.md. Use before answering questions and before adding, to find related entries.',
      inputSchema: {
        query: z.string().optional().describe('Words to look for, e.g. "footer decision". Leave out to list.'),
        folder: z.enum(FOLDER_NAMES as [string, ...string[]]).optional().describe('Limit to one folder.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, folder }) =>
      guarded(async () => {
        const p = needProject();
        const root = c.root(p.id);
        let text = await searchPm(p.path, query ?? '', folder ?? '');
        if (!query && !folder) {
          const index = path.join(p.path, root, 'INDEX.md');
          if (fs.existsSync(index)) text += `\n\nINDEX.md:\n${(await fsp.readFile(index, 'utf8')).slice(0, 20_000)}`;
        }
        return ok(text.replace(/in pm\/\./, `in ${root}/.`));
      }),
  );

  server.registerTool(
    'pc_read',
    {
      title: 'Read an entry',
      description: 'Read a file in the project, e.g. "project-context/decisions/2026-12-09-footer.md": text for entries and documents (PDF, Word, Excel, email), the picture for images.',
      inputSchema: { path: z.string().describe('Path in the project, e.g. "project-context/INDEX.md"') },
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

  server.registerTool(
    'pc_recent',
    {
      title: 'What changed lately',
      description: 'What was added or changed in the project context over the last days (from GitHub history, plus what is waiting to be pushed). For digests and trackers.',
      inputSchema: { days: z.number().int().min(1).max(365).optional().describe('How many days back. Default 7.') },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ days }) =>
      guarded(async () => {
        const p = needProject();
        const root = c.root(p.id);
        const s = await syncStatus(p, { fetch: true });
        const pending = s.changes.length ? `\n\nNot pushed yet:\n${s.changes.map((ch) => `- ${KIND_WORD[ch.kind] ?? ch.kind}: ${ch.path}`).join('\n')}` : '';
        return ok(`${await recentChanges(p, root, days ?? 7)}${s.behind ? `\n\n(GitHub has ${s.behind} newer change${s.behind === 1 ? '' : 's'} not on this computer yet; they arrive with the next push.)` : ''}${pending}`);
      }),
  );

  server.registerTool(
    'pc_status',
    {
      title: 'What is not pushed yet',
      description: 'Which project and role are connected, and in plain words what changed in the project context and is not on GitHub yet.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      guarded(async () => {
        if (!(await gitInstalled())) return fail(NO_GIT);
        const p = c.current();
        if (!p) return ok('No project connected yet. Ask for the GitHub link of the project and call pc_connect with it.');
        return ok(`${describeProject(c, p)}\n\n${describeStatus(p, c.root(p.id), await syncStatus(p, { fetch: true }))}`);
      }),
  );

  server.registerTool(
    'pc_push',
    {
      title: 'Push to GitHub',
      description:
        'Send what was added to GitHub: stages the project-context folder only (never anything else), commits, brings in newer changes (pull --rebase), pushes. A protected branch gets its own branch and a pull request. Only when the person asks.',
      inputSchema: {
        message: z.string().optional().describe('Commit message; leave out for one that lists the entries.'),
        keep_mine: z.boolean().optional().describe('Only after a clash the person chose to settle in favour of their version.'),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    ({ message, keep_mine }) =>
      guarded(async () => {
        if (!(await gitInstalled())) return fail(NO_GIT);
        let p = needProject();
        const msg = message?.trim() || defaultCommitMessage((await describeChangesForCommit(p)).files, c.root(p.id));
        let r = await pushToGitHub(p, msg, { keepMine: keep_mine });
        if (!r.ok && /protected/i.test(r.message) && p.pushMode === 'direct') {
          p = { ...p, pushMode: 'pull-request' };
          await c.store.saveProject(p);
          r = await pushToGitHub(p, msg, { keepMine: keep_mine });
        }
        return r.ok ? ok(describePush(r)) : fail(describePush(r) + (r.detail ? `\n\nGit said: ${r.detail.split('\n').slice(-3).join(' ')}` : ''));
      }),
  );

  // ---------------- role skills, as prompts (slash commands in Claude) ----------------

  const needsRole = `If pc_connect says there is no role yet: ${ASK_ROLE}`;
  const prompts: { name: string; title: string; description: string; arg: string; argHelp: string; text: (a: string) => string }[] = [
    {
      name: 'pc-ask',
      title: 'Ask the project context',
      description: 'Answer a question from the project context only, with sources.',
      arg: 'question',
      argHelp: 'What you want to know',
      text: (q) =>
        `Answer this from the project context only: ${q}\n\nUse pc_search (try two or three wordings), then pc_read the entries that matter. Answer briefly in plain words, and list the paths you used. If entries disagree, say which is newer and whether one replaces the other. If the context doesn't cover it, say so plainly and suggest who could add it (which role and folder). Don't fill gaps from general knowledge.`,
    },
    {
      name: 'pc-fsd',
      title: 'Draft a functional spec (FSD)',
      description: 'Draft a functional spec for a feature or component from what the project context already holds.',
      arg: 'feature',
      argHelp: 'The feature or component to specify',
      text: (f) =>
        `Draft a functional specification (FSD) for: ${f}\n\n1. Gather: pc_search for it in project/, decisions/, glossary/, components/, rules/, patterns/ and mistakes/, and pc_read what is relevant.\n2. Draft in markdown: "# FSD: <name>", then ## Purpose, ## Users and scenarios, ## Functional requirements (numbered, each testable), ## Content and fields, ## Rules and constraints (cite rules/ and decisions/), ## Out of scope, ## Open questions, ## Sources (paths).\n3. Use only facts from the context or from the person. Anything not known goes under Open questions, never invented.\n4. Show the draft and ask for changes. Only when they approve, add it with pc_add to project/ (title "FSD <name>"). ${needsRole}`,
    },
    {
      name: 'pc-tracker',
      title: 'Project context digest',
      description: 'A short digest of what changed in the project context: new decisions, rules, mistakes, findings and open questions.',
      arg: 'days',
      argHelp: 'How many days back (default 7)',
      text: (d) =>
        `Write a digest of the project context for the last ${Number(d) > 0 ? Number(d) : 7} days.\n\n1. pc_recent with that many days, then pc_read each new or changed entry.\n2. Group under: Decisions, Rules and patterns, Mistakes and QA findings, Project updates, Open questions (collect every "## Open questions" item still open). One line each, with the path.\n3. End with "Needs attention": entries replacing others, contradictions you noticed, findings with no fix yet.\nKeep it to one screen. Don't add anything to the context unless the person asks.`,
    },
    {
      name: 'pc-plan',
      title: 'Plan work from the project context',
      description: 'Plan a piece of work, respecting the decisions, rules, patterns and past mistakes already recorded.',
      arg: 'work',
      argHelp: 'The work to plan',
      text: (w) =>
        `Plan this piece of work: ${w}\n\n1. pc_search decisions/, rules/, patterns/, mistakes/, qa-findings/, components/ and how-to/ for anything that applies, and pc_read it.\n2. Write the plan: ## Goal, ## Steps (each with who, by role), ## Must respect (each decision, rule or pattern with its path), ## Watch out for (past mistakes and QA findings, with paths), ## Open questions.\n3. Don't invent dates or owners; ask. Show the plan; add it to the context only if the person asks and their role covers the folder. ${needsRole}`,
    },
  ];
  for (const pr of prompts) {
    server.registerPrompt(pr.name, { title: pr.title, description: pr.description, argsSchema: { [pr.arg]: z.string().optional().describe(pr.argHelp) } }, (args: Record<string, string | undefined>) => ({
      messages: [{ role: 'user', content: { type: 'text', text: pr.text(args[pr.arg]?.trim() || (pr.arg === 'days' ? '7' : `(ask me what ${pr.arg} I mean)`)) } }],
    }));
  }

  server.registerPrompt('pc-rules', { title: 'Project context rules', description: 'Folders, roles and the quality filter.' }, () => ({
    messages: [{ role: 'user', content: { type: 'text', text: GUIDE } }],
  }));

  server.registerResource(
    'context-rules',
    'project-context://rules',
    { title: 'Project context rules', description: 'Folders, who adds to which, and the quality filter.', mimeType: 'text/markdown' },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: GUIDE }] }),
  );

  server.registerResource(
    'folder-templates',
    'project-context://templates',
    { title: 'Entry templates', description: 'A skeleton entry for each folder.', mimeType: 'text/markdown' },
    (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: FOLDER_NAMES.map((f) => `## ${f}/\n\n\`\`\`markdown\n${FOLDERS[f].template}\n\`\`\``).join('\n\n') }],
    }),
  );

  return server;
}
