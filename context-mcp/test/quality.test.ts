import { describe, expect, it } from 'vitest';
import { contextRules, FOLDER_NAMES, FOLDERS, ROLE_NAMES, ROLES } from '../src/folders.js';
import { checkComplete, checkEntry, checkWorthKeeping, findSecrets, findSimilar, MAX_ENTRY_CHARS, sections, type Existing } from '../src/quality.js';

const decision = (extra = '') => `# Footer layout

## Decision
The footer uses three columns on desktop and stacks into one column on mobile, with the newsletter form last.

## Why
The client asked for the newsletter to be less prominent, and three columns match the approved Figma design from the 4 December review.
${extra}`;

describe('safe: secrets are found and never repeated in full', () => {
  const cases: [string, string][] = [
    ['private key', '-----BEGIN RSA PRIVATE KEY-----\nMIIE'],
    ['AWS', 'key AKIAIOSFODNN7EXAMPLE here'],
    ['GitHub', `token ghp_${'a'.repeat(36)}`],
    ['GitHub PAT', `github_pat_${'A1'.repeat(30)}`],
    ['Slack', 'xoxb-123456789012-abcdefghij'],
    ['API key', `sk-ant-${'x1'.repeat(15)}`],
    ['Google', `AIza${'B'.repeat(35)}`],
    ['Azure', 'DefaultEndpointsProtocol=https;AccountName=a;AccountKey=abcdefghijklmnopqrstuvwxyz0123=='],
    ['SAS', 'https://x.blob.core.windows.net/c?sv=2020&sig=abcdefghijklmnopqrstuvwx%2B'],
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
    ['connection string', 'postgres://admin:S3cretPass@db.example.com:5432/app'],
    ['SQL password', 'Server=db;User Id=sa;Password=Hunter2Hunter2;'],
    ['password', 'The staging password: Tr0ub4dor&3'],
    ['api_key', 'api_key = 9f8e7d6c5b4a'],
    ['card', 'Card 4111 1111 1111 1111 was used'],
  ];
  for (const [name, text] of cases) {
    it(`finds ${name}`, () => {
      const found = findSecrets(text);
      expect(found.length, text).toBeGreaterThan(0);
      for (const f of found) expect(f).not.toContain(text.length > 12 ? text.slice(6) : text);
    });
  }
  it('leaves placeholders and pointers alone', () => {
    for (const text of [
      'The password is in the team vault.',
      'password: <ask Sam>',
      'API_KEY=${SITECORE_API_KEY}',
      'token: ********',
      'Set the password = changeme on first login',
      'See the token docs at https://example.com/tokens',
      'Order 1234 5678 9012 3456 was late', // not a valid card number
      'Invoice 0000000000000000',
    ]) {
      expect(findSecrets(text), text).toEqual([]);
    }
  });
  it('a secret is refused even with the go-ahead, and in an attached original', () => {
    const issues = checkEntry({ folder: 'decisions', title: 'Footer', content: decision('password: Hunter2Hunter2'), existing: [], goAhead: 'yes add it' });
    expect(issues.map((i) => i.check)).toEqual(['safe']);
    expect(issues[0].message).not.toContain('Hunter2Hunter2');
    const orig = checkEntry({ folder: 'decisions', title: 'Footer', content: decision(), originalText: `notes\nAKIAIOSFODNN7EXAMPLE`, existing: [] });
    expect(orig[0].message).toContain('the attached original');
  });
});

