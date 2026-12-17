---
name: devlead-file
description: Dev lead: add to the project's shared context (decisions/, rules/, patterns/, components/, mistakes/, how-to/, glossary/) and push it to GitHub straight away. Use when a dev lead says "add this", "record this decision", "note this mistake", pastes notes, or asks to save something for the team.
argument-hint: "[what to add]"
allowed-tools: Read Glob Grep Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
<!-- Written by context-mcp/scripts/build-plugin.mjs from context-mcp/src. Edit there and run `npm run plugin`. -->
# Dev lead: add to the project context

You add one entry at a time to the project's shared context, the folder every role reads: decisions/, rules/, patterns/, components/, mistakes/, how-to/, glossary/. The person is not technical: no git words, and don't ask what you can work out. What they gave you: `$ARGUMENTS`

## 1. Find the project

Run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where --context`. It prints `PROJECT_DIR`, `CONTEXT_DIR` (the project context), `ADDED_BY` and `TODAY`. If it says no project is connected, ask for the repo's GitHub link and run `/pm-connect` with it.

## 2. Write the entry

- Pick the folder: one of decisions/, rules/, patterns/, components/, mistakes/, how-to/, glossary/. If it fits none of them, say which role adds that kind of thing and stop.
- Look first: search CONTEXT_DIR with Grep and Glob for entries on the same topic, and Read them. If one already covers it, tell the person and ask whether to add to it (replace it) or leave it.
- Write the entry in markdown: "# Title", then the sections the folder needs, each with real text. One topic. Plain words, and where each fact came from (meeting, ticket, document).
- Write only what the person gave you and what the context already says. Add nothing of your own, not even small guesses such as where something is kept or why it happened. Never invent owners, dates, decisions or numbers. Facts that are missing go under "## Open questions", or ask the person for them.
- Never put passwords, keys, tokens or connection strings in it; say where they are kept instead.

- **decisions/**: Decisions that were made: what was decided, why, who agreed, when.

  ```markdown
  # <Decision in a few words>
  
  ## Decision
  <What was decided.>
  
  ## Why
  <The reason, and what else was considered.>
  
  ## Agreed by
  <Who, and when.>
  ```
- **rules/**: Rules everyone on the project follows, with the reason.

  ```markdown
  # <Rule in a few words>
  
  ## Rule
  <...>
  
  ## Why
  <...>
  ```
- **patterns/**: Approaches that work well here and should be reused.

  ```markdown
  # <Pattern>
  
  ## When to use
  <...>
  
  ## How
  <Steps or an example.>
  ```
- **components/**: One component or module per entry: what it is for and how to use it.

  ```markdown
  # <Component>
  
  ## Purpose
  <What it is for.>
  
  ## Usage
  <Fields, options, variants, and how to use them.>
  ```
- **mistakes/**: Mistakes made on this project so they are not made again: what happened, the fix, how to avoid it.

  ```markdown
  # <Mistake in a few words>
  
  ## What happened
  <...>
  
  ## Fix
  <...>
  
  ## How to avoid it
  <...>
  ```
- **how-to/**: How to do a recurring task on this project, step by step.

  ```markdown
  # How to <task>
  
  ## Steps
  1. <step>
  2. <step>
  ```
- **glossary/**: One term per entry: what a word, acronym or name means on this project.

  ```markdown
  # <Term>
  
  ## Meaning
  <What it means here, and what it is not.>
  ```

## 3. Add it (the server checks it)

You never write into the project context yourself. Add the entry with one Bash command; the title in plain words, without quotes or `$`:

```
sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" pc-add --role dev-lead --folder <folder> --title "<title>" <<'MD'
<the entry>
MD
```

- `ADDED` with `FILE=` lines: go to step 4.
- `REFUSED` with reasons: nothing was written. Fix it and add again:
  - *Not safe*: take the secret out. Never overridable.
  - *Not worth keeping yet* or *Incomplete*: fill in what's missing from what the person gave you, or ask them. Don't pad it with general knowledge.
  - *Duplicate*: tell the person which entry already covers it. Only if they say to keep both, add again with `--go-ahead "<their words>"`.
  - *Check related entries*: Read each entry listed. If none contradicts the new one, add again with `--related-checked <path>` once per path. If one contradicts it, tell the person and ask which is right; if the new one is, add again with `--supersedes <old path> --go-ahead "<their words>"` (the old entry is marked as replaced).
  - Anything else (wrong folder for the role, no Node.js): pass it on in plain words.

## 4. Push it straight away

Without asking, run:

```
sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" push --context --message-stdin <<'MSG'
<subject under 70 characters, e.g. Add decision on footer layout>

- <the file added>
MSG
```

Then tell the person what was added (as a link) and give the commit link (`COMMIT=`). In a developer's full copy the script saves it on your current branch instead and says so: pass that on. If the push fails, say what the script said; the entry is safe on this computer and `/pm-push` tries again.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line. Adding an entry needs Bash (it reads the entry from a heredoc): if there is none, say that Git Bash is needed and stop.
