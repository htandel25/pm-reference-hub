// Put the project context into the PM Hub Claude Code plugin (../plugin/pm-hub), from this folder's code:
//   - scripts/pc.mjs: the quality filter and entry writer (src/cli.ts) as one file. The plugin runs it with
//     node for every project-context entry, so the checks are the same code as the connector's.
//   - one skill per role (/ba-file, /strategy-file, /content-file, /devlead-file, /dev-file, /qa-file),
//     written from src/folders.ts (folders, sections, who writes where), and the four role skills
//     (/pc-ask, /pc-fsd, /pc-tracker, /pc-plan) from src/prompts.ts.
// Run `npm run plugin` after changing any of those; test/plugin.test.ts fails while the plugin's copies
// differ. Only works inside the pm-reference-hub repo (the plugin lives next to this folder).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGIN = path.resolve(here, '..', 'plugin', 'pm-hub');

/** Command name -> role. The PM and pre-sales have their own commands (/pm-file, /presales-file). */
export const ROLE_COMMANDS = { 'ba-file': 'ba', 'strategy-file': 'strategy', 'content-file': 'content', 'devlead-file': 'dev-lead', 'dev-file': 'dev', 'qa-file': 'qa' };

const HEADER = '<!-- Written by context-mcp/scripts/build-plugin.mjs from context-mcp/src. Edit there and run `npm run plugin`. -->';
const SCRIPT = '${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh';
const PS = `If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: \`git -c 'alias.pmhub=!sh' pmhub "${SCRIPT}" <command>\`, with nothing else on the line. Adding an entry needs Bash (it reads the entry from a heredoc): if there is none, say that Git Bash is needed and stop.`;

export async function bundleCli() {
  const r = await build({
    entryPoints: [path.join(here, 'src', 'cli.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    // Document readers are only loaded to read an attached original, which entries from the plugin never have.
    external: ['mammoth', 'exceljs', 'mailparser', 'unpdf'],
    banner: { js: `// Built from context-mcp/src/cli.ts by context-mcp/scripts/build-plugin.mjs (npm run plugin). Do not edit.\nimport { createRequire as __pcRequire } from 'node:module'; const require = __pcRequire(import.meta.url);` },
    legalComments: 'none',
    logLevel: 'warning',
  });
  return r.outputFiles[0].text;
}

function frontmatter(f) {
  return `---\n${Object.entries(f)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n${HEADER}\n`;
}

export function roleSkill(command, role, FOLDERS, ROLES) {
  const r = ROLES[role];
  const folders = r.writes;
  const list = folders.map((f) => `${f}/`).join(', ');
  const templates = folders.map((f) => `- **${f}/**: ${FOLDERS[f].holds}\n\n  \`\`\`markdown\n${FOLDERS[f].template.split('\n').map((l) => `  ${l}`).join('\n')}\n  \`\`\``).join('\n');
  return `${frontmatter({
    name: command,
    description: `${r.label}: add to the project's shared context (${list}) and push it to GitHub straight away. Use when a ${r.label.toLowerCase()} says "add this", "record this decision", "note this mistake", pastes notes, or asks to save something for the team.`,
    'argument-hint': '"[what to add]"',
    'allowed-tools': `Read Glob Grep Bash(sh "${SCRIPT}" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${SCRIPT}" *)`,
  })}# ${r.label}: add to the project context

