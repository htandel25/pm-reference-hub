/**
 * Real git, no network: an empty bare repo stands in for a brand-new GitHub repo.
 * Covers adding the project, the first push creating main, and repairing a project that an
 * older version saved with "HEAD" as its branch and pull-request mode.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { cloneRepo, detectDefaultBranch, git, pullLatest, pushToGitHub, repairProjectBranch, syncStatus, EMPTY_REPO_PULL_NOTE } from '../src/server/git';
import type { Project } from '../src/shared/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-empty-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

async function emptyRemote(name: string): Promise<string> {
  const bare = path.join(root, `${name}.git`);
  // HEAD deliberately points at master: PM Hub must still use main for an empty repo
  await git(root, ['init', '--bare', '--initial-branch=master', bare]);
  return pathToFileURL(bare).href;
}

async function remoteBranches(url: string): Promise<string[]> {
  const r = await git(root, ['ls-remote', '--heads', url]);
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('refs/heads/')[1]);
}

function project(dest: string, extra: Partial<Project> = {}): Project {
  return {
    id: path.basename(dest),
    owner: 'local',
    repo: path.basename(dest),
    url: 'https://github.com/local/test',
    path: dest,
    defaultBranch: 'main',
    pushMode: 'direct',
    addedAt: '',
    ...extra,
  };
}

async function configure(dest: string) {
  await git(dest, ['config', 'user.name', 'PM Test']);
  await git(dest, ['config', 'user.email', 'pm@example.com']);
}

function fileNote(dest: string, rel = 'pm/meetings/2026-12-09-kickoff.md') {
  fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
  fs.writeFileSync(path.join(dest, rel), '# Kickoff\n\nDecided: footer stays black.\n');
}

describe('empty GitHub repo', { timeout: 120_000 }, () => {
  it('adds the project on main, shows the note, and the first push creates main', async () => {
    const url = await emptyRemote('fresh');
    const dest = path.join(root, 'fresh');
    expect((await cloneRepo(url, dest)).ok).toBe(true);
    await configure(dest);

    const found = await detectDefaultBranch(dest);
    expect(found).toEqual({ branch: 'main', empty: true });
    expect((await git(dest, ['symbolic-ref', '--short', 'HEAD'])).stdout.trim()).toBe('main');

    const p = project(dest);
    let st = await syncStatus(p, { fetch: true, forceFetch: true });
    expect(st.remoteEmpty).toBe(true);
    expect(st.label).toBe('Empty repo');
    expect(st.fetchError).toBeUndefined();

    const pull = await pullLatest(p);
    expect(pull).toMatchObject({ ok: true, message: EMPTY_REPO_PULL_NOTE });

    fileNote(dest);
    st = await syncStatus(p);
    expect(st.changes.map((c) => c.path)).toEqual(['pm/meetings/2026-12-09-kickoff.md']);
    expect(st.label).toBe('1 change not pushed');

    const pushed = await pushToGitHub(p, 'Add kickoff note\n\nadded by PM Test via PM Hub');
    expect(pushed.ok, pushed.message + (pushed.detail ?? '')).toBe(true);
    expect(pushed.message).toMatch(/Created the main branch/);
    expect(await remoteBranches(url)).toEqual(['main']);

    st = await syncStatus(p, { fetch: true, forceFetch: true });
    expect(st.remoteEmpty).toBe(false);
    expect(st.label).toBe('Up to date');
    expect((await detectDefaultBranch(dest)).branch).toBe('main');
  });

  it('pull-request mode on an empty repo still pushes straight to main', async () => {
    const url = await emptyRemote('pr-mode');
    const dest = path.join(root, 'pr-mode');
    expect((await cloneRepo(url, dest)).ok).toBe(true);
    await configure(dest);
    await detectDefaultBranch(dest);
    const p = project(dest, { pushMode: 'pull-request' });
    expect((await syncStatus(p)).workBranch).toBe('main');
    fileNote(dest);
    const pushed = await pushToGitHub(p, 'First note');
    expect(pushed.ok, pushed.message).toBe(true);
    expect(pushed.pullRequestUrl).toBeUndefined();
    expect(await remoteBranches(url)).toEqual(['main']);
  });

  it('repairs a project saved as "HEAD" + pull-request and pushes its stranded commit to main', async () => {
    // Recreate what an older version left behind: a commit on main, then a switch to pm-hub/<user>
    const url = await emptyRemote('broken');
    const dest = path.join(root, 'broken');
    expect((await cloneRepo(url, dest)).ok).toBe(true);
    await configure(dest);
    await git(dest, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    fileNote(dest, 'pm/research/2026-12-09-review.md');
    await git(dest, ['add', 'pm']);
    await git(dest, ['commit', '-q', '-m', 'Add review notes']);
    await git(dest, ['checkout', '-q', '-B', 'pm-hub/someone']);
    const saved = project(dest, { defaultBranch: 'HEAD', pushMode: 'pull-request' });

    const fixed = await repairProjectBranch(saved);
    expect(fixed).toMatchObject({ defaultBranch: 'main', pushMode: 'direct' });
    expect(await repairProjectBranch(fixed!)).toBeUndefined();

    const st = await syncStatus(fixed!, { fetch: true, forceFetch: true });
    expect(st.remoteEmpty).toBe(true);
    expect(st.label).toBe('1 change not pushed');
    expect(st.fetchError).toBeUndefined();

    const pushed = await pushToGitHub(fixed!, '');
    expect(pushed.ok, pushed.message + (pushed.detail ?? '')).toBe(true);
    expect(await remoteBranches(url)).toEqual(['main']);
    expect((await syncStatus(fixed!, { fetch: true, forceFetch: true })).label).toBe('Up to date');
  });
});
