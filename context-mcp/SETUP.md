# Project Context connector: setup and test steps

Follow these steps in order. You can do them by hand, or hand this file to Claude Code ("follow SETUP.md"). Every command runs **inside this folder**: the folder that holds this file, `package.json` and `manifest.json`. That holds wherever it lives: in the pm-reference-hub repo as `context-mcp/`, copied into another project, or on its own.

The only things you choose yourself are the **GitHub link of the project repo** and **your role** on it.

What the connector does: it gives Claude nine tools that read and add to the project's shared context, a folder in the project's GitHub repo (`project-context/` by default) where every role keeps what the team needs to know. Each role adds only to its own folders, and every entry passes a quality filter in the server before it is written. Only that folder is ever pushed.

| Tool | What it does |
| --- | --- |
| `pc_connect` | Connect the repo, set your role (and the folder, if not `project-context/`). Remembered. |
| `pc_add` | Add one entry. Refused, with reasons and nothing written, if a check fails. |
| `pc_check` | The same checks, without writing. |
| `pc_search`, `pc_read` | Find and read entries and documents. |
| `pc_recent` | What changed lately (for digests). |
| `pc_discard` | Take back an entry that isn't pushed yet. |
| `pc_status`, `pc_push` | What isn't on GitHub yet; push it. |

Prompts (slash commands in Claude): `pc-ask` (answer with sources), `pc-fsd` (draft a functional spec), `pc-tracker` (digest of what changed), `pc-plan` (plan work that respects decisions, rules and past mistakes), `pc-rules` (the rules).

### Folders and roles

| Folder | Holds | Must have | Who adds |
| --- | --- | --- | --- |
| `project/` | scope, goals, people, timeline, environments, FSDs | a title | pm, ba, strategy |
| `decisions/` | what was decided, why, who agreed | `## Decision`, `## Why` | pm, ba, strategy, dev-lead |
| `how-to/` | recurring tasks, step by step | `## Steps` | pm, ba, content, dev-lead, dev, qa |
| `glossary/` | one term per entry | `## Meaning` | pm, ba, strategy, content, dev-lead |
| `components/` | one component per entry | `## Purpose`, `## Usage` | dev-lead, dev |
| `mistakes/` | what went wrong, the fix, how to avoid it | `## What happened`, `## Fix`, `## How to avoid` | dev-lead, dev, qa |
| `patterns/` | approaches to reuse | `## When to use`, `## How` | dev-lead, dev |
| `qa-findings/` | problems found in testing | `## Steps to reproduce`, `## Expected`, `## Actual` | qa |
| `rules/` | rules everyone follows, with the reason | `## Rule`, `## Why` | dev-lead |

Everyone reads everything. The table is `src/folders.ts`; change it there and the rules Claude reads change with it.

### The quality filter

| Check | Refused when | Can it be overridden? |
| --- | --- | --- |
| Safe | a password, key, token, connection string or card number is in the entry, the go-ahead, the INDEX line or the attached original. An original that can't be read as text (zip, PowerPoint, old Word/Excel, a broken PDF) isn't kept, because it can't be checked. Pictures are kept unchecked. | Never |
| Worth keeping | fewer than 15 words, mostly placeholders (TBD, TODO, lorem ipsum), or over 100,000 characters | No: write more, split it, or don't add it |
| Complete | a section the folder needs is missing or empty | No: fill it in, or ask the person |
| Not a duplicate | same title, or nearly the same text, in the same folder | With the person's go-ahead (their words are recorded in the entry), or by replacing the old entry |
| No contradiction | entries on the same topic exist anywhere in the context | Claude reads them and passes their paths (`related_checked`); if one contradicts, it asks the person and replaces it with their go-ahead (`supersedes`), and the old entry is marked "Replaced" |

---

## 1. Check the prerequisites

Open a terminal in this folder: PowerShell on Windows, Terminal on macOS.

