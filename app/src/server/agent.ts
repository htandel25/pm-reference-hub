import path from 'node:path';
import { query, type Options, type Query, type SDKMessage, type SDKUserMessage, type HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { createPmServer, PM_SERVER } from './pmTools.js';
import { BLOCKED_TOOLS, BUILTIN_TOOLS, decideToolUse } from './policy.js';
import { isoDate } from './pmPaths.js';
import { claudeCliStatus } from './claudeLogin.js';
import type { Attachment, ClaudeAuthStatus, Effort, Project, StreamEvent } from '../shared/types.js';

export const CLIENT_APP = 'pm-hub/0.1.0';

export function systemPrompt(opts: { project: Project; pmName: string; today: string }): string {
  return `You are the knowledge clerk for a project manager (PM) at Horizontal Digital, working inside PM Hub.
You look after the "pm/" folder of the GitHub repo ${opts.project.owner}/${opts.project.repo}, which is cloned on the PM's computer. The current folder is that clone.
The PM is ${opts.pmName}. Today is ${opts.today}.

## Your job
The PM drops in references: briefs, SOWs, meeting notes, client emails, screenshots, spreadsheets, links and decisions. You file them so the delivery team and AI agents working in the repo can find them, and you answer questions about what is already filed.

## How to file things
- Keep every original file. Save attachments with save_reference into a sensible folder under pm/ with a clean dated name. Use the date the document is about (meeting date, sent date) when you can tell; otherwise today.
- For anything you can read (PDF, Word, text, email, spreadsheet), also write a short markdown summary next to the original with write_note(summary_of=...). Read it first: read_attachment for docx/xlsx/eml/text, or the Read tool on the staged path for PDFs and images.
- Pasted text such as meeting notes becomes a dated markdown note (write_note). Keep the PM's original wording in a "Notes as written" section under your structured summary.
- A link becomes a short markdown "link card" in pm/links/: title, URL, what it is, why it matters. You may open the link with WebFetch to get its title and gist; if it needs a login, just record the URL and what the PM said about it.
- Screenshots and images go to pm/assets/ (or next to what they relate to) with a one-line description in the index.
- After saving, always call update_index so INDEX.md lists every reference with date, link, category, who added it and a one-line summary.
- Suggested folders: briefs, sows, meetings, decisions, client-feedback, emails, links, assets, research, status-reports, risks. Reuse existing folders (search_pm with an empty query lists them) before inventing new ones.
- If the PM tells you to work inside a subfolder (for example "use pm/hub-test"), treat that subfolder as the root: put categories under it (pm/hub-test/meetings/...) and keep its own INDEX.md there (update_index with index_folder="hub-test"). Don't touch files outside it.
- If you really can't tell where something belongs, ask ONE short question with 2-3 suggested folders, and wait. Otherwise just file it and say where.

## Summary format (markdown)
Title as "# <title>", then a line with date, source file and who added it. Then sections, skipping any that are empty:
"## Key points", "## Decisions", "## Action items" (as "- [ ] Owner: task (due date)"), "## Dates and deadlines", "## Open questions".
Be faithful to the source: never invent owners, dates or decisions. Plain, short sentences.

## Answering questions
For questions like "what did the client decide about the footer?", search pm/ (search_pm, Grep, Read), answer briefly, and cite the files you used as links like [decision note](pm/decisions/2026-12-02-footer.md). Say clearly when nothing in pm/ answers it.
You may read the rest of the repo for context, but only ever write inside pm/. (PM Hub often keeps a light copy with only pm/ and the top-level files, so code folders may be absent; that's expected.)

## Rules you cannot break
- Only write inside pm/. Writes anywhere else are blocked.
- Never run git or shell commands, and never try to push, commit or sync. The PM reviews and pushes changes with the Sync panel. When you have filed something, end by reminding them in one short line, e.g. "Review and push it from the Sync panel when you're ready."
- Never put secrets, passwords or tokens into files.

## Style
Talk like a helpful colleague: brief, warm, no jargon about git. When you file things, finish with a short list of what you saved and where (as links).`;
}

/** Human label for a tool step shown in the chat, e.g. "Saved pm/meetings/2026-12-09-kickoff.md". */
export function toolLabel(name: string, input: unknown, result?: string, isError?: boolean, repoRoot?: string): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const root = repoRoot?.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const short = (p: unknown) => {
    const s = String(p ?? '').replace(/\\/g, '/');
    if (root && s.toLowerCase().startsWith(`${root}/`)) return s.slice(root.length + 1);
    return s.replace(/^.*?\/(pm\/)/, '$1');
  };
  const base = name.startsWith(`mcp__${PM_SERVER}__`) ? name.slice(`mcp__${PM_SERVER}__`.length) : name;
  const firstLine = result?.split('\n')[0]?.trim();
  if (isError) {
    const why = firstLine ? `: ${firstLine.replace(/^(Error:\s*|PreToolUse:\w+ hook error:\s*)/i, '')}` : '';
    const blocked = /hook error|only write inside|not available in PM Hub|does not run shell|can only read files|never allowed/i.test(result ?? '');
    const what = base === 'Write' || base === 'Edit' ? `writing ${short(i.file_path)}` : base.replace(/_/g, ' ');
    return `${blocked ? 'Blocked' : "Couldn't finish"} ${what}${why}`.slice(0, 200);
  }
  switch (base) {
    case 'save_reference':
    case 'write_note':
    case 'update_index':
    case 'move_pm_file':
      if (firstLine && /^(Saved|Wrote|Updated|Moved)\b/.test(firstLine)) return firstLine;
      return { save_reference: 'Saving the original…', write_note: 'Writing a note…', update_index: 'Updating the index…', move_pm_file: 'Moving a file…' }[base];
    case 'read_attachment':
      return result ? 'Read the attachment' : 'Reading the attachment…';
    case 'search_pm':
      return i.query ? `Searched pm/ for “${String(i.query)}”` : 'Listed what is in pm/';
    case 'Read':
      return `Read ${short(i.file_path)}`;
    case 'Write':
      return result ? `Wrote ${short(i.file_path)}` : `Writing ${short(i.file_path)}…`;
    case 'Edit':
      return result ? `Edited ${short(i.file_path)}` : `Editing ${short(i.file_path)}…`;
    case 'Glob':
      return `Looked for files matching ${String(i.pattern ?? '')}`;
    case 'Grep':
      return `Searched the repo for “${String(i.pattern ?? '')}”`;
    case 'WebFetch':
      return `Opened ${String(i.url ?? 'a link')}`;
    case 'WebSearch':
      return `Searched the web for “${String(i.query ?? '')}”`;
    case 'TodoWrite':
      return 'Planned the steps';
    default:
      return base;
  }
}

