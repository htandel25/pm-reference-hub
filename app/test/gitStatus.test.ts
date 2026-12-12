import { describe, expect, it } from 'vitest';
import { changesUnder, parsePorcelainV2, summariseSync } from '../src/server/gitStatus';
import { explainGitError } from '../src/server/git';
import { chooseAccount, parseCredential, GCM_HELPER_ARGS } from '../src/server/github';

const sample = [
  '# branch.oid 1234567890abcdef',
  '# branch.head main',
  '# branch.upstream origin/main',
  '# branch.ab +2 -3',
  '1 .M N... 100644 100644 100644 aaa bbb pm/INDEX.md',
  '1 A. N... 000000 100644 100644 000 ccc pm/briefs/2026-12-09-sow.pdf',
  '1 .D N... 100644 100644 000000 ddd ddd pm/old note.md',
  '2 R. N... 100644 100644 100644 eee eee R100 pm/meetings/new.md',
  'pm/meetings/old.md',
  'u UU N... 100644 100644 100644 100644 f1 f2 f3 pm/decisions/x.md',
  '? pm/links/2026-12-09-figma.md',
  '? src/stray.ts',
  '',
].join('\0');

describe('git status parser', () => {
  const s = parsePorcelainV2(sample);
  it('reads branch info', () => {
    expect(s.branch).toBe('main');
    expect(s.upstream).toBe('origin/main');
    expect(s.ahead).toBe(2);
    expect(s.behind).toBe(3);
  });
  it('reads every kind of change, including spaces and renames', () => {
    expect(s.changes).toEqual([
      { path: 'pm/INDEX.md', kind: 'modified', staged: false },
      { path: 'pm/briefs/2026-12-09-sow.pdf', kind: 'added', staged: true },
      { path: 'pm/old note.md', kind: 'deleted', staged: false },
      { path: 'pm/meetings/new.md', from: 'pm/meetings/old.md', kind: 'renamed', staged: true },
      { path: 'pm/decisions/x.md', kind: 'conflicted', staged: false },
      { path: 'pm/links/2026-12-09-figma.md', kind: 'added', staged: false },
      { path: 'src/stray.ts', kind: 'added', staged: false },
    ]);
  });
  it('keeps only pm/ changes', () => {
    expect(changesUnder(s.changes).map((c) => c.path)).not.toContain('src/stray.ts');
    expect(changesUnder(s.changes)).toHaveLength(6);
  });
  it('handles a detached head and an empty status', () => {
    expect(parsePorcelainV2('# branch.head (detached)\0').branch).toBeNull();
    expect(parsePorcelainV2('').changes).toEqual([]);
  });
});

describe('sync summary', () => {
  it('labels the header indicator', () => {
    expect(summariseSync({ changes: 3, unpushed: 0, behind: 0, hasUpstream: true })).toEqual({ label: '3 changes not pushed', state: 'dirty' });
    expect(summariseSync({ changes: 1, unpushed: 0, behind: 0, hasUpstream: true }).label).toBe('1 change not pushed');
    expect(summariseSync({ changes: 1, unpushed: 2, behind: 4, hasUpstream: true }).label).toBe('3 changes not pushed · 4 new on GitHub');
    expect(summariseSync({ changes: 0, unpushed: 0, behind: 2, hasUpstream: true })).toEqual({ label: '2 new on GitHub', state: 'behind' });
    expect(summariseSync({ changes: 0, unpushed: 0, behind: 0, hasUpstream: true })).toEqual({ label: 'Up to date', state: 'clean' });
  });
});

describe('plain-language git errors', () => {
  it('spots offline', () => {
    expect(explainGitError("fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com").kind).toBe('offline');
  });
  it('spots auth problems', () => {
    expect(explainGitError('remote: Permission to o/r.git denied to bob.\nfatal: unable to access ... The requested URL returned error: 403').kind).toBe('auth');
    expect(explainGitError('fatal: could not read Username for https://github.com: terminal prompts disabled', 'clone').kind).toBe('auth');
  });
  it('spots a rejected push and a protected branch', () => {
    expect(explainGitError(' ! [rejected]        HEAD -> main (fetch first)\nerror: failed to push some refs').kind).toBe('rejected');
    expect(explainGitError('remote: error: GH006: Protected branch update failed for refs/heads/main.').message).toMatch(/protected/);
  });
  it('spots a rebase conflict and names the file', () => {
    const e = explainGitError('CONFLICT (content): Merge conflict in pm/decisions/footer.md\nerror: could not apply abc123');
    expect(e.kind).toBe('conflict');
    expect(e.message).toContain('pm/decisions/footer.md');
  });
});

describe('GitHub sign-in through Git Credential Manager', () => {
  it('reads the credential git prints', () => {
    expect(parseCredential('protocol=https\nhost=github.com\nusername=pm-person\npassword=gho_abc=def\n')).toEqual({
      username: 'pm-person',
      password: 'gho_abc=def',
    });
    expect(parseCredential('')).toEqual({ username: undefined, password: undefined });
  });
  it('picks the PM’s chosen account, else git’s configured one, else the first', () => {
    const accounts = ['Work-Account', 'personal'];
    expect(chooseAccount(accounts, 'PERSONAL', 'work-account')).toBe('personal');
    expect(chooseAccount(accounts, 'gone', 'work-account')).toBe('Work-Account');
    expect(chooseAccount(accounts, undefined, 'personal')).toBe('personal');
    expect(chooseAccount(accounts)).toBe('Work-Account');
    expect(chooseAccount([])).toBeUndefined();
  });
  it('resets any other github.com helper before adding GCM', () => {
    expect(GCM_HELPER_ARGS).toEqual(['-c', 'credential.https://github.com.helper=', '-c', 'credential.https://github.com.helper=manager']);
  });
});
