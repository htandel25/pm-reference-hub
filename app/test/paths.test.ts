import { describe, expect, it } from 'vitest';
import { cleanExtension, cleanFolder, datedFileName, isoDate, parseGitHubRepo, slugify, uniquePath } from '../src/server/pmPaths';

describe('path cleaning', () => {
  it('slugifies titles', () => {
    expect(slugify('Kick-off: Acme / Q1!')).toBe('kick-off-acme-q1');
    expect(slugify('  Café déjà vu  ')).toBe('cafe-deja-vu');
    expect(slugify("Client's feedback — v2")).toBe('clients-feedback-v2');
    expect(slugify('!!!')).toBe('untitled');
    expect(slugify('a'.repeat(100)).length).toBeLessThanOrEqual(60);
    expect(slugify('one two three four five six seven eight nine ten eleven twelve thirteen')).not.toMatch(/-$/);
  });

  it('cleans extensions', () => {
    expect(cleanExtension('.PDF')).toBe('.pdf');
    expect(cleanExtension('docx')).toBe('.docx');
    expect(cleanExtension('.tar.gz')).toBe('.gz');
    expect(cleanExtension('.bad ext')).toBe('');
  });

  it('builds dated names without repeating the date', () => {
    expect(datedFileName('Kickoff meeting', '.md', '2026-12-09')).toBe('2026-12-09-kickoff-meeting.md');
    expect(datedFileName('2026-12-09 Kickoff', 'md', '2026-12-09')).toBe('2026-12-09-kickoff.md');
    expect(datedFileName('SOW', '.PDF', new Date(2026, 0, 5))).toBe('2026-01-05-sow.pdf');
  });

  it('parses dates', () => {
    expect(isoDate('2026-12-09T10:00:00Z')).toBe('2026-12-09');
    expect(isoDate('not a date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('cleans folders and strips traversal', () => {
    expect(cleanFolder('Meetings/Client Calls')).toBe('meetings/client-calls');
    expect(cleanFolder('pm/briefs')).toBe('briefs');
    expect(cleanFolder('../../etc')).toBe('etc');
    expect(cleanFolder('hub-test\\meetings')).toBe('hub-test/meetings');
    expect(cleanFolder('')).toBe('');
  });

  it('never overwrites', () => {
    const taken = new Set(['/x/a.md', '/x/a-2.md']);
    expect(uniquePath('/x/a.md', (p) => taken.has(p))).toBe('/x/a-3.md');
    expect(uniquePath('/x/b.md', (p) => taken.has(p))).toBe('/x/b.md');
  });

  it('parses GitHub links', () => {
    expect(parseGitHubRepo('https://github.com/ai-agent-hztl/ta-horizontal')).toEqual({ owner: 'ai-agent-hztl', repo: 'ta-horizontal' });
    expect(parseGitHubRepo('https://github.com/o/r.git')).toEqual({ owner: 'o', repo: 'r' });
    expect(parseGitHubRepo('github.com/o/r/tree/main/pm')).toEqual({ owner: 'o', repo: 'r' });
    expect(parseGitHubRepo('git@github.com:o/r.git')).toEqual({ owner: 'o', repo: 'r' });
    expect(parseGitHubRepo('o/r')).toEqual({ owner: 'o', repo: 'r' });
    expect(parseGitHubRepo('https://gitlab.com/o/r')).toBeNull();
    expect(parseGitHubRepo('not a link')).toBeNull();
  });
});