| Needed | Check | Expected | If missing |
| --- | --- | --- | --- |
| Git | `git --version` | `git version 2.x` | Windows: `winget install --id Git.Git -e` (includes Git Credential Manager). macOS: `xcode-select --install`. Or the installer from https://htandel25.github.io/pm-reference-hub/ |
| Git Credential Manager (GitHub sign-in) | `git credential-manager --version` | a version number | Windows: comes with Git for Windows. macOS: `brew install --cask git-credential-manager` |
| Node.js 20 or newer (**only to build**, and for the manual-config and Claude Code ways) | `node --version` | `v20` or higher | https://nodejs.org (LTS), or Windows: `winget install OpenJS.NodeJS.LTS`, macOS: `brew install node` |
| Claude desktop app and/or Claude Code | desktop: open Claude; Code: `claude --version` | Claude opens / a version | https://claude.ai/download, Claude Code: https://claude.com/claude-code |
| Access to the repo | open the repo link in your browser while signed in to GitHub | the repo page shows | ask the repo owner to add your GitHub account |

People who only install the `.mcpb` file (step 3A) need **Git and Git Credential Manager only**. Claude runs the connector with its own built-in Node.js.

## 2. Build the connector

```
npm ci
npm run pack
npm test
```

Check:
- `npm run pack` ends with `Packed dist/project-context.mcpb` (Windows prints `dist\project-context.mcpb`).
- `npm test` ends with all tests passed. The "copies from PM Hub" tests are skipped when this folder is outside the pm-reference-hub repo; that is expected.
- The connector is now in `dist/server/index.mjs` (one file) and `dist/project-context.mcpb` (the desktop extension).

Quick check without Claude: `node scripts/call.mjs pc_status` should print `OK No project connected yet...` (or the connected project).

## 3. Install it in the Claude desktop app

Pick **one** of A or B, not both (both would give Claude the tools twice).

### A. The extension (no Node.js needed)

1. Double-click `dist/project-context.mcpb`, or drag it onto the Claude window. (Or in Claude: **Settings → Extensions → Advanced settings → Install Extension…** and choose the file.)
2. Claude shows **Project Context** with its nine tools. Click **Install**.
3. In **Settings → Extensions**, check that **Project Context** is switched on.
4. Start a **new chat**.

To share with the team, send them `dist/project-context.mcpb`. They do steps 1-4 and need only Git (step 1).

To remove: **Settings → Extensions → Project Context → Uninstall**.

### B. Manual config (developers, needs Node.js)

```
npm run desktop-config
```

This adds `project-context` to Claude's `claude_desktop_config.json` (it finds the file for the Microsoft Store app, the claude.ai installer and macOS) and backs up the old file next to it as `claude_desktop_config.json.before-project-context.bak`. Then **fully quit Claude** (Windows: right-click the Claude icon in the system tray → Quit; macOS: Claude menu → Quit) and open it again.

If it says it can't find the config file: in Claude open **Settings → Developer → Edit Config**, save the file once, and run the command again.

To remove: `npm run desktop-config -- --remove`, then quit and reopen Claude.

## 4. Add it to Claude Code

Windows (PowerShell, in this folder):

```
claude mcp add --scope user project-context -- node "$PWD\dist\server\index.mjs"
```

macOS (Terminal, in this folder):

```
claude mcp add --scope user project-context -- node "$PWD/dist/server/index.mjs"
```

Check: `claude mcp list` shows `project-context: node ... - ✓ Connected`.

`--scope user` makes it available in every folder. To try it in one folder only, run the command from that folder with `--scope local` instead. To remove: `claude mcp remove --scope user project-context`.

## 5. Use it

Type these into a **new** Claude chat (desktop) or a `claude` session. Allow the Project Context tools when Claude asks.

1. **Connect** (once; it is remembered):
   > Connect https://github.com/ai-agent-hztl/ta-horizontal. I'm the PM. Keep the context in pm/hub-test/context.

   Leave out the last sentence on a real project: the context then goes in `project-context/`. Expected reply: "Connected to ai-agent-hztl/ta-horizontal…", with the local copy, the context folder, your role and the folders you can add to. A repo that isn't on this computer yet downloads a light copy (only the context folder and the top-level files). If that takes longer than about 45 seconds, it carries on in the background. Ask "is it ready?" after a minute.

2. **Add a decision from a document**: give its path (in the desktop app, attach it *and* keep it in Downloads, Desktop or Documents):
   > Add the decision from my notes: C:\Users\me\Downloads\search-review-notes.txt

   Claude reads the document, writes the entry with `## Decision` and `## Why`, and adds it. The original is kept next to the entry.

