import { describe, expect, it } from 'vitest';
import { chooseDefaultBranch, needsBranchRepair, parseLsRemoteSymref, summariseSync } from '../src/server/gitStatus';
import { initialPushMode } from '../src/server/git';

const SHA = 'a'.repeat(40);

describe('parseLsRemoteSymref', () => {
  it('reads HEAD and branches', () => {
    const out = `ref: refs/heads/develop\tHEAD\n${SHA}\tHEAD\n${SHA}\trefs/heads/develop\n${SHA}\trefs/heads/main\n${SHA}\trefs/tags/v1\n`;
    expect(parseLsRemoteSymref(out)).toEqual({ head: 'develop', branches: ['develop', 'main'] });
  });
  it('an empty repo has no branches (nothing at all, or only an unborn HEAD)', () => {
    expect(parseLsRemoteSymref('')).toEqual({ branches: [] });
    expect(parseLsRemoteSymref('ref: refs/heads/master\tHEAD\n')).toEqual({ head: 'master', branches: [] });
  });
  it('handles Windows line endings', () => {
    expect(parseLsRemoteSymref(`ref: refs/heads/main\tHEAD\r\n${SHA}\trefs/heads/main\r\n`)).toEqual({ head: 'main', branches: ['main'] });
  });
});

describe('chooseDefaultBranch', () => {
  it('uses main for an empty remote, whatever the unborn HEAD or local clone says', () => {
    expect(chooseDefaultBranch({ remote: { branches: [] }, trackedBranches: [], localBranch: 'master' })).toEqual({ branch: 'main', empty: true });
    expect(chooseDefaultBranch({ remote: { head: 'master', branches: [] }, trackedBranches: [] })).toEqual({ branch: 'main', empty: true });
  });
  it("follows GitHub's HEAD when the remote has branches", () => {
    expect(chooseDefaultBranch({ remote: { head: 'develop', branches: ['develop', 'main'] }, trackedBranches: [] })).toEqual({ branch: 'develop', empty: false });
  });
  it('falls back to main/master/any branch when HEAD is missing', () => {
    expect(chooseDefaultBranch({ remote: { branches: ['feature', 'master'] }, trackedBranches: [] }).branch).toBe('master');
    expect(chooseDefaultBranch({ remote: { branches: ['trunk'] }, trackedBranches: [] }).branch).toBe('trunk');
  });
  it('works offline from what the clone remembers', () => {
    expect(chooseDefaultBranch({ originHead: 'develop', trackedBranches: ['develop', 'main'] })).toEqual({ branch: 'develop', empty: false });
    expect(chooseDefaultBranch({ trackedBranches: ['main'], localBranch: 'main' })).toEqual({ branch: 'main', empty: false });
    expect(chooseDefaultBranch({ trackedBranches: [], localBranch: 'HEAD' })).toEqual({ branch: 'main', empty: true });
  });
  it('never returns the literal HEAD', () => {
    const cases = [
      { remote: { head: 'HEAD', branches: [] }, trackedBranches: [], localBranch: 'HEAD', originHead: 'HEAD' },
      { originHead: 'HEAD', trackedBranches: [], localBranch: 'HEAD' },
      { originHead: 'HEAD', trackedBranches: ['HEAD'], localBranch: 'HEAD' },
    ];
    for (const c of cases) expect(chooseDefaultBranch(c).branch).not.toBe('HEAD');
  });
});

describe('needsBranchRepair', () => {
  it('flags HEAD, empty and missing branches only', () => {
    expect(needsBranchRepair('HEAD')).toBe(true);
    expect(needsBranchRepair('')).toBe(true);
    expect(needsBranchRepair(undefined)).toBe(true);
    expect(needsBranchRepair('main')).toBe(false);
    expect(needsBranchRepair('develop')).toBe(false);
  });
});

describe('initialPushMode', () => {
  it('pushes straight to the default branch unless it is known to be protected', () => {
    expect(initialPushMode({ empty: false })).toBe('direct');
    expect(initialPushMode({ empty: false, protectedBranch: false })).toBe('direct');
    expect(initialPushMode({ empty: false, protectedBranch: undefined })).toBe('direct');
    expect(initialPushMode({ empty: false, protectedBranch: true })).toBe('pull-request');
  });
  it('an empty repo always starts direct (no base branch for a pull request)', () => {
    expect(initialPushMode({ empty: true, protectedBranch: true, previous: 'pull-request' })).toBe('direct');
  });
});

describe('summariseSync for an empty repo', () => {
  it('says the repo is empty instead of "Not on GitHub yet"', () => {
    expect(summariseSync({ changes: 0, unpushed: 0, behind: 0, hasUpstream: false, remoteEmpty: true })).toEqual({ label: 'Empty repo', state: 'unpublished' });
  });
  it('counts what the first push will send', () => {
    expect(summariseSync({ changes: 2, unpushed: 0, behind: 0, hasUpstream: false, remoteEmpty: true })).toEqual({ label: '2 changes not pushed', state: 'dirty' });
    expect(summariseSync({ changes: 0, unpushed: 3, behind: 0, hasUpstream: false, remoteEmpty: true }).label).toBe('3 changes not pushed');
  });
});