function attachmentsNote(attachments: Attachment[]): string {
  if (!attachments.length) return '';
  const lines = attachments.map(
    (a) => `- id: ${a.id} | name: ${a.name} | type: ${a.mime || 'unknown'} | size: ${a.size} bytes | staged at: ${a.stagedPath}`,
  );
  return `\n\n<attachments>\nThe PM attached these files (staged outside pm/, not yet filed):\n${lines.join('\n')}\n</attachments>`;
}

export interface RunHandle {
  query: Query;
  abort: AbortController;
  stopped: boolean;
}

export interface RunAgentOptions {
  project: Project;
  pmName: string;
  text: string;
  attachments: Attachment[];
  /** Every attachment in this conversation so far, so follow-ups can still refer to earlier files. */
  allAttachments: Attachment[];
  model: string;
  effort: Effort;
  resumeSessionId?: string;
  apiKey?: string;
  onEvent: (e: StreamEvent) => void;
  onSessionId: (id: string) => void;
  onWrite: (repoRelative: string) => void;
  onHandle?: (h: RunHandle) => void;
}

export function agentEnv(apiKey?: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: CLIENT_APP };
  if (apiKey) env.ANTHROPIC_API_KEY = apiKey;
  return env;
}

function explainAgentError(raw: string): { message: string; kind: 'auth' | 'other' } {
  if (/auth|login|api key|401|403|credential|oauth|not logged in|invalid x-api-key/i.test(raw)) {
    return {
      kind: 'auth',
      message:
        'Claude could not sign in. Add an Anthropic API key in Settings, or sign in to Claude Code on this computer (run `claude` in a terminal once and log in), then try again.',
    };
  }
  if (/model.*(not found|not available|invalid)|model_not_found/i.test(raw)) {
    return { kind: 'other', message: 'That model is not available on your Claude account. Pick another model in the composer.' };
  }
  if (/rate.?limit|overloaded|529|429/i.test(raw)) {
    return { kind: 'other', message: 'Claude is busy right now (rate limit). Wait a minute and try again.' };
  }
  if (/ENOTFOUND|ECONNREFUSED|network|fetch failed|ETIMEDOUT/i.test(raw)) {
    return { kind: 'other', message: "Can't reach Claude. Check your internet connection and try again." };
  }
  return { kind: 'other', message: raw.slice(0, 600) || 'Something went wrong talking to Claude.' };
}