describe('worth keeping and complete', () => {
  it('refuses a few words or placeholders', () => {
    expect(checkWorthKeeping('# Footer\n\nWe decided.')[0].check).toBe('worth-keeping');
    expect(checkWorthKeeping('# Footer\n\nTBD TODO lorem ipsum placeholder TBD TODO coming soon fill in TBD TODO tbd todo placeholder')).toHaveLength(1);
    expect(checkWorthKeeping(decision())).toEqual([]);
  });
  it('needs each folder section, with text under it', () => {
    expect(checkComplete('decisions', decision())).toEqual([]);
    const noWhy = checkComplete('decisions', '# Footer\n\n## Decision\nThree columns on desktop, one on mobile.');
    expect(noWhy.map((i) => i.message).join()).toContain('"## Why"');
    const empty = checkComplete('decisions', '# Footer\n\n## Decision\nThree columns on desktop.\n\n## Why\nTBD\n');
    expect(empty[0].message).toContain('empty or only a placeholder');
    const template = checkComplete('decisions', FOLDERS.decisions.template);
    expect(template.length).toBeGreaterThan(0);
    expect(checkComplete('project', '# Kickoff\n\nScope and goals.')).toEqual([]);
    expect(checkComplete('glossary', 'SXA means a thing')[0].message).toContain('# Title');
  });
  it('accepts the other names a section may go by', () => {
    expect(checkComplete('mistakes', '# Cache\n\n## Problem\nStale pages after publish.\n\n## Resolution\nClear the CDN cache.\n\n## Lesson\nAlways purge after publishing.')).toEqual([]);
  });
});

const entry = (folder: string, title: string, body: string): Existing => ({ path: `project-context/${folder}/2026-12-01-${title.toLowerCase().replace(/\s+/g, '-')}.md`, folder, title, body });

describe('duplicates and related entries', () => {
  const existing = [
    entry('decisions', 'Footer layout', decision()),
    entry('glossary', 'SXA', '# SXA\n\n## Meaning\nSitecore Experience Accelerator, the toolkit used for page layouts.'),
    entry('how-to', 'Publish a page', '# Publish a page\n\n## Steps\n1. Open the content editor\n2. Publish'),
  ];
  it('the same title or nearly the same text in the same folder is a duplicate', () => {
    expect(findSimilar('decisions', '2026-12-16 Footer layout', 'anything', existing).duplicates).toHaveLength(1);
    expect(findSimilar('decisions', 'Footer columns', decision(), existing).duplicates).toHaveLength(1);
  });
  it('the same topic elsewhere is related, not a duplicate', () => {
    const s = findSimilar('rules', 'Footer layout', 'Footer layout must use three columns on desktop.', existing);
    expect(s.duplicates).toEqual([]);
    expect(s.related.map((e) => e.folder)).toEqual(['decisions']);
  });
  it('unrelated entries pass', () => {
    const s = findSimilar('glossary', 'CDN', '# CDN\n\n## Meaning\nThe content delivery network in front of the site.', existing);
    expect(s).toEqual({ duplicates: [], related: [] });
  });
  it('a duplicate needs the go-ahead; related entries must be read, or replaced with the go-ahead', () => {
    const base = { folder: 'decisions' as const, title: 'Footer layout', content: decision(), existing };
    expect(checkEntry(base).map((i) => i.check)).toEqual(['duplicate']);
    expect(checkEntry({ ...base, goAhead: 'Keep both, the old one is for the microsite' })).toEqual([]);
    expect(checkEntry({ ...base, supersedes: existing[0].path })).toEqual([{ check: 'related', message: expect.stringContaining('go-ahead') }]);
    expect(checkEntry({ ...base, supersedes: existing[0].path, goAhead: 'Yes, the new one replaces it' })).toEqual([]);

    const rule = { folder: 'rules' as const, title: 'Footer layout rule', content: '# Footer layout rule\n\n## Rule\nThe footer uses three columns on desktop and one on mobile.\n\n## Why\nIt matches the approved design and the decision from the 4 December review.', existing };
    const refused = checkEntry(rule);
    expect(refused.map((i) => i.check)).toEqual(['related']);
    expect(refused[0].paths).toEqual([existing[0].path]);
    expect(checkEntry({ ...rule, relatedChecked: [existing[0].path.toUpperCase()] })).toEqual([]);
  });
});