You add one entry at a time to the project's shared context, the folder every role reads: ${list}. The person is not technical: no git words, and don't ask what you can work out. What they gave you: \`$ARGUMENTS\`

## 1. Find the project

Run \`sh "${SCRIPT}" where --context\`. It prints \`PROJECT_DIR\`, \`CONTEXT_DIR\` (the project context), \`ADDED_BY\` and \`TODAY\`. If it says no project is connected, ask for the repo's GitHub link and run \`/pm-connect\` with it.

## 2. Write the entry

- Pick the folder: one of ${list}. If it fits none of them, say which role adds that kind of thing and stop.
- Look first: search CONTEXT_DIR with Grep and Glob for entries on the same topic, and Read them. If one already covers it, tell the person and ask whether to add to it (replace it) or leave it.
- Write the entry in markdown: "# Title", then the sections the folder needs, each with real text. One topic. Plain words, and where each fact came from (meeting, ticket, document).
- Write only what the person gave you and what the context already says. Add nothing of your own, not even small guesses such as where something is kept or why it happened. Never invent owners, dates, decisions or numbers. Facts that are missing go under "## Open questions", or ask the person for them.
- Never put passwords, keys, tokens or connection strings in it; say where they are kept instead.

${templates}

## 3. Add it (the server checks it)

You never write into the project context yourself. Add the entry with one Bash command; the title in plain words, without quotes or \`$\`:

\`\`\`
sh "${SCRIPT}" pc-add --role ${role} --folder <folder> --title "<title>" <<'MD'
<the entry>
MD
\`\`\`

- \`ADDED\` with \`FILE=\` lines: go to step 4.
- \`REFUSED\` with reasons: nothing was written. Fix it and add again:
  - *Not safe*: take the secret out. Never overridable.
  - *Not worth keeping yet* or *Incomplete*: fill in what's missing from what the person gave you, or ask them. Don't pad it with general knowledge.
  - *Duplicate*: tell the person which entry already covers it. Only if they say to keep both, add again with \`--go-ahead "<their words>"\`.
  - *Check related entries*: Read each entry listed. If none contradicts the new one, add again with \`--related-checked <path>\` once per path. If one contradicts it, tell the person and ask which is right; if the new one is, add again with \`--supersedes <old path> --go-ahead "<their words>"\` (the old entry is marked as replaced).
  - Anything else (wrong folder for the role, no Node.js): pass it on in plain words.

## 4. Push it straight away

Without asking, run:

\`\`\`
sh "${SCRIPT}" push --context --message-stdin <<'MSG'
<subject under 70 characters, e.g. Add decision on footer layout>

- <the file added>
MSG
\`\`\`

Then tell the person what was added (as a link) and give the commit link (\`COMMIT=\`). In a developer's full copy the script saves it on your current branch instead and says so: pass that on. If the push fails, say what the script said; the entry is safe on this computer and \`/pm-push\` tries again.

${PS}
`;
}

export function readSkill(p, ROLES) {
  const t = {
    search: 'Search CONTEXT_DIR (from `sh "' + SCRIPT + '" where --context`) with Grep and Glob',
    read: 'Read',
    recent: `run \`sh "${SCRIPT}" pc-recent <days>\``,
    add: 'add it with the command for the person\'s role',
    roleNote: `Adding is done by the role's own command: ${Object.entries(ROLE_COMMANDS)
      .map(([c, r]) => `/${c} (${ROLES[r].label})`)
      .join(', ')}.`,
  };
  return `${frontmatter({
    name: p.name,
    description: `${p.description} Reads the project's shared context.`,
    'argument-hint': `"[${p.argHelp.toLowerCase()}]"`,
    'allowed-tools': `Read Glob Grep Bash(sh "${SCRIPT}" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${SCRIPT}" *)`,
  })}# ${p.title}

First run \`sh "${SCRIPT}" where --context\`: it prints \`CONTEXT_DIR\`, the project context. If it says no project is connected, ask for the repo's GitHub link and run \`/pm-connect\`.

${p.text(p.arg === 'days' ? '$ARGUMENTS (a number of days; 7 if empty)' : '$ARGUMENTS', t)}

${PS}
`;
}

export async function pluginFiles() {
  const load = async (f) => import(pathToFileURL(path.join(here, 'dist', 'plugin-tmp', f)).href);
  // The generator reads the TypeScript tables through a small bundle, so it needs no TypeScript loader.
  await build({
    entryPoints: { folders: path.join(here, 'src', 'folders.ts'), prompts: path.join(here, 'src', 'prompts.ts') },
    outdir: path.join(here, 'dist', 'plugin-tmp'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'warning',
  });
  const { FOLDERS, ROLES } = await load('folders.mjs');
  const { ROLE_PROMPTS } = await load('prompts.mjs');
  const files = { 'scripts/pc.mjs': await bundleCli() };
  for (const [command, role] of Object.entries(ROLE_COMMANDS)) files[`skills/${command}/SKILL.md`] = roleSkill(command, role, FOLDERS, ROLES);
  for (const p of ROLE_PROMPTS) files[`skills/${p.name}/SKILL.md`] = readSkill(p, ROLES);
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(PLUGIN)) {
    console.error(`No plugin folder at ${PLUGIN}: run this inside the pm-reference-hub repo.`);
    process.exit(1);
  }
  const files = await pluginFiles();
  for (const [rel, text] of Object.entries(files)) {
    const to = path.join(PLUGIN, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
  }
  console.log(`Wrote ${Object.keys(files).length} files into ${path.relative(process.cwd(), PLUGIN) || PLUGIN}.`);
}