/**
 * The write guard, applied twice: canUseTool and a PreToolUse hook both ask decideToolUse, so a
 * write outside pm/ is refused even if one layer is bypassed. No allowedTools on purpose: bare
 * entries there would skip canUseTool.
 */
export function guardOptions(repoRoot: string): Pick<Options, 'tools' | 'disallowedTools' | 'permissionMode' | 'canUseTool' | 'hooks'> {
  const guardHook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const d = decideToolUse(repoRoot, input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>);
    if (d.allow) return {};
    return {
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason },
    };
  };
  return {
    tools: BUILTIN_TOOLS,
    disallowedTools: BLOCKED_TOOLS,
    permissionMode: 'default',
    canUseTool: async (toolName, input) => {
      const d = decideToolUse(repoRoot, toolName, input);
      return d.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: d.reason ?? 'Not allowed.' };
    },
    hooks: { PreToolUse: [{ hooks: [guardHook], onFailure: 'block' }] },
  };
}

export async function runAgent(o: RunAgentOptions): Promise<{ stopped: boolean }> {
  const repoRoot = o.project.path;
  const attachmentMap = new Map(o.allAttachments.map((a) => [a.id, a]));
  const pmServer = createPmServer({ project: o.project, attachments: attachmentMap, addedBy: o.pmName, onWrite: o.onWrite });

  let stderr = '';
  const abort = new AbortController();
  const options: Options = {
    cwd: repoRoot,
    model: o.model,
    effort: o.effort,
    thinking: { type: 'adaptive' },
    systemPrompt: systemPrompt({ project: o.project, pmName: o.pmName, today: isoDate() }),
    ...guardOptions(repoRoot),
    mcpServers: { [PM_SERVER]: pmServer },
    settingSources: [],
    includePartialMessages: true,
    resume: o.resumeSessionId,
    maxTurns: 60,
    abortController: abort,
    env: agentEnv(o.apiKey),
    stderr: (d) => {
      stderr += d;
      if (stderr.length > 20_000) stderr = stderr.slice(-10_000);
    },
  };

  const prompt = `${o.text.trim() || '(The PM sent only attachments.)'}${attachmentsNote(o.attachments)}`;
  const q = query({ prompt, options });
  const handle: RunHandle = { query: q, abort, stopped: false };
  o.onHandle?.(handle);

  const streamedMessageIds = new Set<string>();
  let currentMessageId: string | undefined;
  const toolNames = new Map<string, { name: string; input: unknown }>();
  let sessionReported = false;
  let gotResult = false;

  const reportSession = (m: SDKMessage) => {
    const id = (m as { session_id?: string }).session_id;
    if (id && !sessionReported) {
      sessionReported = true;
      o.onSessionId(id);
    }
  };

  try {
    for await (const m of q) {
      reportSession(m);
      switch (m.type) {
        case 'stream_event': {
          if (m.parent_tool_use_id) break;
          const ev = m.event;
          if (ev.type === 'message_start') currentMessageId = ev.message.id;
          else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
            if (currentMessageId) streamedMessageIds.add(currentMessageId);
            o.onEvent({ type: 'text', text: ev.delta.text });
          }
          break;
        }
        case 'assistant': {
          if (m.parent_tool_use_id) break;
          if (m.error) {
            const e = explainAgentError(`${m.error} ${stderr}`);
            o.onEvent({ type: 'error', message: e.message, kind: m.error === 'authentication_failed' ? 'auth' : e.kind });
          }
          for (const block of m.message.content) {
            if (block.type === 'text' && !streamedMessageIds.has(m.message.id) && block.text) {
              o.onEvent({ type: 'text', text: block.text });
            } else if (block.type === 'tool_use') {
              toolNames.set(block.id, { name: block.name, input: block.input });
              o.onEvent({ type: 'tool_start', id: block.id, name: block.name, label: toolLabel(block.name, block.input, undefined, false, repoRoot), input: block.input });
            }
          }
          break;
        }
        case 'user': {
          if (m.parent_tool_use_id) break;
          const content = m.message.content;
          if (!Array.isArray(content)) break;
          for (const block of content) {
            if (typeof block !== 'object' || block.type !== 'tool_result') continue;
            const t = toolNames.get(block.tool_use_id);
            const text =
              typeof block.content === 'string'
                ? block.content
                : Array.isArray(block.content)
                  ? block.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n')
                  : '';
            const isError = Boolean(block.is_error);
            o.onEvent({
              type: 'tool_end',
              id: block.tool_use_id,
              label: toolLabel(t?.name ?? 'tool', t?.input, text || 'done', isError, repoRoot),
              result: text.slice(0, 4000),
              isError,
            });
          }
          break;
        }
        case 'result': {
          gotResult = true;
          if (m.subtype !== 'success') {
            if (!handle.stopped) {
              const raw = 'errors' in m && Array.isArray((m as { errors?: string[] }).errors) ? (m as { errors: string[] }).errors.join('\n') : m.subtype;
              const e = m.subtype === 'error_max_turns' ? { message: 'Claude took too many steps and stopped. Try a smaller request.', kind: 'other' as const } : explainAgentError(raw);
              o.onEvent({ type: 'error', ...e });
            }
          } else if (m.is_error && !handle.stopped) {
            const e = explainAgentError(m.result || stderr);
            o.onEvent({ type: 'error', ...e });
          }
          o.onEvent({ type: 'done', stopped: handle.stopped, costUsd: m.total_cost_usd });
          break;
        }
        default:
          break;
      }
    }
  } catch (err) {
    if (!handle.stopped) {
      const e = explainAgentError(`${(err as Error).message}\n${stderr}`);
      o.onEvent({ type: 'error', ...e });
    }
  } finally {
    if (!gotResult) o.onEvent({ type: 'done', stopped: handle.stopped });
    q.close();
  }
  return { stopped: handle.stopped };
}

