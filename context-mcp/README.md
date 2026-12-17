# Project Context connector (MCP)

The starter kit's shared project memory, as a connector for Claude: a local MCP server built the same way as the PM Hub connector ([`../mcp`](../mcp)). Every role on a project (PM, BA, strategy, content, dev lead, developers, QA) reads and adds to one folder in the project's GitHub repo, `project-context/` by default, from the normal **Claude desktop app chat** or Claude Code. Each role adds only to its own folders, and every entry passes a quality filter **in the server** before anything is written.

**Setup and test steps, written to hand to Claude: [SETUP.md](SETUP.md).** It also has the folder, role and quality-filter tables.

## Tools and prompts

| Tool | What it does |
| --- | --- |
| `pc_connect(repo_url, role?, root?, account?)` | Downloads a light copy (history without file contents; only the context folder and the top-level files checked out), or reuses this connector's copy. Sets the person's role and, if the project keeps its context elsewhere, the folder. All of it is remembered per project. |
| `pc_add(folder, title, content?, source_path?, date?, index_line?, related_checked?, supersedes?, go_ahead?)` | Adds one entry: role check, quality filter, then a dated file that never overwrites, the original document next to it if one was given, and a row in `INDEX.md`. A refusal writes nothing and says what to fix. With `source_path` and no content, the document's text comes back so Claude can write the entry. |
| `pc_check(...)` | The same checks, without writing. |
| `pc_search(query?, folder?)`, `pc_read(path)` | Search and read entries and documents (PDF, Word, Excel, email, pictures). |
| `pc_discard(path)` | Takes back an entry that isn't committed yet: the entry, its original, its `INDEX.md` row and the "Replaced" note it put on an older entry. Pushed entries stay; they are replaced, not deleted. |
| `pc_recent(days?)` | What changed in the context, from git history plus what isn't pushed yet. |
| `pc_status()`, `pc_push(message?, keep_mine?)` | What's waiting; stage the context folder only, commit, `pull --rebase`, push (a branch and pull request when `main` is protected). |

The role skills from the starter-kit diagram are MCP prompts, so they work in the desktop app as well as in Claude Code: `pc-ask`, `pc-fsd`, `pc-tracker`, `pc-plan`, plus `pc-rules`. The rules are also the server's instructions and the `project-context://rules` resource; `project-context://templates` has a skeleton entry for each folder.

## Decisions worth knowing

- **The quality filter and the role rules are code, not instructions.** A rule that only lives in Claude's instructions can be talked around. Here `pc_add` refuses, whatever the chat says. Safety (secrets), worth keeping and completeness can't be overridden at all. Duplicates and replacing an entry need the person's go-ahead, passed as their own words and recorded in the entry. Related entries must have been read (`related_checked`) or replaced (`supersedes`), so Claude can't skip the contradiction check.
- **One table for rules and checks.** `src/folders.ts` holds the folders, the sections each needs and who writes where. The text Claude is told and the checks the server runs both come from it, and a test checks they agree.
- **The role is the person's own answer.** It is a guardrail that stops the wrong entry landing in the wrong place, not access control: anyone can say they are QA. Real permissions stay with GitHub (who can push to the repo, branch protection, CODEOWNERS on the context folders).
- **Contradictions are found by topic, judged by Claude.** The server can't tell whether two texts contradict, but it can find entries on the same topic (same title words or overlapping text) and refuse until Claude has read them or the person has agreed to replace one. A replaced entry stays, marked "Replaced … by", so the history reads clearly.
- **Same code as PM Hub.** Git, GitHub sign-in (Git Credential Manager, browser, no tokens in chat), the write guard, `INDEX.md` and document reading are copied from the PM Hub app and connector (`npm run sync`), with one declared change: the app's fixed `pm` folder becomes the project's context folder (`setPmRoot`). Everything that reads it (the guard, the light copy's sparse folder, what a push stages) follows. A drift test fails if the copies differ from their sources.
- **Its own light copies.** The data folder is `%APPDATA%\project-context` (macOS: `~/Library/Application Support/project-context`), not PM Hub's: a PM Hub copy only checks out `pm/`, this one checks out the context folder.
- **Claude writes; the server files.** As with PM Hub, the server can't call a model (people use only their own Claude subscription), so Claude writes each entry and the server does everything that must be exact.

## Is Git needed? Is Node needed?

- **Node: no, for the desktop app.** Claude for Windows and macOS runs `.mcpb` extensions with its own Node.js; the bundle is one file with no `node_modules`.
- **Git: yes**, with Git Credential Manager. The installers on https://htandel25.github.io/pm-reference-hub/ set both up. Without Git the tools say so in plain words.

## In Claude Code: the PM Hub plugin

The same checks run in the PM Hub Claude Code plugin, so every role can add to the context by typing one command in the project: `/ba-file`, `/strategy-file`, `/content-file`, `/devlead-file`, `/dev-file`, `/qa-file`, plus `/pc-ask`, `/pc-fsd`, `/pc-tracker` and `/pc-plan`. `npm run plugin` writes those skills from `src/folders.ts` and `src/prompts.ts`, and `src/cli.ts` bundled as `plugin/pm-hub/scripts/pc.mjs`, which the plugin runs for every entry. `test/plugin.test.ts` keeps them in step.

## Next

- A hosted version (GitHub sign-in and the GitHub API on a free Cloudflare Worker, like the existing sign-in worker) would make it work in claude.ai in the browser and on mobile with no Git. The tools, the folder table and the quality filter would move over unchanged.
- A project could keep its own folder and role table in the repo instead of using the defaults in `src/folders.ts`.

## Short version

```
npm ci
npm run pack              # dist/server/index.mjs and dist/project-context.mcpb
npm test
```

- Claude desktop app: double-click `dist/project-context.mcpb`, or `npm run desktop-config`.
- Claude Code: `claude mcp add --scope user project-context -- node "$PWD/dist/server/index.mjs"` (PowerShell: `"$PWD\dist\server\index.mjs"`).
- Without Claude: `node scripts/call.mjs pc_status`.

CI builds `project-context.mcpb` and attaches it to each run as the `project-context-mcpb` artifact.
