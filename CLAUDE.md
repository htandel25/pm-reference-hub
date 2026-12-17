# Notes for working on this repo

Decisions that aren't obvious from the code. Keep them unless the reason changes.

## PM Hub built into a project (project-template/, open.ps1, open.sh)

- A folder is a "PM Hub project" when its committed `.claude/settings.json` has `"pm-hub@pm-reference-hub": true`. pm.sh, guard.awk, the open scripts and `app/test/projectOpen.test.ts` all match that exact key; rename the marketplace or plugin and every one of them must change.
- pm.sh connects a PM Hub project by itself only when it is a **light copy** (sparse checkout). A developer's full clone is never connected by itself, and guard.awk doesn't remember a session as a PM Hub session when it runs pm.sh inside an unconnected PM Hub project (`devcopy`). Otherwise the `pm/`-only guard would lock developers out of their own code, because the settings file is committed for everyone.
- `devcopy` only reads `.claude/settings.json` in the git work tree's top folder, never the home folder: the user's own `~/.claude/settings.json` usually enables pm-hub too (the installers add it at user scope).
- pm.sh unsets `GIT_DIR` and friends at the top. Run through `git -c alias.pmhub=!sh pmhub` (Windows without Git Bash, and the open command), git exports the repo it was started from in `GIT_DIR`, which overrides `git -C`: pm.sh once changed this repo's own sparse-checkout that way. open.ps1 also `Set-Location $HOME` before running it.
- `branch_of` follows the checked-out branch's upstream when it has one (not `pm-hub/*` side branches), so a copy opened with `--branch` pushes to that branch, never to the default branch. The app (app/src/server/git.ts) still always uses the default branch.
- Light copies include `.claude/` (sparse cone `pm .claude`), because the project's settings must be in the folder for Claude Code to add the plugin. That also brings the project's own hooks and permissions to the PM; see project-template/README.md.
- Claude Code 2.1.347 added the plugin with no prompt after the folder-trust dialog. When the marketplace moved to a newer commit, the next session needed `/reload-plugins` before the commands appeared; the open scripts tell the PM so.
- The Claude desktop app has no documented way to open its Code tab on a folder from a command (deep links `claude-cli://open` open the terminal CLI), so the open command runs `claude` in the terminal and prints the folder for the desktop app.

## Team folders in the plugin (pm/ and presales/)

- The plugin files into two team folders: `pm/` (`/pm-file`) and `presales/` (`/presales-file`). The list is `TEAMS` in `scripts/pm.sh` and `inteam()` in `hooks/guard.awk`; keep them equal, or the guard blocks writes that the script would push (or the other way round). Adding a team: both lists, a skill, and tests in both test scripts.
- Both filing skills push straight away after filing (the owner's choice: non-technical users should only type the command). `/pm-push` stays for retries and clashes.
- A push stages and commits each team folder that has changes, in one commit (`--only` with only the folders that have staged changes: a pathspec that matches nothing makes `commit --only` fail).
- Light copies made before pre-sales existed have the cone `pm .claude`; `ensure_cone` adds the missing folders on reconnect and before every push.
- The app (app/) and the PM Hub connector (mcp/) still only know `pm/`.

## Project context in the plugin (every other role)

- `/ba-file`, `/strategy-file`, `/content-file`, `/devlead-file`, `/dev-file`, `/qa-file` and `/pc-ask`, `/pc-fsd`, `/pc-tracker`, `/pc-plan` are **generated** by `npm run plugin` in context-mcp/ (scripts/build-plugin.mjs) from src/folders.ts and src/prompts.ts, together with `plugin/pm-hub/scripts/pc.mjs` (src/cli.ts bundled). `context-mcp/test/plugin.test.ts` fails while they differ. Never edit them in plugin/.
- Claude never writes into `project-context/` itself: the guard doesn't allow it (it isn't in `inteam()`), and entries go through `pm.sh pc-add`, which runs pc.mjs, the connector's own role check and quality filter. That keeps the filter in code for the plugin too. pc.mjs needs Node.js (the installers add it); the pm/ and presales/ commands still don't.
- pc.mjs leaves out the document readers (mammoth, exceljs, mailparser, unpdf are external and only loaded for originals, which plugin entries never have), so it stays about 40 KB.
- `need_context_project`: inside a connected folder or a PM's light copy, the normal way (push straight away, like pm/). Inside any other GitHub clone it is a developer's copy (`DEV=1`): the entry is committed on the current branch with `--only project-context/` and nothing is pushed, so a developer's code and branch never go to the default branch. `current_project` sets `INSIDE` to tell a folder found by being inside it from the last-connected fallback (comparing path strings failed on Windows path forms).
- `PMHUB_CONTEXT_ROOT` moves the context folder; the end-to-end test on ta-horizontal uses `pm/hub-test/context`.

