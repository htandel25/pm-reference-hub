import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { setPmRoot } from '../src/core/server/pmPaths.js';
import { addEntry, checkOnly, type EntryRequest } from '../src/entries.js';
import { FilingError } from '../src/filing.js';
import { cleanRoot } from '../src/state.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-entries-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const ROOT = 'project-context';

function newRepo(): string {
  const repo = path.join(tmp, `repo-${++n}`);
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'code\n');
  return repo;
}

/** Every file under a folder, relative to it, "/"-separated. */
function filesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

const decision: EntryRequest = {
  folder: 'decisions',
  title: 'Footer layout',
  date: '2026-12-04',
  content: '# Footer layout\n\n## Decision\nThe footer uses three columns on desktop and one on mobile, newsletter form last.\n\n## Why\nThe client wants the newsletter less prominent; this matches the approved Figma design from the 4 December review.',
};

beforeEach(() => setPmRoot(ROOT));

describe('roles decide the folders', () => {
  it('a PM adds a decision: dated name, INDEX.md row, nothing outside the root', async () => {
    const repo = newRepo();
    const r = await addEntry(repo, ROOT, 'pm', decision, 'Sam');
    expect(r).toMatchObject({ status: 'added', saved: ['project-context/decisions/2026-12-04-footer-layout.md'], index: 'project-context/INDEX.md' });
    expect(filesIn(repo).filter((f) => !f.startsWith('.git'))).toEqual(['README.md', 'project-context/INDEX.md', 'project-context/decisions/2026-12-04-footer-layout.md']);
    const index = fs.readFileSync(path.join(repo, ROOT, 'INDEX.md'), 'utf8');
    expect(index).toContain('decisions/2026-12-04-footer-layout.md');
    expect(index).toContain('Sam');
  });
  it('refuses folders outside the role, unknown folders and a missing role', async () => {
    const repo = newRepo();
    await expect(addEntry(repo, ROOT, 'qa', decision, 'Q')).rejects.toThrow(/QA \(qa\) you can add to qa-findings, mistakes, how-to, not decisions/);
    await expect(addEntry(repo, ROOT, 'pm', { ...decision, folder: '../src' }, 'P')).rejects.toThrow(/isn't one of the project-context folders/);
    await expect(addEntry(repo, ROOT, undefined, decision, 'P')).rejects.toThrow(/No role/);
    expect(fs.existsSync(path.join(repo, ROOT))).toBe(false);
  });
  it('replacing an entry needs the role to cover the old entry folder too', async () => {
    const repo = newRepo();
    await addEntry(repo, ROOT, 'dev-lead', decision, 'Lee');
    const req: EntryRequest = {
      folder: 'how-to',
      title: 'Footer how to',
      content: '# Footer how to\n\n## Steps\n1. Add the footer rendering to the page and fill in the three column fields.\n2. Put the newsletter form in the last column as decided in the footer review.',
      supersedes: 'decisions/2026-12-04-footer-layout.md',
      go_ahead: 'yes',
    };
    await expect(addEntry(repo, ROOT, 'content', req, 'C')).rejects.toThrow(/not decisions/);
  });
});

describe('the quality filter writes nothing when it refuses', () => {
  it('incomplete, secret or duplicate: refused, and the folder is unchanged', async () => {
    const repo = newRepo();
    await addEntry(repo, ROOT, 'pm', decision, 'Sam');
    const before = filesIn(repo);
    const incomplete = await addEntry(repo, ROOT, 'pm', { ...decision, title: 'Header', content: '# Header\n\n## Decision\nSticky header on scroll for every page template, agreed with the client in the design review.' }, 'Sam');
    expect(incomplete).toMatchObject({ status: 'refused', issues: [{ check: 'complete' }] });
    const secret = await addEntry(repo, ROOT, 'pm', { ...decision, title: 'Staging', content: `${decision.content}\n\nStaging login password: Sup3rS3cret!` }, 'Sam');
    expect(secret).toMatchObject({ status: 'refused' });
    expect((secret as { issues: { check: string }[] }).issues[0].check).toBe('safe');
    const dup = await addEntry(repo, ROOT, 'pm', decision, 'Sam');
    expect(dup).toMatchObject({ status: 'refused', issues: [{ check: 'duplicate' }] });
    expect(filesIn(repo)).toEqual(before);
    expect(checkOnly(repo, ROOT, 'pm', decision).map((i) => i.check)).toEqual(['duplicate']);
  });
  it('with the go-ahead, a near-duplicate is kept under a new name and the go-ahead is recorded', async () => {
    const repo = newRepo();
    await addEntry(repo, ROOT, 'pm', decision, 'Sam');
    const r = await addEntry(repo, ROOT, 'pm', { ...decision, go_ahead: 'Keep both, one is for the microsite' }, 'Sam');
    expect(r).toMatchObject({ status: 'added', saved: ['project-context/decisions/2026-12-04-footer-layout-2.md'] });
    expect(fs.readFileSync(path.join(repo, ROOT, 'decisions', '2026-12-04-footer-layout-2.md'), 'utf8')).toContain('go-ahead of Sam: "Keep both, one is for the microsite"');
  });
  it('supersedes marks the old entry as replaced and links both ways', async () => {
    const repo = newRepo();
    await addEntry(repo, ROOT, 'pm', decision, 'Sam');
    const newer: EntryRequest = {
      ...decision,
      title: 'Footer layout two columns',
      date: '2026-12-15',
      content: '# Footer layout two columns\n\n## Decision\nThe footer now uses two columns on desktop and one on mobile; the newsletter form moves to the header.\n\n## Why\nThe client changed their mind at the 15 December review after seeing the three column version live.',
      supersedes: 'project-context/decisions/2026-12-04-footer-layout.md',
      go_ahead: 'Yes, two columns replaces the old decision',
    };
    const r = await addEntry(repo, ROOT, 'pm', newer, 'Sam');
    expect(r).toMatchObject({ status: 'added', superseded: 'project-context/decisions/2026-12-04-footer-layout.md' });
    const old = fs.readFileSync(path.join(repo, ROOT, 'decisions', '2026-12-04-footer-layout.md'), 'utf8');
    expect(old).toContain('**Replaced** on 2026-12-15 by [2026-12-15-footer-layout-two-columns.md](2026-12-15-footer-layout-two-columns.md)');
    expect(fs.readFileSync(path.join(repo, ROOT, 'decisions', '2026-12-15-footer-layout-two-columns.md'), 'utf8')).toContain('**Replaces:** [2026-12-04-footer-layout.md](2026-12-04-footer-layout.md)');
  });
  it('an original document is read, checked for secrets and kept next to the entry', async () => {
    const repo = newRepo();
    const doc = path.join(tmp, `notes-${n}.txt`);
    fs.writeFileSync(doc, 'Footer review notes: three columns on desktop, newsletter last.');
    const first = await addEntry(repo, ROOT, 'pm', { ...decision, content: undefined, source_path: doc }, 'Sam');
    expect(first).toMatchObject({ status: 'needs-content', content: { kind: 'text', text: expect.stringContaining('three columns') } });
    expect(fs.existsSync(path.join(repo, ROOT))).toBe(false);
    const r = await addEntry(repo, ROOT, 'pm', { ...decision, source_path: doc }, 'Sam');
    expect(r).toMatchObject({ status: 'added', saved: ['project-context/decisions/2026-12-04-footer-layout.md', 'project-context/decisions/2026-12-04-footer-layout.txt'] });
    const leaky = path.join(tmp, `leaky-${n}.txt`);
    fs.writeFileSync(leaky, 'db: postgres://admin:S3cretPass@db.example.com/app');
    const refused = await addEntry(repo, ROOT, 'pm', { ...decision, title: 'Other', source_path: leaky }, 'Sam');
    expect(refused).toMatchObject({ status: 'refused', issues: expect.arrayContaining([expect.objectContaining({ check: 'safe', message: expect.stringContaining('the attached original') })]) });
  });
});

describe('originals that can\'t be fully checked are not kept (fresh-eyes review)', () => {
  it('an unreadable original (zip) is refused, nothing written', async () => {
    const repo = newRepo();
    const zip = path.join(tmp, `secrets-${n}.zip`);
    fs.writeFileSync(zip, Buffer.from('PK\x03\x04-----BEGIN RSA PRIVATE KEY-----'));
    await expect(addEntry(repo, ROOT, 'pm', { ...decision, source_path: zip }, 'Sam')).rejects.toThrow(/can't be checked for secrets/);
    expect(fs.existsSync(path.join(repo, ROOT))).toBe(false);
  });
  it('a long text original is checked to the end', async () => {
    const repo = newRepo();
    const long = path.join(tmp, `long-${n}.txt`);
    fs.writeFileSync(long, `${'notes line\n'.repeat(8_000)}AKIAIOSFODNN7EXAMPLE\n`);
    const r = await addEntry(repo, ROOT, 'pm', { ...decision, source_path: long }, 'Sam');
    expect(r).toMatchObject({ status: 'refused', issues: [expect.objectContaining({ check: 'safe', message: expect.stringContaining('the attached original') })] });
    expect(fs.existsSync(path.join(repo, ROOT))).toBe(false);
  });
});

describe('the write guard follows the context root', () => {
  it('a folder link out of the root is refused', async () => {
    const repo = newRepo();
    const outside = path.join(tmp, `outside-${n}`);
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(repo, ROOT), { recursive: true });
    try {
      fs.symlinkSync(outside, path.join(repo, ROOT, 'decisions'), 'junction');
    } catch {
      return; // links not permitted here
    }
    await expect(addEntry(repo, ROOT, 'pm', decision, 'Sam')).rejects.toThrow(FilingError);
    expect(fs.readdirSync(outside)).toEqual([]);
  });
  it('a nested root (pm/hub-test/context) works the same, and nothing lands outside it', async () => {
    const repo = newRepo();
    setPmRoot('pm/hub-test/context');
    const r = await addEntry(repo, 'pm/hub-test/context', 'pm', decision, 'Sam');
    expect(r).toMatchObject({ status: 'added', index: 'pm/hub-test/context/INDEX.md' });
    expect(filesIn(path.join(repo, 'pm'))).toEqual(['hub-test/context/INDEX.md', 'hub-test/context/decisions/2026-12-04-footer-layout.md']);
  });
  it('cleanRoot keeps the root inside the repo', () => {
    expect(cleanRoot(undefined)).toBe('project-context');
    expect(cleanRoot('Project Context/')).toBe('project-context');
    expect(cleanRoot('../../etc')).toBe('etc');
    expect(cleanRoot('C:\\Windows')).toBe('c/windows');
    expect(cleanRoot('docs/.git/hooks')).toBe('project-context');
    expect(cleanRoot('..')).toBe('project-context');
    expect(cleanRoot('.git.')).toBe('project-context');
    expect(cleanRoot('docs/.Git. /x')).toBe('project-context');
    expect(cleanRoot('notes.')).toBe('notes');
  });
  it('property: whatever folder, title, root, supersedes or original name is asked for, nothing is ever written outside the root', async () => {
    const segment = fc.oneof(fc.constantFrom('..', '.', '.git', 'decisions', 'C:', '/', '\\', '~', 'project-context', 'INDEX.md'), fc.string({ maxLength: 12 }));
    const pathish = fc.array(segment, { maxLength: 5 }).map((a) => a.join(fc.sample(fc.constantFrom('/', '\\'), 1)[0]));
    await fc.assert(
      fc.asyncProperty(pathish, pathish, pathish, fc.option(pathish, { nil: undefined }), async (folder, title, rootIn, supersedes) => {
        const repo = newRepo();
        const root = cleanRoot(rootIn);
        setPmRoot(root);
        const req: EntryRequest = { ...decision, folder: fc.sample(fc.constantFrom(folder, 'decisions', 'how-to'), 1)[0], title: title || 'x', supersedes, go_ahead: supersedes ? 'ok' : undefined };
        try {
          await addEntry(repo, root, 'pm', req, 'Sam');
        } catch (err) {
          if (!(err instanceof FilingError)) throw err;
        }
        const written = filesIn(repo).filter((f) => f !== 'README.md');
        for (const f of written) expect(f.startsWith(`${root}/`), `${f} (root ${root})`).toBe(true);
        expect(written.some((f) => f.split('/').includes('.git') && f !== '.git')).toBe(false);
      }),
      { numRuns: 150 },
    );
  });
});
