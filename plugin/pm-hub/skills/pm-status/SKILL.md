---
name: pm-status
description: Show what has changed in the PM Hub project's pm/ folder and isn't on GitHub yet, in plain words. Use when the PM asks what's waiting, what changed, what hasn't been pushed or saved, or whether they're up to date.
allowed-tools: Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
# What's waiting to be pushed

Run this one Bash command:

```
sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" status
```

Then tell the PM, briefly and in plain words (no git jargon such as commit, rebase or origin): which files are new, changed, moved or deleted in pm/ and not on GitHub yet, whether GitHub has new changes they don't have, and anything the script flags. Show file names as links to the files. A `.md` file next to a file of the same name is that file's summary: that is how PM Hub files things, not a duplicate. If nothing is waiting, say they're up to date. If there are changes, end with: "Run `/pm-push` when you're ready to save them to GitHub."

If it says no project is connected, tell the PM to run `/pm-connect <GitHub link>` (a project opened with the PM Hub open command, or whose settings switch PM Hub on, is connected by itself). If it says this is a developer's full copy, pass that on as it is. Never run git yourself.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the same script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line.
