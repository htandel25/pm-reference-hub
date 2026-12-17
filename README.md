# PM Reference Hub

A single web page that lets a project manager add reference material to a project's GitHub repo without using Git. Files, text notes and links are committed straight into the repo's `pm/` folder (or a subfolder you choose), so the delivery team and any AI agents working in the repo can find them.

**PM Hub**, the chat app for PMs, lives in [`app/`](app). The site's home page (`index.html`) is the PM Hub download page, with one-line installers ([`install.ps1`](install.ps1), [`install.sh`](install.sh)), and a [Claude Code install prompt](docs/install-prompt.md) that also adds [PM Hub's commands to Claude Code](#pm-hubs-commands-in-claude-code-the-plugin).

Upload page: https://htandel25.github.io/pm-reference-hub/upload.html

The upload page is one static `upload.html`: no build step, no server, no backend. The optional **Sign in with GitHub** button uses a small Cloudflare Worker in [`worker/`](worker) for the OAuth handshake only.

## What it does

- **Sign in with GitHub** (when set up), or paste an access token instead. After sign-in your username is filled in for you.
- **Connect** to a repo with its link. The page checks the repo exists and that you can write to it.
- **Sign out** removes the token from the page and this computer.
- **Add a reference** in one of three ways:
  - **Files**: drop or pick any files (PDF, Word, images, spreadsheets…), up to 50 MB each.
  - **Text note**: a title and a note, saved as a dated Markdown file.
  - **Link**: a URL, a title and an optional "why it matters", saved as a dated Markdown file.
- **Subfolder** (optional): put the item in e.g. `pm/meetings` or `pm/designs`.
- **Never overwrites**: if a file with the same name already exists, the new one gets a timestamp suffix.
- **What's in the folder**: lists what is already in `pm/`, with links to each item on GitHub.
- Each item is its own commit, with a message naming who added it.

## How a PM uses it

1. Open the page and paste the repo link.
2. Click **Sign in with GitHub** and approve. You come back signed in and connected.
   - No sign-in button, or prefer a token? Open **Use an access token instead**, create a token (one time, see below), paste it, and click **Connect**.
3. Tick **Remember the token on this computer** if you don't want to sign in or paste a token each time.
4. Choose **Files**, **Text note** or **Link**, fill it in, optionally set a subfolder, and click **Add to GitHub**.

### Which token?

- **Sign in with GitHub** works for every repo you can write to, including private repos on someone else's personal account where you are a collaborator.
- A **fine-grained token** is the narrowest option, but it can only reach repos owned by you or by an organisation. It **cannot** reach a repo on another person's personal account (GitHub answers "Repo not found"), even if you are a collaborator.
- A **classic token** with the `repo` scope works for those repos too (https://github.com/settings/tokens/new?scopes=repo), but it can reach every repo you can access, so give it a short expiry.

### Creating a fine-grained token

1. On GitHub go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token** (direct link: https://github.com/settings/personal-access-tokens/new).
2. Give it a name (e.g. "PM Reference Hub") and an expiry date.
3. **Resource owner**: the organisation or account that owns the project repo. Some organisations need an admin to approve the token before it works.
4. **Repository access**: choose **Only select repositories** and pick the one project repo.
5. **Permissions → Repository permissions → Contents**: set to **Read and write**. Leave everything else as is (Metadata: Read-only is added automatically).
6. Click **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once.

## Where your token goes

- The token stays in your browser. It is sent only to `api.github.com`, over HTTPS, to read and write the repo you connected.
- It is never sent to this page's host or to anyone else; the page has no server. With Sign in with GitHub, the sign-in Worker receives the token from GitHub once and passes it straight to your browser in the URL fragment (never the query string); it does not store it.
- If you tick **Remember the token on this computer**, it is kept in this browser's local storage on this computer only. Untick it and connect again to forget it, or clear the site's data.
- Use a token limited to one repo with Contents: Read and write, and give it an expiry date. You can revoke it on GitHub at any time.

## Setting up Sign in with GitHub (page owner, one time)

The button stays disabled until the page owner sets it up:

1. `cd worker`, then `npx wrangler login` and `npx wrangler deploy` (free Cloudflare account). Note the Worker URL.
2. Create a GitHub OAuth App at https://github.com/settings/developers with homepage `https://htandel25.github.io/pm-reference-hub/` and callback URL `<Worker URL>/callback`.
3. `npx wrangler secret put CLIENT_ID` and `npx wrangler secret put CLIENT_SECRET` with the app's values.
4. Set `const SIGNIN_URL = '<Worker URL>';` at the top of the script in `upload.html`, then commit and push.

Full steps, troubleshooting, and the narrower GitHub App alternative: [docs/SIGN-IN-SETUP.md](docs/SIGN-IN-SETUP.md).

## Hosting

The page is served by GitHub Pages from the `main` branch root of this repo. To run it anywhere else, open `upload.html` in a browser or host the file on any static host.

## PM Hub's commands in Claude Code (the plugin)

Setting PM Hub up also adds it to Claude Code itself, so a PM who uses Claude Code (the **Code** tab in the Claude desktop app, or the `claude` command) can file references from there as well as from the app. There is no separate route: the [Claude Code install prompt](docs/install-prompt.md) installs the app and adds the PM Hub plugin, and the one-line installers add the plugin quietly when they find the `claude` command. The plugin lives in [`plugin/pm-hub`](plugin/pm-hub); this repo is also its marketplace ([`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json)).

What the prompt and the installers run (safe to repeat):

```
claude plugin marketplace add htandel25/pm-reference-hub
claude plugin marketplace update pm-reference-hub
claude plugin install pm-hub@pm-reference-hub
claude plugin update pm-hub@pm-reference-hub
```

(Inside Claude the same lines work with `/plugin` in place of `claude plugin`. To try an unmerged branch, add the marketplace with `claude plugin marketplace add "https://github.com/htandel25/pm-reference-hub.git#<branch>"`.)

Then, in a new Claude Code chat:

| Type | What happens |
| --- | --- |
| `/pm-connect https://github.com/acme/website` | Downloads a light copy of the repo with only `pm/`, `presales/`, `.claude/` and the top-level files (a multi-GB repo takes seconds to minutes), or reuses one already on the computer, including the PM Hub app's copy in `%APPDATA%\pm-hub\projects` (`~/Library/Application Support/pm-hub/projects` on a Mac). Works with empty repos too. With several GitHub accounts signed in, it uses the one that can see the repo (or `--account <login>`). |
| "file this", dragging files in, pasting notes or a link | Claude keeps the original, writes a summary next to it (Key points, Decisions, Action items, Dates and deadlines, Open questions), files it in the right folder and updates `pm/INDEX.md`. "Use pm/hub-test" makes that subfolder the root. Questions such as "what did we decide about the footer?" are answered from `pm/` with links. |
| `/pm-file <what>` | The same filing for PMs as a command, into `pm/`, then **pushed to GitHub straight away**. |
| `/presales-file <what>` | Pre-sales: RFPs, proposals, estimates, client briefs, call notes, emails and links, filed into `presales/` with a summary and `presales/INDEX.md`, then pushed straight away. |
| `/ba-file`, `/strategy-file`, `/content-file`, `/devlead-file`, `/dev-file`, `/qa-file` `<what>` | Every other role adds to the shared `project-context/` folder (project, decisions, how-to, glossary, components, mistakes, patterns, qa-findings, rules), only into the folders its role covers. Each entry goes through the Project Context connector's quality filter (`plugin/pm-hub/scripts/pc.mjs`, built from `context-mcp/`; needs Node.js): no secrets, complete, not a duplicate, related entries checked. Pushed straight away; in a developer's full copy it is committed on the current branch instead. |
| `/pc-ask`, `/pc-fsd`, `/pc-tracker`, `/pc-plan` | Answer from the project context with sources, draft a functional spec, digest what changed, plan work around recorded decisions, rules and mistakes. |
| `/pm-status` | What changed in `pm/`, `presales/` and `project-context/` and isn't on GitHub yet, in plain words. |
| `/pm-push` | Retries a push. Stages `pm/` and `presales/` only, commits (Claude writes the message), pulls with rebase and pushes, like the app's Sync panel. The first push to an empty repo creates its `main` branch; a protected branch gets its own `pm-hub/<login>` branch and a pull request link. `--keep-mine` settles a clash in favour of your version. |

### PM Hub built into a project (no `/plugin`, no `/pm-connect`)

**Developers, once per project:** commit the PM Hub settings to the project repo: `.claude/settings.json` with `extraKnownMarketplaces` (this repo) and `enabledPlugins` (`pm-hub@pm-reference-hub`). The file, the steps and a helper that puts it on a branch and opens the pull request link (it never pushes to the default branch): [`project-template/`](project-template). From a clone of the project:

```
curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/project-template/add-pm-hub.sh | sh
```

**PMs, per project:** one line downloads a light copy with only `pm/` and `.claude/` (and the top-level files), or reuses the copy already on the computer, then starts Claude Code in it. It needs no Node.js; it installs Git and Claude Code for the user if they're missing, and GitHub sign-in goes through Git Credential Manager.

| Computer | Paste this, with the project's repo |
| --- | --- |
| Windows (PowerShell) | `$env:PMHUB_REPO='your-org/your-repo'; irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.ps1 \| iex` |
| macOS (Terminal) | `curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.sh \| bash -s your-org/your-repo` |

The first time, Claude Code asks whether to trust the folder; after **Yes** it adds the PM Hub plugin by itself (from the project's settings), and `/pm-status`, "file this" and `/pm-push` work straight away. Options: `PMHUB_BRANCH` / `--branch` opens another branch (PM Hub then pushes to that branch), `PMHUB_FOLDER` / `--folder` picks where the copy lives. The scripts are [`open.ps1`](open.ps1) and [`open.sh`](open.sh); they run the plugin's own `pm.sh connect`, so the copy is the same one `/pm-connect` and the PM Hub app use. The Claude desktop app has no documented way to open its Code tab on a folder from a command, so the line opens Claude Code in the terminal and also prints the folder to pick in the desktop app's Code tab.

How a folder counts as connected:

- A PM's **light copy** of a project whose committed `.claude/settings.json` turns `pm-hub@pm-reference-hub` on is connected by itself the first time any PM Hub command runs there; from then on the `pm/`-only guard is on in that folder.
- A developer's **full clone** of the same project is never connected by itself, and running a PM Hub command there doesn't lock the session to `pm/`, so developers keep writing code. `/pm-connect` still works there if someone wants it.
- Projects without the settings file work as before: `/pm-connect <GitHub link>`.

How it fits together:

- **Same filing rules as the app.** They live in one file, [`shared/filing-rules.md`](shared/filing-rules.md). `npm run rules` (in `app/`) writes them into the app's system prompt ([`app/src/server/filingRules.ts`](app/src/server/filingRules.ts)) and into the plugin's filing skill; `app/test/filingRules.test.ts` fails if either copy differs.
- **Same pm/-only guard.** A `PreToolUse` hook ([`hooks/guard.sh`](plugin/pm-hub/hooks/guard.sh) + [`guard.awk`](plugin/pm-hub/hooks/guard.awk)) mirrors [`app/src/server/policy.ts`](app/src/server/policy.ts): in a PM Hub session, Write, Edit, MultiEdit and NotebookEdit may only write strictly inside the project's `pm/` (never `.git`, never through a symlink); Bash may run read-only commands and file commands whose targets are inside `pm/`; git is limited to read-only subcommands (pushing is `/pm-push`'s job); interpreters, `$(...)`, variables in paths and unknown programs are refused. A "PM Hub session" is one that has run the plugin's script (`/pm-connect`, `/pm-status`, `/pm-push` or filing) or works inside a connected project folder; other Claude sessions are left alone. If the hook can't run, the tool call is blocked (`onFailure: block`).
- **No Node.js.** The hook and [`scripts/pm.sh`](plugin/pm-hub/scripts/pm.sh) are POSIX `sh` + `awk` + `git`. The hook runs through `git -c alias.pmhub=!sh`, which uses Git's own `sh`, so it also works on Windows when Claude Code can't find Git Bash and uses PowerShell (there, only the plugin's script may run).
- **GitHub sign-in** goes through Git and Git Credential Manager, like the app: the first network step opens GitHub in the browser. No GitHub CLI, no tokens in files or chat.
- **Tests**: `sh plugin/pm-hub/tests/guard-test.sh` (the guard, about 110 cases), `sh plugin/pm-hub/tests/pm-test.sh` (connect, status, push, copy against local repos: empty repo, light copy, rebase, clash, a PM Hub project connected by itself, branches) and `sh project-template/tests/add-pm-hub-test.sh` (the developers' helper). CI runs both on Windows (Git Bash, gawk), macOS (BSD awk) and Ubuntu (dash, mawk, no Node.js): [`.github/workflows/plugin.yml`](.github/workflows/plugin.yml).

## PM Hub in the Claude desktop chat (the connector)

[`mcp/`](mcp) is a local MCP server ("PM Hub connector") for the normal Claude desktop app chat, and Claude Code. It has the same tools as the plugin: `pm_connect`, `pm_file`, `pm_status`, `pm_push`, `pm_list` and `pm_read`. It follows the same filing rules (`shared/filing-rules.md`) and the same `pm/`-only guard, enforced in the server, and it uses the app's own git and GitHub sign-in code. A PM installs it by double-clicking `pm-hub.mcpb`. Claude runs it with the Node.js it ships with, so the only thing the PM needs is Git, which the installers already set up.

How to build it, try it locally and install it: [mcp/README.md](mcp/README.md).

## Project context for the whole team (the starter-kit connector)

[`context-mcp/`](context-mcp) is built the same way as the PM Hub connector, for every role on a project: PM, BA, strategy, content, dev lead, developers and QA. Everyone reads and adds to one `project-context/` folder in the project repo (project, decisions, how-to, glossary, components, mistakes, patterns, qa-findings, rules), from the Claude desktop chat or Claude Code. Each role adds only to its own folders, and a quality filter in the server refuses entries that contain secrets, are too thin or incomplete, duplicate an existing entry, or skip a related entry that might contradict them. The role skills (`pc-ask`, `pc-fsd`, `pc-tracker`, `pc-plan`) come with it as prompts. Install by double-clicking `project-context.mcpb`.

How to build, install and test it: [context-mcp/SETUP.md](context-mcp/SETUP.md).
