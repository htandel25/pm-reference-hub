/**
 * The project-context folders, who may write to each, and what an entry in each must contain.
 * One source for both the rules Claude is told (CONTEXT_RULES) and the checks the server enforces
 * (quality.ts, entries.ts), so the two can't drift apart.
 */

export interface FolderRule {
  /** What belongs here, one line. */
  holds: string;
  /** Sections an entry must have, as "## Heading" lines. Each inner list is one section: any of its names counts. */
  sections: string[][];
  /** A short skeleton Claude can follow. */
  template: string;
}

export const FOLDERS = {
  project: {
    holds: 'Project facts: scope, goals, people and roles, timeline, environments, specs (FSDs), status.',
    sections: [],
    template: '# <Title>\n\n<What this is and why it matters, in plain words.>',
  },
  decisions: {
    holds: 'Decisions that were made: what was decided, why, who agreed, when.',
    sections: [['Decision'], ['Why', 'Reason', 'Rationale', 'Context']],
    template: '# <Decision in a few words>\n\n## Decision\n<What was decided.>\n\n## Why\n<The reason, and what else was considered.>\n\n## Agreed by\n<Who, and when.>',
  },
  'how-to': {
    holds: 'How to do a recurring task on this project, step by step.',
    sections: [['Steps', 'How']],
    template: '# How to <task>\n\n## Steps\n1. <step>\n2. <step>',
  },
  glossary: {
    holds: 'One term per entry: what a word, acronym or name means on this project.',
    sections: [['Meaning', 'Definition', 'What it means']],
    template: '# <Term>\n\n## Meaning\n<What it means here, and what it is not.>',
  },
  components: {
    holds: 'One component or module per entry: what it is for and how to use it.',
    sections: [['Purpose', 'What it does', 'What it is'], ['Usage', 'How to use', 'Fields', 'Options']],
    template: '# <Component>\n\n## Purpose\n<What it is for.>\n\n## Usage\n<Fields, options, variants, and how to use them.>',
  },
  mistakes: {
    holds: 'Mistakes made on this project so they are not made again: what happened, the fix, how to avoid it.',
    sections: [['What happened', 'Problem'], ['Fix', 'Fixed by', 'Resolution'], ['Avoid', 'How to avoid', 'Prevention', 'Lesson']],
    template: '# <Mistake in a few words>\n\n## What happened\n<...>\n\n## Fix\n<...>\n\n## How to avoid it\n<...>',
  },
  patterns: {
    holds: 'Approaches that work well here and should be reused.',
    sections: [['When to use', 'When'], ['How', 'Example']],
    template: '# <Pattern>\n\n## When to use\n<...>\n\n## How\n<Steps or an example.>',
  },
  'qa-findings': {
    holds: 'Problems found in testing: how to reproduce, what was expected, what happened.',
    sections: [['Steps', 'Steps to reproduce', 'Reproduce'], ['Expected'], ['Actual']],
    template: '# <Finding in a few words>\n\n## Steps to reproduce\n1. <...>\n\n## Expected\n<...>\n\n## Actual\n<...>',
  },
  rules: {
    holds: 'Rules everyone on the project follows, with the reason.',
    sections: [['Rule'], ['Why', 'Reason']],
    template: '# <Rule in a few words>\n\n## Rule\n<...>\n\n## Why\n<...>',
  },
} as const satisfies Record<string, FolderRule>;

export type FolderName = keyof typeof FOLDERS;
export const FOLDER_NAMES = Object.keys(FOLDERS) as FolderName[];

/** Who may add to which folder. Everyone may read everything. */
export const ROLES = {
  pm: { label: 'Project manager', writes: ['project', 'decisions', 'how-to', 'glossary'] },
  ba: { label: 'Business analyst', writes: ['project', 'decisions', 'how-to', 'glossary'] },
  strategy: { label: 'Strategy', writes: ['project', 'decisions', 'glossary'] },
  content: { label: 'Content author', writes: ['how-to', 'glossary'] },
  'dev-lead': { label: 'Dev lead', writes: ['decisions', 'rules', 'patterns', 'components', 'mistakes', 'how-to', 'glossary'] },
  dev: { label: 'Developer', writes: ['components', 'patterns', 'mistakes', 'how-to'] },
  qa: { label: 'QA', writes: ['qa-findings', 'mistakes', 'how-to'] },
} as const satisfies Record<string, { label: string; writes: readonly FolderName[] }>;

export type RoleName = keyof typeof ROLES;
export const ROLE_NAMES = Object.keys(ROLES) as RoleName[];

export function isFolder(f: string): f is FolderName {
  return Object.hasOwn(FOLDERS, f);
}

export function isRole(r: string): r is RoleName {
  return Object.hasOwn(ROLES, r);
}

export function canWrite(role: RoleName, folder: FolderName): boolean {
  return (ROLES[role].writes as readonly string[]).includes(folder);
}

/** The default folder for the context in a project repo. Each project can choose another when connecting. */
export const DEFAULT_ROOT = 'project-context';

/** The rules as Claude reads them (server instructions, the rules prompt and resource). */
export function contextRules(): string {
  const folders = FOLDER_NAMES.map((f) => {
    const r: FolderRule = FOLDERS[f];
    const needs = r.sections.length ? ` Must have: ${r.sections.map((s) => `"## ${s[0]}"`).join(', ')}.` : '';
    return `- ${f}/: ${r.holds}${needs}`;
  });
  const roles = ROLE_NAMES.map((r) => `- ${r} (${ROLES[r].label}): ${ROLES[r].writes.join(', ')}`);
  return [
    '## Folders (inside the project\'s context root)',
    ...folders,
    '',
    '## Who adds to which folder (everyone reads everything)',
    ...roles,
    '',
    '## Quality filter (the server checks every entry, and refuses it if a check fails)',
    '- Safe: no passwords, keys, tokens, connection strings or card numbers, in the entry or in an attached original. Say where a secret is kept instead ("in the team vault"). Never overridable.',
    '- Worth keeping: real content, not a placeholder or a few words. Not overridable: write more, or don\'t add it.',
    '- Complete: the sections the folder needs (above), each with text under it. Not overridable: fill them in from the sources, and ask the person for what is missing. Never invent it.',
    '- Not a duplicate: an entry with the same title or nearly the same text is refused. Add to or replace the existing one instead (supersedes), or pass go_ahead with the person\'s own words if they want both.',
    '- No contradiction: entries on the same topic are listed back. Read each with pc_read. If none contradicts the new entry, pass their paths in related_checked. If one does, tell the person and ask which is right; if the new one is, pass supersedes with the old path and go_ahead with their words, so the old one is marked as replaced.',
    '',
    '## Entries',
    '- One topic per entry, in markdown, starting with "# Title". Plain words; cite where facts came from (meeting, document, ticket).',
    '- Never invent owners, dates, decisions or numbers. Missing facts go under "## Open questions".',
    '- Names, folders and INDEX.md are handled by the server: you pick the folder and title and write the content.',
  ].join('\n');
}
