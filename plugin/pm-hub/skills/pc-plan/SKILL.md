---
name: pc-plan
description: Plan a piece of work, respecting the decisions, rules, patterns and past mistakes already recorded. Reads the project's shared context.
argument-hint: "[the work to plan]"
allowed-tools: Read Glob Grep Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
<!-- Written by context-mcp/scripts/build-plugin.mjs from context-mcp/src. Edit there and run `npm run plugin`. -->
# Plan work from the project context

First run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`: it prints `CONTEXT_DIR`, the project context. If it says no project is connected, ask for the repo's GitHub link and run `/pm-connect`.

Plan this piece of work: $ARGUMENTS

1. Search CONTEXT_DIR (from `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`) with Grep and Glob in decisions/, rules/, patterns/, mistakes/, qa-findings/, components/ and how-to/ for anything that applies, and Read it.
2. Write the plan: ## Goal, ## Steps (each with who, by role), ## Must respect (each decision, rule or pattern with its path), ## Watch out for (past mistakes and QA findings, with paths), ## Open questions.
3. Don't invent dates or owners; ask. Show the plan; add it to the context only if the person asks and their role covers the folder (add it with the command for the person's role). Adding is done by the role's own command: /ba-file (Business analyst), /strategy-file (Strategy), /content-file (Content author), /devlead-file (Dev lead), /dev-file (Developer), /qa-file (QA).

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line. Adding an entry needs Bash (it reads the entry from a heredoc): if there is none, say that Git Bash is needed and stop.