3. **See the filter work**:
   > Add a glossary entry: "PLP" means product listing page.

   Expected: refused as too thin, then Claude asks you for more (where the term is used, what it is not) or writes a fuller entry from what the context already says.

   > Add a decision: search results use infinite scroll instead of pagination.

   Expected: refused because a decision on the same topic exists. Claude reads it, tells you they contradict, and asks which is right. Say "the new one replaces it" and it is added with the old one marked "Replaced".

4. **Ask**:
   > How many search results per page, and why?

   Or use the prompt: `/pc-ask` (Claude Code: `/mcp__project-context__pc-ask`; desktop: the **+** menu → Project Context).

5. **Take something back** before it is pushed:
   > Take back the PLP glossary entry, I don't want it.

   The entry, its original, its INDEX.md row and any "Replaced" note it put on an older entry are undone. Pushed entries stay; to change one, add a replacement.

6. **Push**:
   > Push it to GitHub.

   Expected: "Pushed to GitHub (main)" and a commit link. If `main` is protected, it pushes a branch and gives a pull request link.

## 6. Confirm it worked

- Open the commit link: it lists only files under the context folder (here `pm/hub-test/context/…`).
- Ask "What's not pushed yet?": "Nothing is waiting: GitHub has everything added here."
- On disk: the light copy is in `%APPDATA%\project-context\projects\<owner>__<repo>` (Windows) or `~/Library/Application Support/project-context/projects/<owner>__<repo>` (macOS). `<context folder>/INDEX.md` lists every entry.
- With the GitHub CLI (optional): `gh api repos/ai-agent-hztl/ta-horizontal/commits/main --jq "[.files[].filename]"` lists only `pm/hub-test/context/...` files.

## 7. When something is missing

| What Claude says | What to do |
| --- | --- |
| "The Project Context connector needs Git on this computer…" | Install Git (step 1), fully quit and reopen Claude, try again. |
| "No role yet" / "No role is set for this project" | Tell Claude your role: pm, ba, strategy, content, dev-lead, dev or qa. |
| "As … you can add to …, not …" | Your role doesn't cover that folder. Ask someone whose role does, or ask Claude to put it in one of yours if it fits there. |
| "Nothing was added. The quality filter found: …" | Do what it says: remove the secret, fill in the missing section, or answer Claude's question about the related entry. |
| A browser window opens asking to sign in to GitHub | That's Git Credential Manager: sign in with the GitHub account that can see the repo. The connector never asks for a token or password in the chat; never paste one there. |
| "None of the GitHub accounts signed in on this computer (…) can see owner/repo" | Ask the repo owner to add your account, or sign in with the right one: `git credential-manager github login`, then connect again. |
| "GitHub didn't accept the push…" | Your account can read but not write the repo: ask the owner for write access. |
| "Can't reach GitHub right now…" | Check the internet or VPN; your entries are safe on this computer, push again later. |
| Claude doesn't show the Project Context tools | Desktop: Settings → Extensions → Project Context is on, and start a new chat. Claude Code: `claude mcp list`. |

## 8. Use it with a different project

Nothing in the connector is tied to ta-horizontal. In a new chat:

> Connect https://github.com/acme/website. I'm a developer.

- The context goes in `project-context/` unless you name another folder when connecting.
- Connecting another repo switches the project; your role is remembered per project.
- An empty repo works: the first push creates its `main` branch.
- These light copies are separate from PM Hub's (PM Hub's only check out `pm/`).

If you copied this folder into another project's repo, build it there (step 2) and install it the same way (step 3 or 4). Which project it works on is set only by the repo link you give in step 5.1, never by where this folder lives.

## Files in this folder

- `src/folders.ts`: the folders, roles and required sections (one table for both the rules and the checks).
- `src/quality.ts`: the quality filter. `src/entries.ts`: adding entries (role check, filter, writing, INDEX.md, replacing).
- `src/server.ts`: the tools and prompts. `src/connect.ts`, `src/state.ts`: connecting and what is remembered.
- `src/core/` and `src/filing.ts`: PM Hub's git, GitHub sign-in, write guard, index and document-reading code, copied from pm-reference-hub (`npm run sync` there). Don't edit them here.
- `manifest.json`: the `.mcpb` manifest. `scripts/build.mjs` builds and packs it.
- `scripts/desktop-config.mjs`: the manual desktop config. `scripts/call.mjs`: call one tool without Claude.
- `test/`: the filter, roles, the write guard (with a property test), the tools against a local git repo, and the built bundle over stdio.
