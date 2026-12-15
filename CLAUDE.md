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

## Testing on a real repo

End-to-end tests go to ai-agent-hztl/ta-horizontal, only into `pm/hub-test/`, and the PM Hub settings file only on a test branch (never its main). Use `PMHUB_FOLDER` to keep a separate copy so the shared one in `%APPDATA%\pm-hub\projects` isn't switched to another branch, and pin `PMHUB_REF` and the open.ps1 URL to a commit SHA: raw.githubusercontent.com caches a branch for minutes.