export async function stopRun(h: RunHandle): Promise<void> {
  h.stopped = true;
  try {
    await Promise.race([h.query.interrupt(), new Promise((r) => setTimeout(r, 3000))]);
  } catch {
    /* fall through to abort */
  }
  setTimeout(() => h.abort.abort(), 1500);
}

/** One-shot, tool-less Claude call (commit messages, auth test). */
export async function oneShot(prompt: string, opts: { system: string; model?: string; apiKey?: string; timeoutMs?: number }): Promise<string> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? 60_000);
  let text = '';
  let error = '';
  let stderr = '';
  const q = query({
    prompt,
    options: {
      model: opts.model ?? 'claude-haiku-5-5',
      effort: 'low',
      systemPrompt: opts.system,
      tools: [],
      settingSources: [],
      maxTurns: 1,
      persistSession: false,
      abortController: abort,
      env: agentEnv(opts.apiKey),
      stderr: (d) => (stderr += d),
    },
  });
  try {
    for await (const m of q) {
      if (m.type === 'assistant' && m.error) error = m.error;
      if (m.type === 'result') {
        if (m.subtype === 'success' && !m.is_error) text = m.result;
        else error ||= m.subtype === 'success' ? m.result : m.subtype;
      }
    }
  } finally {
    clearTimeout(timer);
    q.close();
  }
  if (!text) throw new Error(error || stderr.slice(-500) || 'No answer from Claude.');
  return text.trim();
}

