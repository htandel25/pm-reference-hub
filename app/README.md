# PM Hub

A chat app for project managers. You drop in briefs, SOWs, meeting notes, emails, screenshots and links, and Claude files them in the `pm/` folder of your project's GitHub repo:

- it keeps every original
- it writes a short summary next to each one
- it sorts things into folders and keeps `pm/INDEX.md` up to date
- it answers questions about what's already filed

Nothing reaches GitHub until you review the changes and press **Push to GitHub**.

PM Hub runs on your own computer. It is a small local server on `127.0.0.1` plus a web page in your browser, so nobody else on the network can reach it. It works on Windows and macOS.

![Chat](docs/screenshots/06-chat.png)

## Install (for PMs)

You don't need to know Git or Node.js. Paste one line and PM Hub installs itself, adds a **PM Hub** shortcut and opens it. Paste the same line again later to update it.

**Windows:** open **PowerShell** (Start, type PowerShell, press Enter), paste this line and press Enter. You don't need admin rights.

```powershell
irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 | iex
```

**Mac:** open **Terminal** (⌘ Space, type Terminal), paste this line and press Return.

```sh
curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh | bash
```

Until PM Hub is merged into `main`, replace `main` in these lines with `refs/heads/htandel25/pm-chat-app`.

The installer:

- installs whatever is missing: Node.js, and Git with Git Credential Manager (for the GitHub sign-in)
  - Windows: with winget for your user only, or as private copies in the PM Hub folder (no admin needed)
  - Mac: Node.js with Homebrew if you have it, or a private copy; Git from Apple's Command Line Tools; a private copy of Git Credential Manager
