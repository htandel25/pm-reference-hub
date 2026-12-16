import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { fileReference, FilingError, newPmTarget, resolveProjectFile, resolveSource, targetFolder } from '../src/filing.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-mcp-filing-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

let repo: string;
let n = 0;
beforeEach(() => {
  repo = path.join(root, `repo-${++n}`);
  fs.mkdirSync(path.join(repo, 'pm'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'code repo\n');
});

const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(repo, rel));

/** Every file under the repo except .git, so tests can prove nothing was written outside pm/. */
function filesOutsidePm(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(repo, p).split(path.sep).join('/');
      if (rel === '.git' || rel === 'pm') continue;
      if (e.isDirectory() && !e.isSymbolicLink()) walk(p);
      else out.push(rel);
    }
  };
  walk(repo);
  return out.sort();
}
const ORIGINAL_OUTSIDE = ['README.md'];

function tryLink(target: string, link: string, type: 'file' | 'junction'): boolean {
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch {
    return false; // file symlinks need Developer Mode on Windows; the junction cases still run
  }
}

describe('targetFolder: the working subfolder is the root', () => {
  it('puts categories under the working subfolder', () => {
    expect(targetFolder('hub-test', 'meetings', '')).toBe('hub-test/meetings');
    expect(targetFolder('hub-test', 'pm/hub-test/meetings', '')).toBe('hub-test/meetings');
    expect(targetFolder('hub-test', 'hub-test/meetings', '')).toBe('hub-test/meetings');
    expect(targetFolder('', 'Client Feedback', '')).toBe('client-feedback');
    expect(targetFolder('hub-test', undefined, 'links')).toBe('hub-test/links');
  });
  it('drops ".." and absolute parts instead of leaving pm/', () => {
    expect(targetFolder('', '../../src', '')).toBe('src');
    expect(targetFolder('hub-test', '../../..', 'notes')).toBe('hub-test/notes');
    expect(targetFolder('', 'C:\\Windows\\System32', '')).toBe('c/windows/system32');
    expect(targetFolder('', '/etc/passwd', '')).toBe('etc/passwd');
  });
});