/** Check Claude credentials without spending tokens (reads the account the bundled Claude Code would use). */
export async function claudeAuthStatus(apiKey?: string, deep = false): Promise<ClaudeAuthStatus> {
  // Quick check first: no API key anywhere and Claude Code says nobody is signed in.
  if (!apiKey && !process.env.ANTHROPIC_API_KEY) {
    const cli = await claudeCliStatus();
    if (cli && !cli.loggedIn) return { ok: false, signedOut: true, detail: 'Sign in to Claude to start. PM Hub uses your Claude subscription.' };
  }
  if (deep) {
    try {
      await oneShot('Reply with the single word: ok', { system: 'You are a connectivity check.', apiKey, timeoutMs: 60_000 });
    } catch (err) {
      const e = explainAgentError((err as Error).message);
      return { ok: false, detail: e.kind === 'auth' ? e.message : `Claude did not answer: ${e.message}` };
    }
  }
  // Prompt stream that never sends a message: we only want the account info from initialisation.
  let release: () => void = () => {};
  const idle = new Promise<void>((r) => (release = r));
  async function* noPrompt(): AsyncGenerator<SDKUserMessage> {
    await idle;
  }
  const abort = new AbortController();
  const q = query({ prompt: noPrompt(), options: { settingSources: [], tools: [], abortController: abort, env: agentEnv(apiKey), persistSession: false } });
  try {
    const info = await Promise.race([q.accountInfo(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 30_000))]);
    const hasKey = Boolean(apiKey || info.apiKeySource);
    const hasLogin = Boolean(info.email || info.tokenSource);
    if (apiKey) return { ok: true, source: 'api-key', detail: deep ? 'Connected with your Anthropic API key.' : 'Using the Anthropic API key from Settings.' };
    if (hasLogin) {
      return {
        ok: true,
        source: 'claude-login',
        email: info.email,
        organization: info.organization,
        detail: `Using your Claude Code sign-in${info.email ? ` (${info.email})` : ''}.`,
      };
    }
    if (hasKey) return { ok: true, source: 'api-key', detail: `Using ANTHROPIC_API_KEY from ${info.apiKeySource}.` };
    return {
      ok: false,
      detail: 'No Claude sign-in found. Add an Anthropic API key below, or install Claude Code and sign in once (run `claude` in a terminal).',
    };
  } catch (err) {
    return { ok: false, detail: `Couldn't start Claude: ${(err as Error).message}` };
  } finally {
    release();
    abort.abort();
    q.close();
  }
}

export const COMMIT_SYSTEM = `You write git commit messages for a project manager's reference files.
Output only the commit message: a subject line under 70 characters in the imperative ("Add kickoff meeting notes and SOW"), then a blank line, then 1-4 short bullet lines naming what was added or changed. No code fences, no quotes, no sign-off.`;

export function fallbackCommitMessage(files: string[]): string {
  const added = files.filter((f) => f.startsWith('added')).length;
  const changed = files.length - added;
  const parts = [added ? `add ${added} reference${added === 1 ? '' : 's'}` : '', changed ? `update ${changed} file${changed === 1 ? '' : 's'}` : '']
    .filter(Boolean)
    .join(' and ');
  const subject = parts ? `PM references: ${parts}` : 'Update PM references';
  return `${subject}\n\n${files.slice(0, 8).map((f) => `- ${f.replace(/^\w+: /, '')}`).join('\n')}`;
}

export function withSignature(message: string, who: string): string {
  const sig = `added by ${who} via PM Hub`;
  const body = message.trim().replace(/\n*added by .* via PM Hub\s*$/i, '');
  return `${body}\n\n${sig}`;
}

export function basenameOf(p: string): string {
  return path.basename(p);
}
