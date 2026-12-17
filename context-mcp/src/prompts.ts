/**
 * The role skills (/pc-ask, /pc-fsd, /pc-tracker, /pc-plan). One text for both places they are used:
 * the connector's MCP prompts (tools pc_search, pc_read, pc_recent, pc_add) and the PM Hub plugin's
 * skills (scripts/build-plugin.mjs writes them, with Claude Code's own tools). Only the tool words differ.
 */
export interface ToolWords {
  /** How to search the context. */
  search: string;
  /** How to read one entry. */
  read: string;
  /** How to see recent changes. */
  recent: string;
  /** How to add an entry. */
  add: string;
  /** What to do when the person has no role (connector) or which command to use (plugin). */
  roleNote: string;
}

export interface RolePrompt {
  name: string;
  title: string;
  description: string;
  arg: string;
  argHelp: string;
  text: (arg: string, t: ToolWords) => string;
}

export const ROLE_PROMPTS: RolePrompt[] = [
  {
    name: 'pc-ask',
    title: 'Ask the project context',
    description: 'Answer a question from the project context only, with sources.',
    arg: 'question',
    argHelp: 'What you want to know',
    text: (q, t) =>
      `Answer this from the project context only: ${q}\n\n${t.search} (try two or three wordings), then ${t.read} the entries that matter. Answer briefly in plain words, and list the paths you used. If entries disagree, say which is newer and whether one replaces the other. If the context doesn't cover it, say so plainly and suggest who could add it (which role and folder). Don't fill gaps from general knowledge.`,
  },
  {
    name: 'pc-fsd',
    title: 'Draft a functional spec (FSD)',
    description: 'Draft a functional spec for a feature or component from what the project context already holds.',
    arg: 'feature',
    argHelp: 'The feature or component to specify',
    text: (f, t) =>
      `Draft a functional specification (FSD) for: ${f}\n\n1. Gather: ${t.search} for it in project/, decisions/, glossary/, components/, rules/, patterns/ and mistakes/, and ${t.read} what is relevant.\n2. Draft in markdown: "# FSD: <name>", then ## Purpose, ## Users and scenarios, ## Functional requirements (numbered, each testable), ## Content and fields, ## Rules and constraints (cite rules/ and decisions/), ## Out of scope, ## Open questions, ## Sources (paths).\n3. Use only facts from the context or from the person. Anything not known goes under Open questions, never invented.\n4. Show the draft and ask for changes. Only when they approve, ${t.add} to project/ (title "FSD <name>"). ${t.roleNote}`,
  },
  {
    name: 'pc-tracker',
    title: 'Project context digest',
    description: 'A short digest of what changed in the project context: new decisions, rules, mistakes, findings and open questions.',
    arg: 'days',
    argHelp: 'How many days back (default 7)',
    text: (d, t) =>
      `Write a digest of the project context for the last ${Number(d) > 0 ? Number(d) : 7} days.\n\n1. ${t.recent} with that many days, then ${t.read} each new or changed entry.\n2. Group under: Decisions, Rules and patterns, Mistakes and QA findings, Project updates, Open questions (collect every "## Open questions" item still open). One line each, with the path.\n3. End with "Needs attention": entries replacing others, contradictions you noticed, findings with no fix yet.\nKeep it to one screen. Don't add anything to the context unless the person asks.`,
  },
  {
    name: 'pc-plan',
    title: 'Plan work from the project context',
    description: 'Plan a piece of work, respecting the decisions, rules, patterns and past mistakes already recorded.',
    arg: 'work',
    argHelp: 'The work to plan',
    text: (w, t) =>
      `Plan this piece of work: ${w}\n\n1. ${t.search} in decisions/, rules/, patterns/, mistakes/, qa-findings/, components/ and how-to/ for anything that applies, and ${t.read} it.\n2. Write the plan: ## Goal, ## Steps (each with who, by role), ## Must respect (each decision, rule or pattern with its path), ## Watch out for (past mistakes and QA findings, with paths), ## Open questions.\n3. Don't invent dates or owners; ask. Show the plan; add it to the context only if the person asks and their role covers the folder (${t.add}). ${t.roleNote}`,
  },
];
