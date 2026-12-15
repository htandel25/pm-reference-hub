# PM Hub connector (MCP)

PM Hub as a connector for Claude: a local MCP server, so a PM can file references from the normal **Claude desktop app chat** (and from Claude Code). It follows the same rules as the PM Hub app and the Claude Code plugin. The PM connects a project repo once. After that they drop in documents, paste notes or share links, and Claude files them into `pm/` with a summary. They can ask what's waiting, then say "push".

## Tools

| Tool | What it does |
| --- | --- |
| `pm_connect(repo_url, folder?, account?)` | Reuses a copy already on this computer (shared with the PM Hub app and plugin, in `%APPDATA%\pm-hub\projects` or `~/Library/Application Support/pm-hub/projects`). Otherwise downloads a light copy: history without file contents, with only `pm/` and the top-level files checked out. If that download is slow, it carries on in the background and calling again reports progress. Empty repos work. `folder: "hub-test"` makes `pm/hub-test` the root, with its own `INDEX.md`. With several GitHub accounts signed in, it picks the one that can see the repo. |
| `pm_file(kind, title, folder?, date?, source_path?, text?, url?, summary?, index_line?)` | Files one reference: a document on this computer (`file`), pasted notes (`note`) or a link (`link`). The original is kept unchanged under a dated name, never overwriting an existing file. Claude's summary is saved next to it, and a row goes into `INDEX.md`. If a readable document arrives without a summary, nothing is saved: its text comes back so Claude can summarise it first. |
| `pm_status()` | Which project is connected, and what changed in `pm/` that isn't on GitHub yet, in plain words. |
| `pm_push(message?, keep_mine?)` | Stages `pm/` only, commits, runs `pull --rebase` and pushes. The first push to an empty repo creates `main`. If the branch is protected, it pushes a `pm-hub/<login>` branch and gives a pull request link. |
| `pm_list(query?, folder?)` / `pm_read(path)` | Search what is filed and read it (text for notes, PDF, Word, Excel and email; the picture for images). Used to answer questions. |

Claude also gets the filing rules as the server's instructions, as a `pm-hub-rules` prompt and as a `pm-hub://filing-rules` resource.

## Decisions worth knowing

- **Claude writes the summaries; the server files them.** The server can't call a model: PMs use only their own Claude subscription, with no API key. So Claude reads the document (an attachment in the chat, or the text `pm_file` returns), writes the summary, and passes it to `pm_file` as an argument. The server does everything else that must be exact: names, folders, never overwriting, `INDEX.md`, and the `pm/` guard. Giving Claude the rules alone and leaving the writing to it would need a file-writing tool in the desktop chat, which is the thing the guard exists to avoid.
- **One source for the rules.** The rules come from `shared/filing-rules.md`: `npm run rules` (in `app/`) writes them into `src/filingRules.ts`. `app/test/filingRules.test.ts` fails if this copy drifts.
- **Same code as the app.** The connector uses the app's own modules, copied into `src/core/` so this folder stands alone: clone, status and push (`git.ts`), GitHub sign-in through Git Credential Manager (`github.ts`), the guard (`pmPaths.ts`), and `INDEX.md` and search (`pmFiles.ts`, `pmIndex.ts`). esbuild bundles everything into one file. A drift test keeps the copies equal to the app's, so a fix in the app reaches the connector with `npm run sync`.
- **The `pm/`-only guard is in the server.** Every write is checked by `checkPmWrite`, the same function the app uses. It refuses `..`, absolute paths elsewhere, `.git`, and symlinks or junctions that lead out of `pm/`. It also refuses links to something that doesn't exist yet, which would otherwise let a write create a file outside `pm/`; this fixes the app too. Files are created exclusively, so nothing is overwritten and nothing written through a link that appeared meanwhile. `pm_read` only reads inside the project and never `.git`. Tests: `test/filing.test.ts`.
- **Attachments in the desktop chat.** Claude can read a file attached to the chat, but the server can't reach the chat's copy. To keep the original, `pm_file` takes its file name and looks in Downloads, Desktop and Documents (two folders deep, newest first), or takes the full path the PM gives. If the file isn't on the computer, Claude files a note with the summary and says the original wasn't kept.
- **GitHub sign-in** works like the app: Git with Git Credential Manager, which opens GitHub in the browser the first time. There is no `gh` and no token in the chat or in files. `gh` is only used, if it happens to be installed, to open a pull request on a protected branch.

## Is Git needed? Is Node needed?

- **Node: no, for the desktop app.** Claude for Windows and macOS ships with Node.js and runs `.mcpb` extensions with it. The MCPB README says: "Node.js ships with Claude for macOS and Windows, which means your bundle will work out-of-the-box" ([modelcontextprotocol/mcpb](https://github.com/modelcontextprotocol/mcpb)). The `.mcpb` holds a single bundled file, with no `node_modules` to install.
- **Git: yes.** Git (with Git Credential Manager) does the downloading, signing in and pushing. The PM Hub installers on the setup page already install both. Without Git, `pm_connect`, `pm_status` and `pm_push` say so in plain words and point to the installer on https://htandel25.github.io/pm-reference-hub/.

## Try it locally

**Step-by-step instructions, written to hand to Claude: [SETUP.md](SETUP.md).** They cover prerequisites, building, installing in the desktop app (the `.mcpb` or the manual config), adding it to Claude Code, filing, pushing, checking, and troubleshooting.

This folder is self-contained: copy it anywhere and run `npm ci && npm run pack`. The app code it uses is copied into `src/core/` and the filing rules into `src/filingRules.ts`. Inside the pm-reference-hub repo, `npm run sync` (here) and `npm run rules` (in `app/`) refresh those copies, and `test/core-copy.test.ts` fails if they drift.

Short version:

```
npm ci
npm run pack              # dist/server/index.mjs and dist/pm-hub.mcpb
npm test
```

- Claude desktop app: double-click `dist/pm-hub.mcpb`, or run `npm run desktop-config` for the manual config.
- Claude Code: `claude mcp add --scope user pm-hub -- node "$PWD/dist/server/index.mjs"` (PowerShell: `"$PWD\dist\server\index.mjs"`).
- Without Claude: `node scripts/call.mjs pm_status`, or `npx @modelcontextprotocol/inspector node dist/server/index.mjs` for the MCP Inspector.

CI also builds `pm-hub.mcpb` and attaches it to each run as the `pm-hub-mcpb` artifact.
