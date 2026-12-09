import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkFromIndex, parseIndex, upsertIndex, type IndexEntry } from '../src/server/pmIndex';
import { searchPm, updateIndexFile } from '../src/server/pmTools';
import { withSignature, fallbackCommitMessage, toolLabel } from '../src/server/agent';

const e = (o: Partial<IndexEntry>): IndexEntry => ({
  date: '2026-12-09',
  title: 'Kickoff',
  link: 'meetings/2026-12-09-kickoff.md',
  category: 'meetings',
  addedBy: 'Harsh',
  summary: 'Kickoff with the client',
  ...o,
});

describe('INDEX.md updates', () => {
  it('creates an index with a header and a table', () => {
    const md = upsertIndex('', [e({})]);
    expect(md).toContain('# PM reference index');
    expect(md).toContain('| Date | Reference | Category | Added by | Summary |');
    expect(md).toContain('| 2026-12-09 | [Kickoff](meetings/2026-12-09-kickoff.md) | meetings | Harsh | Kickoff with the client |');
  });

  it('updates a row in place instead of duplicating it, keeping who added it', () => {
    let md = upsertIndex('', [e({})]);
    md = upsertIndex(md, [e({ summary: 'Updated summary', addedBy: 'Someone else' })]);
    expect(md.match(/2026-12-09-kickoff\.md/g)).toHaveLength(1);
    expect(md).toContain('Updated summary');
    expect(md).toContain('| Harsh |');
  });

  it('sorts newest first and keeps other rows untouched', () => {
    let md = upsertIndex('', [e({ date: '2026-11-01', title: 'SOW', link: 'sows/2026-11-01-sow.pdf', category: 'sows' })]);
    md = upsertIndex(md, [e({})]);
    const rows = parseIndex(md).entries;
    expect(rows.map((r) => r.title)).toEqual(['Kickoff', 'SOW']);
  });

  it('escapes pipes and newlines and survives a round trip', () => {
    const md = upsertIndex('', [e({ summary: 'A | B\nC', title: 'Notes [draft]', link: 'notes/a b.md' })]);
    expect(md).toContain('A \\| B C');
    const back = parseIndex(md).entries[0];
    expect(back.summary).toBe('A | B C');
    expect(back.link).toBe('notes/a b.md');
    expect(md).toContain('(notes/a%20b.md)');
  });

  it('keeps a hand-written preamble and removes rows', () => {
    const start = '# Our refs\n\nHand-written intro.\n';
    let md = upsertIndex(start, [e({}), e({ link: 'x.md', title: 'X' })]);
    expect(md.startsWith('# Our refs\n\nHand-written intro.')).toBe(true);
    md = upsertIndex(md, [], ['x.md']);
    expect(md).not.toContain('(x.md)');
  });

  it('links relative to the index folder', () => {
    expect(linkFromIndex('pm/INDEX.md', 'pm/briefs/a.pdf')).toBe('briefs/a.pdf');
    expect(linkFromIndex('pm/hub-test/INDEX.md', 'pm/hub-test/meetings/a.md')).toBe('meetings/a.md');
  });

  it('writes pm/<folder>/INDEX.md on disk and refuses folders outside pm', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-index-'));
    try {
      const rel = await updateIndexFile(repo, 'hub-test', [{ path: 'pm/hub-test/meetings/2026-12-09-kickoff.md', title: 'Kickoff', summary: 'First call' }], 'Harsh');
      expect(rel).toBe('pm/hub-test/INDEX.md');
      const text = fs.readFileSync(path.join(repo, 'pm', 'hub-test', 'INDEX.md'), 'utf8');
      expect(text).toContain('[Kickoff](meetings/2026-12-09-kickoff.md) | meetings | Harsh | First call');
      const rel2 = await updateIndexFile(repo, '../..', [{ path: 'pm/a.md', title: 'A', summary: 's' }], 'Harsh');
      expect(rel2).toBe('pm/INDEX.md'); // traversal is cleaned away, never escapes pm/
      expect(await searchPm(repo, 'first call')).toContain('pm/hub-test/INDEX.md');
      expect(await searchPm(repo, '')).toContain('2 file(s)');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('commit messages and labels', () => {
  it('signs commit messages once', () => {
    const m = withSignature('Add kickoff notes', 'Harsh');
    expect(m).toBe('Add kickoff notes\n\nadded by Harsh via PM Hub');
    expect(withSignature(m, 'Harsh')).toBe(m);
  });
  it('has a fallback message', () => {
    expect(fallbackCommitMessage(['added: pm/a.md', 'modified: pm/INDEX.md'])).toMatch(/^PM references: add 1 reference and update 1 file/);
  });
  it('labels tool steps', () => {
    expect(toolLabel('mcp__pm__save_reference', {}, 'Saved pm/meetings/2026-12-09-kickoff.md')).toBe('Saved pm/meetings/2026-12-09-kickoff.md');
    expect(toolLabel('Write', { file_path: 'C:/x/README.md' }, 'PM Hub can only write inside the pm/ folder.', true)).toMatch(/^Blocked writing/);
    expect(toolLabel('mcp__pm__search_pm', { query: 'footer' })).toBe('Searched pm/ for “footer”');
  });
});