- checks your Claude sign-in (only a warning if you're not signed in: PM Hub has a **Sign in to Claude** button)
- downloads PM Hub to `%LOCALAPPDATA%\PMHub` (Windows) or `~/Library/Application Support/PMHub` (Mac)
- builds it
- adds a **PM Hub** shortcut: Start menu and desktop on Windows, Applications on Mac
- opens PM Hub in your browser

If something fails, it says what went wrong in plain English. PM Hub runs in the background with no console window. The shortcut opens it, or brings it back if it's already running.

**Already use Claude Code?** Paste the prompt from [docs/install-prompt.md](../docs/install-prompt.md) into it. Claude Code runs the right line for your computer, fixes anything that goes wrong, checks your Claude sign-in, opens PM Hub, and adds PM Hub's commands to Claude Code itself. In a new Claude Code chat you can then type `/pm-connect <GitHub link>`, drop in files or notes and say "file this", and use `/pm-status` and `/pm-push`: the same filing rules and the same pm/-only guard as the app, on the same project copies. The one-line installer also adds these commands, quietly, when it finds the `claude` command. See [PM Hub's commands in Claude Code](../README.md#pm-hubs-commands-in-claude-code-the-plugin).

**Uninstall:** run `powershell -File "$env:LOCALAPPDATA\PMHub\uninstall.ps1"` (Windows) or `bash ~/Library/Application\ Support/PMHub/uninstall.sh` (Mac). Your chats and settings are kept To remove the Claude Code commands too: `claude plugin uninstall pm-hub@pm-reference-hub`.

## Install from source (developers)

### What you need

| | |
|---|---|
| **Node.js 20.11 or newer** | [nodejs.org](https://nodejs.org) (the LTS installer is fine) |
| **Git with Git Credential Manager** | [git-scm.com](https://git-scm.com). Git for Windows includes Git Credential Manager. On a Mac, install it from [git-credential-manager](https://github.com/git-ecosystem/git-credential-manager/releases) (or run install.sh, which adds a private copy). |
| **GitHub CLI (`gh`)**, optional | [cli.github.com](https://cli.github.com). Only used to open pull requests. Without it, the pull-request option says "Install GitHub CLI to use this". |
| **A Claude sign-in** | Sign in from inside PM Hub (it ships with Claude Code), or use an Anthropic API key (see below). |

### Install and run

```sh
git clone https://github.com/htandel25/pm-reference-hub.git
cd pm-reference-hub/app
npm install
npm start
```

`npm start` builds the app and opens **http://127.0.0.1:4823** in your browser. If that port is busy, it uses the next free one and prints the address. Keep the terminal window open while you use PM Hub, and press `Ctrl+C` to stop it.

For development, `npm run dev` runs the server with reload plus the Vite dev server on http://localhost:5173.

## First run

The first screen walks you through three steps.

![Onboarding](docs/screenshots/01-onboarding.png)

### 1. Sign in to Claude

PM Hub uses whichever of these works:

- **Claude sign-in (easiest).** If you already use Claude Code on this computer, there's nothing to do. Otherwise PM Hub shows a **Sign in to Claude** button in place of the chat box. It runs `claude auth login` with the Claude Code that ships inside PM Hub: your browser opens claude.ai, you approve, and PM Hub unlocks itself. If claude.ai shows a code instead, paste it into PM Hub.
- **Anthropic API key.** Open **Settings → Claude**, paste a key that starts with `sk-ant-`, and press **Test**. The key is saved only in PM Hub's app-data folder on your computer (see [Where things are stored](#where-things-are-stored)), never in a repo.

Until one of these works, the chat shows the sign-in button instead of the chat box.

### 2. Sign in to GitHub

PM Hub signs in to GitHub with Git Credential Manager (GCM), the same helper Git for Windows uses. If GCM already has your GitHub account, there's nothing to do.

Otherwise press **Sign in to GitHub**. GitHub opens in your browser: click **Authorize**, and PM Hub notices by itself. GCM keeps the sign-in in Windows Credential Manager or the macOS keychain. You never paste a token into PM Hub, and you don't need the GitHub CLI.

If GCM holds more than one GitHub account, pick the one to use under the sign-in status.

### 3. Add a project

Press **Add project** and paste the repo's GitHub link, for example `https://github.com/acme/website`.

![Add project](docs/screenshots/02-add-project.png)

PM Hub makes its own copy of the repo:

- Windows: `%APPDATA%\pm-hub\projects\<owner>__<repo>`
- macOS: `~/Library/Application Support/pm-hub/projects/<owner>__<repo>`

It never uses or changes a checkout you already have elsewhere.

By default it makes a **light copy**: only `pm/` and the top-level files, with file contents downloaded when needed. A multi-GB repo becomes a few MB and takes seconds to add. Tick **Download the whole repo** if you want Claude to be able to read the code as well.

## Using it

- **New chat** starts a conversation. Conversations are saved per project and come back after a restart.
- **Attach** files, or paste or drag them in: PDF, Word, Excel, email (`.eml`), images and screenshots, text. Paste links straight into the message.
- **Model and effort** are picked in the composer. Sonnet 5.5 at medium effort is the default; you can change the default in Settings.

  | Model | Best for |
  |---|---|
  | Opus 5.5 | most capable |
  | Sonnet 5.5 (default) | balanced |
  | Haiku 5.5 | quickest and cheapest |
  | Fable 5.2 | |

  Effort can be low, medium, high, xhigh or max.

  ![Model picker](docs/screenshots/04-model-picker.png)

- Each thing Claude does appears as a small step, for example "Saved pm/meetings/2026-12-09-kickoff.md". Click a step to see its details, or open the file.
- **Stop** (the square button) ends the current reply.
- Rename or delete chats from the `…` menu in the sidebar.

## How `pm/` is organised

Claude only ever writes inside `pm/`. A typical layout:

```
pm/
  INDEX.md                      ← catalogue of everything, newest first
  briefs/
    2026-12-09-homepage-brief.docx     ← the original, untouched
    2026-12-09-homepage-brief.md       ← Claude's summary, linking to the original
  meetings/
    2026-12-09-kickoff-call.md         ← tidy note: attendees, decisions, actions, your original wording
  links/
    2026-12-09-wcag-2-2.md             ← link card: what it is and why it matters
  sows/  decisions/  client-feedback/  emails/  assets/  research/  status-reports/  risks/
```

- **File names** follow `YYYY-MM-DD-short-title.ext`. The date is the one the document is about, such as the meeting date, when Claude can tell; otherwise it is today.
- **Summaries** sit next to their originals and cover the key points, decisions, owners and dates.
- **`pm/INDEX.md`** is a table with one row per reference: date, link, category, who added it, and a one-line summary. Claude updates it every time it files something. `.git/info/attributes` sets `merge=union` on the index, so two people adding rows at the same time don't conflict.
- **When Claude is unsure** where something belongs, it asks one short question with a few suggested folders.
- **Subfolders.** If you tell Claude to work in a subfolder ("file everything under pm/hub-test"), it treats that as the root and keeps a separate `INDEX.md` there.

Ask questions in the same chat, such as "What did we decide about the footer?" Claude searches `pm/` and answers with links to the sources.

## How sync works

The pill in the top-right corner always shows where you stand:

| Pill | Meaning |
|---|---|
| **Up to date** | your copy matches GitHub |
| **3 changes not pushed** | Claude filed things that are only on your computer |
| **2 new on GitHub** | teammates pushed; press **Pull latest** |

Click the pill to open the **Sync** panel.

![Sync panel](docs/screenshots/07-sync-panel.png)

The panel shows:

- **New, changed and deleted files** in `pm/`. Click a file to preview it, or to see a line-by-line diff if it changed. **Discard** throws away one file's local changes, after you confirm.
- **Unpushed commits**, and whether GitHub has newer changes.
- **A description of the update.** Claude drafts it and you can edit it. It always ends with `added by <your git name> via PM Hub`.

  ![Commit message](docs/screenshots/08-commit-message.png)

- **Where to push**, set per project:
  - **Straight to main** (the default branch). Your references appear on GitHub right away. New projects start here, unless GitHub reports that the branch is protected.
  - **Open a pull request.** PM Hub pushes to your own `pm-hub/<your-github-login>` branch and opens a pull request with `gh`. Use this when the default branch is protected. This option needs the GitHub CLI: without it, it reads "Install GitHub CLI to use this". A project already set to pull requests still pushes its branch and links to GitHub's "open a pull request" page.

**Empty repos.** A brand-new GitHub repo with no commits has no branch yet. PM Hub works on `main` and the Sync panel says: *"This repo is empty. Your first push will create the main branch with your pm folder."* Until that first push:

- pushes go straight to `main`
- **Pull latest** is switched off, because there's nothing to pull
- the pull-request option is greyed out, because a pull request needs a branch to merge into

After the first push, everything works as normal.

![Empty repo](docs/screenshots/11-empty-repo.png)

When you press **Push to GitHub**, PM Hub:

1. Stages and commits **only `pm/`**. Anything else in the repo is never committed.
2. Pulls the latest from GitHub with `git pull --rebase`.
3. Pushes. If someone pushed at the same moment, it tries once more.

Then the pill goes back to **Up to date**, with a link to the commit (or the pull request).

![Up to date](docs/screenshots/09-up-to-date.png)

When something goes wrong, you get a plain-language message instead of Git output:

| Problem | What PM Hub tells you |
|---|---|
| **Offline** | "Can't reach GitHub right now. Check your internet connection…" Your changes stay on your computer. |
| **Signed out** or **no access** | Sign in to GitHub again, or ask the repo owner for write access. |
| **Push rejected** (for example, a protected branch) | Switch the project to pull-request mode. |
| **Conflict** | Names the file. Choose **Keep my version and push**, or **Discard** your change and pull. |

PM Hub itself never deletes anything on GitHub. Pushes happen only when you click.

## Safety

- **Writes only inside `pm/`.** Every write Claude attempts is checked twice before it runs: once in the Agent SDK permission callback (`canUseTool`) and once in a `PreToolUse` hook. The check resolves `..` and symlinks, so paths like `pm/../NOTES.md` are refused too. Claude can read the rest of the repo for context.
- **No shell or git for Claude.** Claude can't run shell commands or git. All git work is done by PM Hub itself, and only when you press Push, Pull or Discard.
- **Local only.** The server listens on `127.0.0.1` and refuses requests from other sites (Host and Origin checks).
- **Secrets stay in app data.** Your API key lives in `settings.json` in app data (file mode 600 on macOS), never in a repo. PM Hub's own scratch files (`.pm-hub/`) are excluded from git through `.git/info/exclude`.

## Where things are stored

| | Windows | macOS |
|---|---|---|
| App data | `%APPDATA%\pm-hub` | `~/Library/Application Support/pm-hub` |
| Settings (model, effort, theme, API key) | `settings.json` | same |
| Project list | `projects.json` | same |
| Chats and Claude session ids | `conversations/<project>/<chat>.json` | same |
| Repo copies | `projects/<owner>__<repo>` (you can change the folder in Settings) | same |

Environment overrides: `PM_HUB_DATA_DIR` sets the app-data folder and `PM_HUB_PORT` sets the port.

## Settings

Open **Settings** at the bottom of the sidebar:

- Claude status, with a **Test** button and the API key field
- GitHub sign-in
- default model and effort
- theme: light, dark, or follow the system
- projects folder
- remove a project (this deletes PM Hub's copy; anything you haven't pushed is lost, and the app warns you first)

## Tests

```sh
npm test            # unit tests: write guard, path cleaning, git status parser, INDEX.md, labels
npm run typecheck
npm run test:guard  # live check of the write guard against the real Claude Agent SDK (uses Haiku, a few cents)
```

`test:guard` gives Claude a neutral prompt that tells it to attempt writes to `NOTES.md`, `pm/../ESCAPE.md` and `README.md`, plus one write inside `pm/`. It then checks on disk that only the `pm/` write happened. This test is needed because, in the app itself, Claude's instructions already make it refuse those writes before the guard is reached.

## Project layout

```
src/server/   Node + TypeScript server (Express)
  main.ts       entry point; startPmHub() is exported so an Electron shell can host it later
  server.ts     HTTP API, streaming chat (NDJSON), server-sent events
  agent.ts      Claude Agent SDK runner, system prompt, write guard wiring
  pmTools.ts    in-process MCP tools: save_reference, write_note, update_index, search_pm, …
  policy.ts     which tools are allowed, and the pm/-only write rule
  git.ts        clone, status, diff, commit, pull --rebase, push, pull requests
  github.ts     GitHub sign-in through Git Credential Manager, REST calls, optional gh for pull requests
  claudeLogin.ts  "Sign in to Claude" with the Agent SDK's bundled Claude Code
src/web/      React UI (Vite)
src/shared/   types shared by both
test/         unit tests (Vitest)
scripts/      live guard check
```
