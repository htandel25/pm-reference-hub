# PM Hub connector: setup and test steps

Follow these steps in order. You can do them by hand, or hand this file to Claude Code ("follow SETUP.md"). Every command runs **inside this folder**: the folder that holds this file, `package.json` and `manifest.json`. That holds wherever it lives: in the pm-reference-hub repo as `mcp/`, copied into another project, or on its own.

The only thing you choose yourself is the **GitHub link of the project repo** (for example `https://github.com/ai-agent-hztl/ta-horizontal`).

What the connector does: Claude gets six tools (`pm_connect`, `pm_file`, `pm_status`, `pm_push`, `pm_list`, `pm_read`) that file documents, notes and links into the repo's `pm/` folder with a summary, keep `pm/INDEX.md` up to date, and push `pm/` (and nothing else) to GitHub.

---

## 1. Check the prerequisites

Open a terminal in this folder: PowerShell on Windows, Terminal on macOS.

| Needed | Check | Expected | If missing |
| --- | --- | --- | --- |
| Git | `git --version` | `git version 2.x` | Windows: `winget install --id Git.Git -e` (includes Git Credential Manager). macOS: `xcode-select --install`, then step below for GCM. Or the PM Hub installer from https://htandel25.github.io/pm-reference-hub/ |
| Git Credential Manager (GitHub sign-in) | `git credential-manager --version` | a version number | Windows: comes with Git for Windows. macOS: `brew install --cask git-credential-manager` |
| Node.js 20 or newer (**only to build**, and for the manual-config and Claude Code ways) | `node --version` | `v20` or higher | https://nodejs.org (LTS), or Windows: `winget install OpenJS.NodeJS.LTS`, macOS: `brew install node` |
| Claude desktop app and/or Claude Code | desktop: open Claude; Code: `claude --version` | Claude opens / a version | https://claude.ai/download, Claude Code: https://claude.com/claude-code |
| Access to the repo | open the repo link in your browser while signed in to GitHub | the repo page shows | ask the repo owner to add your GitHub account |

PMs who only install the `.mcpb` file (step 3A) need **Git and Git Credential Manager only**. Claude runs the connector with its own built-in Node.js.

## 2. Build the connector

```
npm ci
npm run pack
npm test
```

Check:
- `npm run pack` ends with `Packed dist/pm-hub.mcpb` (Windows prints `dist\pm-hub.mcpb`).
- `npm test` ends with all tests passed. The "copies from the PM Hub app" tests are skipped when this folder is outside the pm-reference-hub repo; that is expected.
- The connector is now in `dist/server/index.mjs` (one file) and `dist/pm-hub.mcpb` (the desktop extension).

Quick check without Claude: `node scripts/call.mjs pm_status` should print `OK No project connected yet...` (or the connected project).

## 3. Install it in the Claude desktop app

Pick **one** of A or B, not both (both would give Claude the tools twice).

### A. The extension (the PM way, no Node.js needed)

1. Double-click `dist/pm-hub.mcpb`, or drag it onto the Claude window. (Or in Claude: **Settings → Extensions → Advanced settings → Install Extension…** and choose the file.)
2. Claude shows **PM Hub** with its six tools. Click **Install**.
3. In **Settings → Extensions**, check that **PM Hub** is switched on.
4. Start a **new chat**.

To share with a PM, send them `dist/pm-hub.mcpb`. They do steps 1-4 and need only Git (step 1).

To remove: **Settings → Extensions → PM Hub → Uninstall**.

### B. Manual config (developers, needs Node.js)

```
npm run desktop-config
```

This adds `pm-hub` to Claude's `claude_desktop_config.json` (it finds the file for the Microsoft Store app, the claude.ai installer and macOS) and backs up the old file next to it as `claude_desktop_config.json.before-pm-hub.bak`. Then **fully quit Claude** (Windows: right-click the Claude icon in the system tray → Quit; macOS: Claude menu → Quit) and open it again.

If it says it can't find the config file: in Claude open **Settings → Developer → Edit Config**, save the file once, and run the command again.

To remove: `npm run desktop-config -- --remove`, then quit and reopen Claude.

## 4. Add it to Claude Code

Windows (PowerShell, in this folder):

```
claude mcp add --scope user pm-hub -- node "$PWD\dist\server\index.mjs"
```

macOS (Terminal, in this folder):

```
claude mcp add --scope user pm-hub -- node "$PWD/dist/server/index.mjs"
```

Check: `claude mcp list` shows `pm-hub: node ... - ✓ Connected`.

`--scope user` makes it available in every folder. To try it in one folder only, run the command from that folder with `--scope local` instead. To remove: `claude mcp remove --scope user pm-hub`.

PMs who use Claude Code can also use the PM Hub plugin, which needs no Node.js.

## 5. Use it

Type these into a **new** Claude chat (desktop) or a `claude` session. Allow the PM Hub tools when Claude asks.

