---
name: pc-ask
description: Answer a question from the project context only, with sources. Reads the project's shared context.
argument-hint: "[what you want to know]"
allowed-tools: Read Glob Grep Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
<!-- Written by context-mcp/scripts/build-plugin.mjs from context-mcp/src. Edit there and run `npm run plugin`. -->
# Ask the project context

First run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`: it prints `CONTEXT_DIR`, the project context. If it says no project is connected, ask for the repo's GitHub link and run `/pm-connect`.

Answer this from the project context only: $ARGUMENTS

Search CONTEXT_DIR (from `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`) with Grep and Glob (try two or three wordings), then Read the entries that matter. Answer briefly in plain words, and list the paths you used. If entries disagree, say which is newer and whether one replaces the other. If the context doesn't cover it, say so plainly and suggest who could add it (which role and folder). Don't fill gaps from general knowledge.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line. Adding an entry needs Bash (it reads the entry from a heredoc): if there is none, say that Git Bash is needed and stop.
