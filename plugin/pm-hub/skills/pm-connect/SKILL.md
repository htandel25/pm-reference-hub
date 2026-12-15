---
name: pm-connect
description: Connect PM Hub to a project's GitHub repo, so references can be filed into its pm/ folder. Downloads a light copy with only pm/ and .claude/ (the repo itself may be several GB), or reuses a copy already on this computer. Not needed in a project opened with the PM Hub open command. Use when the PM gives a GitHub repo link to work on, or asks to connect, set up or switch the PM Hub project.
argument-hint: <GitHub repo link> [--account <github login>] [--branch <branch>]
allowed-tools: Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
# Connect PM Hub to a project repo

The PM asked to connect: `$ARGUMENTS`

1. If no GitHub link was given, ask for it ("Which GitHub repo? Paste its link, like https://github.com/your-org/your-repo") and stop.
2. Run this one Bash command, with the link in quotes and a 10-minute timeout (the first GitHub sign-in waits for the PM to click Authorize in the browser). Add `--account <login>` only if the PM named a GitHub account, and `--branch <branch>` only if they named a branch to work on (PM Hub then pushes to that branch).

   ```
   sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" connect "<GitHub link>"
   ```

   On a slow connection a big repo can take longer than that. If the command moves to the background, tell the PM it's still downloading (and to click Authorize if a GitHub window opened), then wait for it to finish.

3. Tell the PM, in plain words and a few short lines: which repo is connected, the folder it's in, whether the repo is empty on GitHub, what's already in pm/, and which GitHub account is used. Don't paste the `PROJECT_DIR=` / `REPO=` lines; they're for you. If it failed, pass on the script's explanation and what to do next.
4. End with how to use it: "Drop files in, paste notes or a link and say *file this*. `/pm-status` shows what's waiting and `/pm-push` saves it to GitHub."

Rules: run only the plugin's script (`pm.sh`), never git or other shell commands yourself. Never ask for, type or show tokens or passwords: GitHub sign-in happens in the browser through Git Credential Manager.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the same script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line.