## PM Hub connector (mcp/)

- `mcp/` must stay self-contained (the owner copies it into other projects): it never imports `../app`. The app modules it uses are copied into `mcp/src/core/` by `npm run sync` (in mcp/), and the filing rules into `mcp/src/filingRules.ts` by `npm run rules` (in app/). `mcp/test/core-copy.test.ts` and `app/test/filingRules.test.ts` fail while the copies differ. Never edit `mcp/src/core/` by hand.
- Claude writes the summaries and passes them to `pm_file`; the server can't call a model, because PMs use only their own Claude subscription (no API key). The server does everything that must be exact: names, folders, never overwriting, INDEX.md, and the `pm/` guard.
- The connector clones like the app (`cloneRepo`, sparse cone `pm` only, default branch), not like pm.sh (`pm .claude`, upstream branch).
- `fileReference` resolves the project folder with realpath first: the guard returns resolved paths, so repo-relative paths were wrong when the folder was reached through a short name (Windows `RUNNER~1`) or a link (macOS `/var`).
- PMs install `pm-hub.mcpb`, which Claude for Windows and macOS runs with its own bundled Node.js; only Git is needed. On this machine the Microsoft Store Claude keeps its config in `%LOCALAPPDATA%\Claude-Data\claude_*\claude_desktop_config.json`, which `npm run desktop-config` looks for.

## Project Context connector (context-mcp/)

- Self-contained like `mcp/`: it never imports `../app` or `../mcp`. `npm run sync` (in context-mcp/) copies the app's git, guard, index and store modules and `mcp/src/filing.ts`, and `test/core-copy.test.ts` fails while they differ. Never edit the copies by hand.
- The copies have exactly one declared change, in `scripts/sync-from-app.mjs`: `PM_ROOT` in pmPaths.ts becomes `let` with `setPmRoot()` (plus the pull request body in git.ts naming it). ES module live bindings make the guard, the sparse clone and `pushToGitHub`'s staging follow the context root. `Connector.current()` and `connect()` call `setPmRoot`; anything new that touches the repo must go through them first. Sync throws if a patch stops matching, so a renamed constant can't silently leave the connector writing to `pm/`.
- Its data folder is `%APPDATA%\project-context`, not `pm-hub`: a PM Hub light copy has only `pm/` checked out. Reconnecting with another root runs `git sparse-checkout add`.
- `src/folders.ts` is the one table for folders, required sections and roles. The rules text Claude gets and the quality checks both read it; `test/quality.test.ts` checks they agree.
- The quality filter lives in the server so a chat can't talk past it. Secrets, worth keeping and completeness are never overridable; duplicates and replacing an entry need `go_ahead` (the person's words, recorded in the entry); related entries need `related_checked` or `supersedes`. Contradiction can't be judged in code, so the server forces Claude to read same-topic entries first.
- Roles are self-declared: a guardrail against misfiling, not access control. Real permissions are GitHub's (push access, branch protection, CODEOWNERS).
- Tool calls run one at a time (`Connector.serial`): `PM_ROOT` is one module-wide value, so a `pc_connect` for another project landing during a push would otherwise make it stage that project's root. A download still running after `pc_connect` returned finishes its setup inside the same queue, and a new copy gets its sparse folder set again (`set`, not `add`), because the clone may have read another root meanwhile.
- An original document is kept only if all of it can be checked for secrets: unreadable types (zip, pptx, old .doc/.xls, broken PDFs) are refused, and long text files are read in full (extraction stops at 60,000 characters). Pictures are kept unchecked. The go-ahead and INDEX line are scanned too.
- The quality checks run on bounded pieces (lines, 1,200-character windows) and entries are capped at 100,000 characters: the server has one thread, and a backtracking regex froze it for over a minute in review. `test/quality.test.ts` times hostile inputs.
- `pc_discard` never restores other files from git and never reads links out of the entry's text: it deletes the new entry and its original, and cuts out the exact "Replaced" note it added to an older entry (only in entries with uncommitted changes). Restoring from HEAD wiped other entries' notes and could be pointed at INDEX.md.

## Testing on a real repo

End-to-end tests go to ai-agent-hztl/ta-horizontal, only into `pm/hub-test/`, and the PM Hub settings file only on a test branch (never its main). Use `PMHUB_FOLDER` to keep a separate copy so the shared one in `%APPDATA%\pm-hub\projects` isn't switched to another branch, and pin `PMHUB_REF` and the open.ps1 URL to a commit SHA: raw.githubusercontent.com caches a branch for minutes.