1. **Connect** (once; it is remembered):
   > Connect https://github.com/ai-agent-hztl/ta-horizontal and work inside pm/hub-test.

   Expected reply: "Connected to ai-agent-hztl/ta-horizontal…", with the local copy, branch, working folder and GitHub account. A big repo that isn't on this computer yet downloads a light copy (only `pm/` and the top-level files). If that takes longer than about 45 seconds, it carries on in the background. Ask "is it ready?" after a minute.

2. **File a note**: paste meeting notes:
   > File this meeting note from today: "Kickoff with the client. Decided the footer stays black. Jane sends the designs by Friday. Open question: who signs off the copy?"

3. **File a file**: in the desktop app, attach the document *and* keep it in your Downloads, Desktop or Documents folder (the connector keeps the original from there). In Claude Code, give the path:
   > File the SOW: C:\Users\me\Downloads\SOW v2.pdf

   (macOS: `/Users/me/Downloads/SOW v2.pdf`.) If you only give the file name, the connector looks for it in Downloads, Desktop and Documents.

4. **File a link**:
   > Save this link: https://www.figma.com/file/abc123/Homepage - the latest homepage designs.

5. **See what's waiting**:
   > What's not pushed yet?

6. **Push**:
   > Push it to GitHub.

   Expected reply: "Pushed to GitHub (main)" and a commit link. If `main` is protected, it pushes a `pm-hub/<your login>` branch and gives a pull request link.

7. **Ask questions** later:
   > What did we decide about the footer?

## 6. Confirm it worked

- Open the commit link from step 5.6: it lists only files under `pm/` (here `pm/hub-test/…`).
- Ask "What's not pushed yet?" again: "Nothing is waiting: GitHub has everything filed here."
- On disk: the project's light copy is in `%APPDATA%\pm-hub\projects\<owner>__<repo>` (Windows) or `~/Library/Application Support/pm-hub/projects/<owner>__<repo>` (macOS). `pm/hub-test/INDEX.md` lists every reference.
- With the GitHub CLI (optional): `gh api repos/ai-agent-hztl/ta-horizontal/commits/main --jq "[.files[].filename]"` lists only `pm/hub-test/...` files.

## 7. When something is missing

| What Claude says | What to do |
| --- | --- |
| "PM Hub needs Git on this computer…" | Install Git (step 1), fully quit and reopen Claude, try again. |
| A browser window opens asking to sign in to GitHub | That's Git Credential Manager: sign in with the GitHub account that can see the repo. The connector never asks for a token or password in the chat; never paste one there. |
| "None of the GitHub accounts signed in on this computer (…) can see owner/repo" | Ask the repo owner to add your account, or sign in with the right one: run `git credential-manager github login`, then connect again. To pick one of several accounts: "Connect … using the GitHub account htandel25". |
| "GitHub didn't accept the push…" | Your account can read but not write the repo: ask the owner for write access. |
| "Can't reach GitHub right now…" | Check the internet or VPN; your filed references are safe on this computer, push again later. |
| "Couldn't find "x.pdf" in Downloads, Desktop or Documents" | Save the attachment to Downloads, or give its full path. |
| "Someone changed … in a way that clashes with your change" | Ask Claude to push again keeping your version, or to show both versions and merge them. |
| Claude doesn't show the PM Hub tools | Desktop: Settings → Extensions → PM Hub is on, and start a new chat. Claude Code: `claude mcp list`. |

Check the sign-in from a terminal: `git credential-manager github list` lists the GitHub accounts signed in on this computer.

## 8. Use it with a different project

Nothing in the connector is tied to ta-horizontal. In a new chat:

> Connect https://github.com/acme/website

- Leave out "work inside pm/…" to file straight into `pm/` with `pm/INDEX.md`. Add "work inside pm/<folder>" to keep everything in a subfolder with its own index.
- Connecting another repo switches the project. Connect the first one again to switch back; its copy is reused, so this is quick.
- An empty repo works: the first push creates its `main` branch.
- The same light copies are shared with the PM Hub app and the PM Hub Claude Code plugin on this computer.

If you copied this folder into another project's repo, build it there (step 2) and install it the same way (step 3 or 4). Which project PM Hub files into is set only by the repo link you give in step 5.1, never by where this folder lives.

## Files in this folder

- `src/`: the server (`server.ts` tools, `filing.ts` filing and the `pm/` guard, `connect.ts`, `state.ts`).
- `src/core/`: the PM Hub app's git, GitHub sign-in, guard and index code, copied from `app/src` in pm-reference-hub (`npm run sync` there). Don't edit it here.
- `src/filingRules.ts`: the shared filing rules (generated from `shared/filing-rules.md` in pm-reference-hub).
- `manifest.json`: the `.mcpb` manifest. `scripts/build.mjs` builds and packs it.
- `scripts/desktop-config.mjs`: the manual desktop config. `scripts/call.mjs`: call one tool without Claude.
- `test/`: unit tests (guard, filing), tool tests against a local git repo, and the built bundle over stdio.