describe('pm/-only guard for every write', () => {
  it('allows new files inside pm/ and never reuses a name', () => {
    const a = newPmTarget(repo, 'pm/meetings/x.md');
    expect(a).toBe(path.join(fs.realpathSync.native(repo), 'pm', 'meetings', 'x.md'));
    fs.mkdirSync(path.dirname(a), { recursive: true });
    fs.writeFileSync(a, 'one');
    expect(path.basename(newPmTarget(repo, 'pm/meetings/x.md'))).toBe('x-2.md');
  });

  it('refuses "..", absolute paths, pm itself, .git and other folders', () => {
    for (const bad of [
      'pm/../README.md',
      'pm/meetings/../../src/a.ts',
      '../outside.md',
      'src/a.ts',
      'README.md',
      'pm',
      'pm/.git/config',
      path.join(os.tmpdir(), 'pmhub-evil.md'),
      path.join(repo, 'src', 'x.ts'),
      'pm/a\0b.md',
    ]) {
      expect(() => newPmTarget(repo, bad), bad).toThrow(FilingError);
    }
  });

  it('refuses to write through a folder link that leads out of pm/', () => {
    if (!tryLink(path.join(repo, 'src'), path.join(repo, 'pm', 'escape'), 'junction')) return;
    expect(() => newPmTarget(repo, 'pm/escape/evil.ts')).toThrow(/only write inside the pm\//);
  });

  it('refuses to write through a link to a file that does not exist yet (dangling link)', () => {
    const target = path.join(repo, 'src', 'made-by-link.ts');
    if (tryLink(target, path.join(repo, 'pm', 'dangling.md'), 'file')) {
      expect(() => newPmTarget(repo, 'pm/dangling.md')).toThrow(/link to something that doesn't exist/);
    }
    if (tryLink(path.join(repo, 'src', 'missing'), path.join(repo, 'pm', 'gone'), 'junction')) {
      expect(() => newPmTarget(repo, 'pm/gone/x.md')).toThrow(FilingError);
    }
    expect(fs.existsSync(target)).toBe(false);
  });

  it('refuses to update an INDEX.md that is a link out of pm/', async () => {
    const outside = path.join(repo, 'src', 'INDEX.md');
    fs.writeFileSync(outside, 'not the index\n');
    if (!tryLink(outside, path.join(repo, 'pm', 'INDEX.md'), 'file')) return;
    await expect(fileReference(repo, '', { kind: 'note', title: 'x', folder: 'notes', text: 'a', summary: '# x\n\nb' }, 'PM')).rejects.toThrow(/only write inside the pm\//);
    expect(fs.readFileSync(outside, 'utf8')).toBe('not the index\n');
  });

  it('a whole filing run with hostile folders still writes only inside pm/', async () => {
    const src = path.join(root, `hostile-${n}.txt`);
    fs.writeFileSync(src, 'hello');
    for (const folder of ['../../src', '..', '/tmp', 'C:\\Windows', 'pm/../../src', '.git', 'hub-test/../../..']) {
      await fileReference(repo, 'hub-test', { kind: 'file', title: 'Hostile', folder, source_path: src, summary: '# Hostile\n\n## Key points\n- x' }, 'PM').catch(() => undefined);
      await fileReference(repo, '', { kind: 'note', title: 'Hostile', folder, text: 't', summary: '# Hostile\n\ns' }, 'PM').catch(() => undefined);
    }
    expect(filesOutsidePm()).toEqual(ORIGINAL_OUTSIDE);
    expect(fs.readdirSync(path.join(repo, '.git'))).toEqual([]);
  });
});

describe('fileReference', () => {
  it('a file: keeps the original unchanged, summary next to it, row in the working folder\'s INDEX.md', async () => {
    const src = path.join(root, `Kickoff Notes ${n}.docx.txt`);
    fs.writeFileSync(src, 'Footer stays black. Jane sends designs by Friday.');
    const r = await fileReference(
      repo,
      'hub-test',
      {
        kind: 'file',
        title: 'Kickoff meeting',
        folder: 'meetings',
        date: '2026-12-09',
        source_path: src,
        summary: '## Key points\n- Footer stays black\n\n## Action items\n- [ ] Jane: send designs (Friday)',
      },
      'Harsh',
    );
    expect(r.status).toBe('filed');
    if (r.status !== 'filed') return;
    expect(r.saved).toEqual(['pm/hub-test/meetings/2026-12-09-kickoff-meeting.txt', 'pm/hub-test/meetings/2026-12-09-kickoff-meeting.md']);
    expect(read(r.saved[0])).toBe('Footer stays black. Jane sends designs by Friday.');
    expect(read(r.saved[1])).toMatch(/^# Kickoff meeting\n\n## Key points/);
    expect(r.index).toBe('pm/hub-test/INDEX.md');
    const index = read('pm/hub-test/INDEX.md');
    expect(index).toContain('[Kickoff meeting](meetings/2026-12-09-kickoff-meeting.txt)');
    expect(index).toContain('| meetings | Harsh | Footer stays black |');
    expect(exists('pm/INDEX.md')).toBe(false);
    expect(fs.existsSync(src)).toBe(true); // the PM's own copy is left where it was
  });

  it('works when the project folder is reached through a link or short name (macOS /var, Windows RUNNER~1)', async () => {
    const via = path.join(root, `via-link-${n}`);
    if (!tryLink(repo, via, 'junction')) return;
    const r = await fileReference(via, 'hub-test', { kind: 'note', title: 'Linked', folder: 'meetings', date: '2026-12-09', text: 't', summary: '# Linked\n\ns' }, 'PM');
    expect(r.status === 'filed' && r.saved).toEqual(['pm/hub-test/meetings/2026-12-09-linked.md']);
    expect(r.status === 'filed' && r.index).toBe('pm/hub-test/INDEX.md');
    expect(read('pm/hub-test/INDEX.md')).toContain('(meetings/2026-12-09-linked.md)');
  });

  it('a file never overwrites: the second one gets -2', async () => {
    const src = path.join(root, `sow-${n}.txt`);
    fs.writeFileSync(src, 'v1');
    const req = { kind: 'file' as const, title: 'SOW', folder: 'sows', date: '2026-12-01', source_path: src, summary: '# SOW\n\n## Key points\n- v1' };
    await fileReference(repo, '', req, 'PM');
    fs.writeFileSync(src, 'v2');
    const r = await fileReference(repo, '', req, 'PM');
    expect(r.status === 'filed' && r.saved).toEqual(['pm/sows/2026-12-01-sow-2.txt', 'pm/sows/2026-12-01-sow-2.md']);
    expect(read('pm/sows/2026-12-01-sow.txt')).toBe('v1');
    expect(read('pm/INDEX.md').match(/\| SOW|\[SOW\]/g)?.length).toBe(2);
  });

  it('a readable file with no summary is not saved: its text comes back for Claude to summarise', async () => {
    const src = path.join(root, `brief-${n}.md`);
    fs.writeFileSync(src, '# Brief\n\nBuild a new site.');
    const r = await fileReference(repo, '', { kind: 'file', title: 'Brief', folder: 'briefs', source_path: src }, 'PM');
    expect(r.status).toBe('needs-summary');
    expect(r.status === 'needs-summary' && r.content.kind === 'text' && r.content.text).toContain('Build a new site.');
    expect(exists('pm/briefs')).toBe(false);
  });

  it('a markdown original gets its summary as -summary.md', async () => {
    const src = path.join(root, `notes-${n}.md`);
    fs.writeFileSync(src, '# raw');
    const r = await fileReference(repo, '', { kind: 'file', title: 'Notes', folder: 'meetings', date: '2026-12-02', source_path: src, summary: '# Notes\n\n## Key points\n- x' }, 'PM');
    expect(r.status === 'filed' && r.saved).toEqual(['pm/meetings/2026-12-02-notes.md', 'pm/meetings/2026-12-02-notes-summary.md']);
  });

  it('finds an attached file by name in Downloads/Desktop/Documents, newest first', () => {
    const home = path.join(root, `home-${n}`);
    const dl = path.join(home, 'Downloads');
    const docs = path.join(home, 'Documents', 'Client');
    fs.mkdirSync(dl, { recursive: true });
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(path.join(dl, 'SOW.pdf'), 'old');
    fs.utimesSync(path.join(dl, 'SOW.pdf'), new Date('2026-01-01'), new Date('2026-01-01'));
    fs.writeFileSync(path.join(docs, 'sow.PDF'), 'new');
    const folders = [dl, path.join(home, 'Documents')];
    expect(resolveSource('SOW.pdf', folders)).toBe(path.join(docs, 'sow.PDF'));
    expect(() => resolveSource('missing.pdf', folders)).toThrow(/Couldn't find "missing.pdf"/);
    expect(() => resolveSource('some/relative/path.pdf', folders)).toThrow(/full path/);
    expect(() => resolveSource(dl, folders)).toThrow(/is a folder/);
  });

  it('a note: structured summary, then the PM\'s words under "Notes as written"', async () => {
    const r = await fileReference(
      repo,
      '',
      { kind: 'note', title: 'Weekly call', folder: 'Meetings', date: '2026-12-10', text: 'client happy, footer black', summary: '# Weekly call\n\n## Decisions\n- Footer is black' },
      'PM',
    );
    expect(r.status === 'filed' && r.saved).toEqual(['pm/meetings/2026-12-10-weekly-call.md']);
    expect(read('pm/meetings/2026-12-10-weekly-call.md')).toBe('# Weekly call\n\n## Decisions\n- Footer is black\n\n## Notes as written\n\nclient happy, footer black\n');
    expect(read('pm/INDEX.md')).toContain('Footer is black');
  });

  it('a note without a summary comes back to be summarised, nothing saved', async () => {
    const r = await fileReference(repo, '', { kind: 'note', title: 'x', folder: 'meetings', text: 'raw words' }, 'PM');
    expect(r.status).toBe('needs-summary');
    expect(exists('pm/meetings')).toBe(false);
  });

  it('a link: a card in links/ with the URL; only web addresses', async () => {
    const r = await fileReference(repo, 'hub-test', { kind: 'link', title: 'Figma designs', url: 'https://figma.com/file/abc', text: 'Latest homepage designs', date: '2026-12-11' }, 'PM');
    expect(r.status === 'filed' && r.saved).toEqual(['pm/hub-test/links/2026-12-11-figma-designs.md']);
    const card = read('pm/hub-test/links/2026-12-11-figma-designs.md');
    expect(card).toContain('<https://figma.com/file/abc>');
    expect(card).toContain('## Why it matters\n\nLatest homepage designs');
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'figma.com', '']) {
      await expect(fileReference(repo, '', { kind: 'link', title: 'x', url }, 'PM')).rejects.toThrow(/https:/);
    }
  });

  it('a link card Claude wrote still gets the URL', async () => {
    const r = await fileReference(repo, '', { kind: 'link', title: 'Spec', url: 'https://example.com/spec', summary: '# Spec\n\n## What it is\nThe spec.' }, 'PM');
    expect(r.status === 'filed' && read(r.saved[0])).toContain('**Link:** <https://example.com/spec>');
  });
});

describe('resolveProjectFile: reading stays inside the project', () => {
  it('reads pm/ files and refuses anything outside the project or in .git', () => {
    fs.mkdirSync(path.join(repo, 'pm', 'a'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'pm', 'a', 'x.md'), 'x');
    fs.writeFileSync(path.join(repo, '.git', 'config'), '[core]');
    expect(resolveProjectFile(repo, 'pm/a/x.md')).toBe(path.join(fs.realpathSync.native(repo), 'pm', 'a', 'x.md'));
    expect(() => resolveProjectFile(repo, '../../etc/passwd')).toThrow(FilingError);
    expect(() => resolveProjectFile(repo, path.join(os.homedir(), '.gitconfig'))).toThrow(FilingError);
    expect(() => resolveProjectFile(repo, '.git/config')).toThrow(/git's own folder/);
    expect(() => resolveProjectFile(repo, 'pm/a')).toThrow(/is a folder/);
    if (tryLink(path.join(root), path.join(repo, 'pm', 'out'), 'junction')) {
      expect(() => resolveProjectFile(repo, `pm/out/repo-${n}/README.md`)).not.toThrow();
      expect(() => resolveProjectFile(repo, 'pm/out')).toThrow(FilingError);
    }
  });
});
