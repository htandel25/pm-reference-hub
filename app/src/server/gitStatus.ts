import type { FileChange, ChangeKind } from '../shared/types.js';

export interface ParsedStatus {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  changes: FileChange[];
}

function kindFromXY(xy: string): ChangeKind {
  const [x, y] = [xy[0], xy[1]];
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'A') return 'added';
  if (x === 'R' || x === 'C') return 'renamed';
  return 'modified';
}

/**
 * Parse `git status --porcelain=v2 --branch -z --untracked-files=all`.
 * Entries are NUL separated; a rename/copy entry is followed by its original path as a separate field.
 */
export function parsePorcelainV2(output: string): ParsedStatus {
  const result: ParsedStatus = { branch: null, upstream: null, ahead: 0, behind: 0, changes: [] };
  const fields = output.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i];
    if (!line) continue;
    if (line.startsWith('# ')) {
      const [, key, ...rest] = line.split(' ');
      const value = rest.join(' ');
      if (key === 'branch.head') result.branch = value === '(detached)' ? null : value;
      else if (key === 'branch.upstream') result.upstream = value;
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(value);
        if (m) {
          result.ahead = Number(m[1]);
          result.behind = Number(m[2]);
        }
      }
      continue;
    }
    const type = line[0];
    if (type === '?') {
      result.changes.push({ path: line.slice(2), kind: 'added', staged: false });
    } else if (type === '1') {
      // 1 XY sub mH mI mW hH hI path
      const parts = line.split(' ');
      const xy = parts[1];
      const path = parts.slice(8).join(' ');
      result.changes.push({ path, kind: kindFromXY(xy), staged: xy[0] !== '.' });
    } else if (type === '2') {
      // 2 XY sub mH mI mW hH hI Xscore path  \0 origPath
      const parts = line.split(' ');
      const xy = parts[1];
      const path = parts.slice(9).join(' ');
      const from = fields[i + 1];
      i++;
      result.changes.push({ path, from, kind: 'renamed', staged: xy[0] !== '.' });
    } else if (type === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const parts = line.split(' ');
      const path = parts.slice(10).join(' ');
      result.changes.push({ path, kind: 'conflicted', staged: false });
    }
  }
  return result;
}

/** Only the changes under a folder prefix (default "pm/"). Paths from git always use "/". */
export function changesUnder(changes: FileChange[], prefix = 'pm/'): FileChange[] {
  return changes.filter((c) => c.path.startsWith(prefix) || (c.from?.startsWith(prefix) ?? false));
}

/**
 * "3 changes not pushed", "Up to date", ... used by the header indicator.
 * `changes` = files changed but not committed; `unpushed` = files in commits not pushed yet.
 */
export function summariseSync(s: { changes: number; unpushed: number; behind: number; hasUpstream: boolean }): {
  label: string;
  state: 'clean' | 'dirty' | 'behind' | 'unpublished';
} {
  const pending = s.changes + s.unpushed;
  if (!s.hasUpstream && pending === 0) return { label: 'Not on GitHub yet', state: 'unpublished' };
  if (pending > 0) {
    const label = `${pending} ${pending === 1 ? 'change' : 'changes'} not pushed`;
    return { label: s.behind > 0 ? `${label} · ${s.behind} new on GitHub` : label, state: 'dirty' };
  }
  if (s.behind > 0) return { label: `${s.behind} new on GitHub`, state: 'behind' };
  return { label: 'Up to date', state: 'clean' };
}
