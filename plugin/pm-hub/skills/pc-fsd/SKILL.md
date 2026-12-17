---
name: pc-fsd
description: Draft a functional spec for a feature or component from what the project context already holds. Reads the project's shared context.
argument-hint: "[the feature or component to specify]"
allowed-tools: Read Glob Grep Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
<!-- Written by context-mcp/scripts/build-plugin.mjs from context-mcp/src. Edit there and run `npm run plugin`. -->
# Draft a functional spec (FSD)

First run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`: it prints `CONTEXT_DIR`, the project context. If it says no project is connected, ask for the repo's GitHub link and run `/pm-connect`.

Draft a functional specification (FSD) for: $ARGUMENTS

1. Gather: Search CONTEXT_DIR (from `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`) with Grep and Glob for it in project/, decisions/, glossary/, components/, rules/, patterns/ and mistakes/, and Read what is relevant.
2. Draft in markdown: "# FSD: <name>", then ## Purpose, ## Users and scenarios, ## Functional requirements (numbered, each testable), ## Content and fields, ## Rules and constraints (cite rules/ and decisions/), ## Out of scope, ## Open questions, ## Sources (paths).
3. Use only facts from the context or from the person. Anything not known goes under Open questions, never invented.
4. Show the draft and ask for changes. Only when they approve, add it with the command for the person's role to project/ (title "FSD <name>"). Adding is done by the role's own command: /ba-file (Business analyst), /strategy-file (Strategy), /content-file (Content author), /devlead-file (Dev lead), /dev-file (Developer), /qa-file (QA).

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line. Adding an entry needs Bash (it reads the entry from a heredoc): if there is none, say that Git Bash is needed and stop.
