import path from 'node:path';
import { checkPmWrite } from './pmPaths.js';
import { PM_SERVER } from './pmTools.js';

export interface Decision {
  allow: boolean;
  reason?: string;
}

/** Built-in tools the agent gets. Everything else (Bash, PowerShell, subagents...) is not even offered. */
export const BUILTIN_TOOLS = ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'WebFetch', 'WebSearch'];
export const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch'];
export const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Never allowed, also listed in disallowedTools as a second lock. */
export const BLOCKED_TOOLS = ['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'NotebookEdit', 'Task', 'Agent', 'AskUserQuestion', 'Skill', 'EnterWorktree', 'ExitWorktree', 'CronCreate', 'RemoteTrigger'];

function insideRepo(repoRoot: string, p: string): boolean {
  const abs = path.resolve(repoRoot, p);
  const fold = (s: string) => (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s);
  const rel = path.relative(fold(path.resolve(repoRoot)), fold(abs));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The single place that decides whether the agent may use a tool with a given input.
 * Used by both the SDK permission callback and the PreToolUse hook, so the rule holds even if one is bypassed.
 */
export function decideToolUse(repoRoot: string, toolName: string, input: Record<string, unknown>): Decision {
  if (toolName.startsWith(`mcp__${PM_SERVER}__`)) return { allow: true }; // our own tools enforce pm/ themselves

  if (BLOCKED_TOOLS.includes(toolName)) {
    return {
      allow: false,
      reason:
        toolName === 'Bash' || toolName === 'PowerShell'
          ? 'PM Hub does not run shell or git commands. Saving to GitHub happens only when the PM clicks Push in the Sync panel.'
          : `${toolName} is not available in PM Hub.`,
    };
  }

  if (WRITE_TOOLS.has(toolName)) {
    const target = String(input.file_path ?? input.notebook_path ?? '');
    const g = checkPmWrite(repoRoot, target);
    return g.allowed ? { allow: true } : { allow: false, reason: g.reason };
  }

  if (toolName === 'Read' || toolName === 'Glob' || toolName === 'Grep') {
    const p = String(input.file_path ?? input.path ?? '');
    if (p && !insideRepo(repoRoot, p)) {
      return { allow: false, reason: 'PM Hub can only read files inside this project.' };
    }
    return { allow: true };
  }

  if (toolName === 'WebFetch' || toolName === 'WebSearch' || toolName === 'TodoWrite') return { allow: true };

  return { allow: false, reason: `${toolName} is not available in PM Hub.` };
}
