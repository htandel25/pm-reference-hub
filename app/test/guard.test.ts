import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPmWrite } from '../src/server/pmPaths';
import { decideToolUse } from '../src/server/policy';

let repo: string;
beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-guard-'));
  fs.mkdirSync(path.join(repo, 'pm', 'meetings'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
});
afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));

describe('pm/-only write guard', () => {
  it('allows files inside pm/', () => {
    expect(checkPmWrite(repo, 'pm/meetings/2026-12-09-kickoff.md').allowed).toBe(true);
    expect(checkPmWrite(repo, path.join(repo, 'pm', 'new-folder', 'x.md')).allowed).toBe(true);
    expect(checkPmWrite(repo, 'pm/INDEX.md').relative).toBe('pm/INDEX.md');
  });

  it('refuses files outside pm/', () => {
    for (const p of ['README.md', 'src/index.ts', 'pmx/notes.md', 'pm-notes.md', '.github/workflows/ci.yml', '../outside.md', path.join(os.tmpdir(), 'x.md')]) {
      const r = checkPmWrite(repo, p);
      expect(r.allowed, p).toBe(false);
      expect(r.reason).toMatch(/only write inside the pm\/ folder|never allowed/);
    }
  });

  it('refuses the pm folder itself and traversal out of it', () => {
    expect(checkPmWrite(repo, 'pm').allowed).toBe(false);
    expect(checkPmWrite(repo, 'pm/../README.md').allowed).toBe(false);
    expect(checkPmWrite(repo, 'pm/meetings/../../src/a.ts').allowed).toBe(false);
  });

  it('refuses .git even inside pm and empty or odd input', () => {
    expect(checkPmWrite(repo, 'pm/.git/config').allowed).toBe(false);
    expect(checkPmWrite(repo, '').allowed).toBe(false);
    expect(checkPmWrite(repo, 'pm/a\0b').allowed).toBe(false);
  });

  it.runIf(process.platform === 'win32')('is case-insensitive on Windows', () => {
    expect(checkPmWrite(repo, 'PM/meetings/x.md').allowed).toBe(true);
    expect(checkPmWrite(repo, 'SRC/x.md').allowed).toBe(false);
  });

  it('does not follow a symlink inside pm/ that points outside', () => {
    const link = path.join(repo, 'pm', 'escape');
    try {
      fs.symlinkSync(path.join(repo, 'src'), link, 'junction');
    } catch {
      return; // symlinks not permitted on this machine
    }
    expect(checkPmWrite(repo, 'pm/escape/evil.ts').allowed).toBe(false);
    fs.rmSync(link, { force: true, recursive: true });
  });

  it('refuses to write through a link to something that does not exist yet', () => {
    // A dangling link inside pm/ can't be resolved, so it looked like a plain new file inside pm/;
    // writing to it would create its target outside pm/.
    const target = path.join(repo, 'src', 'created-by-link.ts');
    const fileLink = path.join(repo, 'pm', 'dangling.md');
    const dirLink = path.join(repo, 'pm', 'dangling-dir');
    try {
      fs.symlinkSync(target, fileLink, 'file');
    } catch {
      /* file symlinks need Developer Mode on Windows */
    }
    try {
      fs.symlinkSync(path.join(repo, 'src', 'missing-dir'), dirLink, 'junction');
    } catch {
      /* not permitted */
    }
    if (isLink(fileLink)) expect(checkPmWrite(repo, 'pm/dangling.md').allowed).toBe(false);
    if (isLink(dirLink)) expect(checkPmWrite(repo, 'pm/dangling-dir/x.md').allowed).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
    fs.rmSync(fileLink, { force: true });
    fs.rmSync(dirLink, { force: true, recursive: true });
  });
});

function isLink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

describe('tool policy', () => {
  it('blocks shell and git entirely', () => {
    expect(decideToolUse(repo, 'Bash', { command: 'git push' }).allow).toBe(false);
    expect(decideToolUse(repo, 'PowerShell', { command: 'git push' }).allow).toBe(false);
  });
  it('applies the guard to Write and Edit', () => {
    expect(decideToolUse(repo, 'Write', { file_path: path.join(repo, 'pm', 'a.md'), content: 'x' }).allow).toBe(true);
    const d = decideToolUse(repo, 'Write', { file_path: path.join(repo, 'README.md'), content: 'x' });
    expect(d.allow).toBe(false);
    expect(d.reason).toContain('pm/');
    expect(decideToolUse(repo, 'Edit', { file_path: 'src/index.ts', old_string: 'a', new_string: 'b' }).allow).toBe(false);
  });
  it('lets the agent read the repo but not the rest of the computer', () => {
    expect(decideToolUse(repo, 'Read', { file_path: path.join(repo, 'src', 'x.ts') }).allow).toBe(true);
    expect(decideToolUse(repo, 'Grep', { pattern: 'footer' }).allow).toBe(true);
    expect(decideToolUse(repo, 'Read', { file_path: path.join(os.homedir(), '.ssh', 'id_rsa') }).allow).toBe(false);
  });
  it('allows PM Hub tools and denies unknown tools', () => {
    expect(decideToolUse(repo, 'mcp__pm__save_reference', {}).allow).toBe(true);
    expect(decideToolUse(repo, 'mcp__other__write', {}).allow).toBe(false);
    expect(decideToolUse(repo, 'Agent', {}).allow).toBe(false);
  });
});
