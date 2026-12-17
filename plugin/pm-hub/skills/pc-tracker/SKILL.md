---
name: pc-tracker
description: A short digest of what changed in the project context: new decisions, rules, mistakes, findings and open questions. Reads the project's shared context.
argument-hint: "[how many days back (default 7)]"
allowed-tools: Read Glob Grep Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
<!-- Written by context-mcp/scripts/build-plugin.mjs from context-mcp/src. Edit there and run `npm run plugin`. -->
# Project context digest

First run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`: it prints `CONTEXT_DIR`, the project context. If it says no project is connected, ask for the repo's GitHub link and run `/pm-connect`.

Write a digest of the project context for the last 7 days.

1. run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" pc-recent <days>` with that many days, then Read each new or changed entry.
2. Group under: Decisions, Rules and patterns, Mistakes and QA findings, Project updates, Open questions (collect every "## Open questions" item still open). One line each, with the path.
3. End with "Needs attention": entries replacing others, contradictions you noticed, findings with no fix yet.
Keep it to one screen. Don't add anything to the context unless the person asks.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line. Adding an entry needs Bash (it reads the entry from a heredoc): if there is none, say that Git Bash is needed and stop.