describe('found in the end-to-end run on ta-horizontal (2026-12-16)', () => {
  it('a decision reversing an earlier one on the same topic is caught as related', () => {
    const pagination = entry(
      'decisions',
      'Search results pagination',
      `# Search results pagination\n\n## Decision\nSite search results show 10 results per page with numbered pagination, not infinite scroll.\n\nAlso agreed in the same review: filters stay in a left column on desktop and move into a "Filter" drawer on mobile.\n\n## Why\n- The client's analytics team needs stable page URLs (e.g. \`?page=2\`) to track which result pages people reach.\n- Infinite scroll broke the back button in the last usability test.\n\n## Who and when\nAgreed at the search page review on 15 December 2026 by Harsh (PM), Priya (dev lead) and the client product owner.`,
    );
    const infinite = `# Search results infinite scroll\n\n## Decision\nSite search results use infinite scroll instead of pagination: more results load as the user scrolls down the results list, with no numbered page links.\n\n## Why\nInfinite scroll feels more modern to users browsing search results.\n\n## Who and when\nGiven by Harsh (PM) on 16 December 2026. No meeting or other source document is attached to this decision.`;
    const issues = checkEntry({ folder: 'decisions', title: 'Search results infinite scroll', content: infinite, existing: [pagination] });
    expect(issues).toEqual([expect.objectContaining({ check: 'related', paths: [pagination.path] })]);
  });
});

describe('found in the fresh-eyes review (2026-12-16)', () => {
  it('the go-ahead and the INDEX line are checked for secrets too', () => {
    const base = { folder: 'decisions' as const, title: 'Footer', content: decision(), existing: [] };
    expect(checkEntry({ ...base, indexLine: 'key AKIAIOSFODNN7EXAMPLE' })[0]).toMatchObject({ check: 'safe', message: expect.stringContaining('the go-ahead or INDEX line') });
    expect(checkEntry({ ...base, goAhead: `yes keep it, ghp_${'a'.repeat(36)}` })[0].check).toBe('safe');
  });
  it('hostile text is checked quickly (the server has one thread)', () => {
    const slow = [`## a${' '.repeat(50_000)}b`, 'password='.repeat(11_000), '<'.repeat(99_000), `# T\n\n${'x '.repeat(49_000)}`];
    for (const text of slow) {
      const t = Date.now();
      sections(text);
      findSecrets(text);
      checkEntry({ folder: 'decisions', title: 'T', content: text.slice(0, MAX_ENTRY_CHARS), existing: [] });
      expect(Date.now() - t, text.slice(0, 20)).toBeLessThan(1500);
    }
  });
  it('a secret deep inside a very long line is still found', () => {
    expect(findSecrets(`${'word '.repeat(20_000)}AKIAIOSFODNN7EXAMPLE`)).toHaveLength(1);
  });
  it('entries over the size limit are refused before any other check', () => {
    expect(checkEntry({ folder: 'project', title: 'Big', content: `# Big\n\n${'a'.repeat(MAX_ENTRY_CHARS)}`, existing: [] })).toEqual([
      expect.objectContaining({ check: 'worth-keeping', message: expect.stringContaining('too long for one entry') }),
    ]);
  });
  it('headings are still read with trailing hashes and spaces', () => {
    expect(sections('# T\n## Decision ##  \ntext\n### Sub\nmore').map((x) => x.heading)).toEqual(['Decision']);
  });
});

describe('the rules Claude is told come from the same table the server checks', () => {
  it('lists every folder, its sections and every role', () => {
    const text = contextRules();
    for (const f of FOLDER_NAMES) expect(text).toContain(`- ${f}/:`);
    for (const r of ROLE_NAMES) expect(text).toContain(`- ${r} (${ROLES[r].label}): ${ROLES[r].writes.join(', ')}`);
    expect(text).toContain('"## Decision", "## Why"');
  });
  it('every role writes only to real folders, and every folder has a writer', () => {
    const written = new Set(ROLE_NAMES.flatMap((r) => [...ROLES[r].writes]));
    for (const f of written) expect(FOLDER_NAMES).toContain(f);
    for (const f of FOLDER_NAMES) expect(written.has(f), f).toBe(true);
  });
});
