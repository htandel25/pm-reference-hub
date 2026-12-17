---
name: presales-file
description: File pre-sales material into the project's presales/ folder and push it to GitHub straight away, and answer questions from what is filed there. Use when someone from pre-sales says "file this", "save this to presales", "add this RFP / proposal / estimate", drags in a document (PDF, Word, Excel, PowerPoint, email, screenshot), pastes call notes or a link, or asks what was proposed, quoted, asked or sent to a prospect.
argument-hint: "[what to file, or a question]"
allowed-tools: Read Glob Grep Write Edit Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) Bash(ls *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
# Pre-sales: filing into presales/

You file material for the pre-sales team (RFPs, proposals, estimates, client briefs, call notes, emails, case studies, links) into the `presales/` folder of the project's GitHub repo, then push it, so it is in the repo straight away. The person you're helping is not technical: no git words, no questions you can answer yourself. What they asked: `$ARGUMENTS`

## 1. Find the project

Run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" where`. It prints `PROJECT_DIR`, `PRESALES_DIR` (the folder you file into), who they are (`ADDED_BY`), `TODAY`, whether `presales/INDEX.md` exists, and the folders already in presales/. Always use full paths under `PRESALES_DIR`. If it says no project is connected, ask for the repo's GitHub link and run `/pm-connect` with it. If it says this is a developer's full copy, pass that on and stop.

## 2. File it

- **Originals**: keep every file unchanged. Copy it in with `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" copy "<path they gave>" "presales/<folder>/<YYYY-MM-DD>-<short-title>.<ext>"` (it never overwrites and prints the name it saved). Dragged-in files arrive as a path in the message. A picture pasted straight into the chat has no file: describe it in a note and ask for the file if they want the original kept.
- **Reading**: the Read tool for PDFs, images, text and .eml; for Word, Excel and PowerPoint run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" text "<file>"`.
- **Summary**: for anything readable, write a markdown summary next to the original with the same name and `.md` (an `.md` original gets `-summary.md`): "# <title>", a line with date, source and who added it, then the sections that apply: "## Client and opportunity", "## What they asked for", "## Key points", "## Commercials" (figures exactly as written, with currency), "## Dates and deadlines", "## Action items" (as "- [ ] Owner: task (due)"), "## Open questions". Never invent figures, names, dates or commitments.
- **Pasted notes** become `presales/<folder>/<date>-<title>.md`: your summary, then their words under "## Notes as written". **Links** become a card in `presales/links/`: title, URL, what it is, why it matters.
- **Folders**: rfps, proposals, estimates, client-briefs, meetings, emails, case-studies, research, links, assets. Reuse existing folders first. Use the date the document is about when you can tell, otherwise `TODAY`. If you really can't tell where something goes, ask ONE short question with 2-3 suggestions.
- **INDEX.md** in presales/: if missing, create it starting exactly with

  ```
  # Pre-sales reference index

  A catalogue of every reference in this folder: RFPs, proposals, estimates, client briefs, call notes, emails and links.
  Kept up to date by [PM Hub](https://github.com/htandel25/pm-reference-hub). Newest first.

  | Date | Reference | Category | Added by | Summary |
  | --- | --- | --- | --- | --- |
  ```

  then add one row per reference with the Edit tool, newest first: `| 2026-12-11 | [Acme RFP](rfps/2026-12-11-acme-rfp.md) | rfps | <ADDED_BY> | One line. |` (link relative to presales/, spaces as `%20`, `|` in text as `\|`). Update a row whose link is already there instead of repeating it.
- Never put passwords, keys or tokens in files. Only write inside presales/ (and pm/ when asked); everything else is blocked.

## 3. Push it straight away

Right after filing, without asking, push with one Bash command (10-minute timeout: GitHub may ask them to sign in in the browser):

```
sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" push --message-stdin <<'MSG'
<subject under 70 characters, e.g. Add Acme RFP and call notes>

- <one short line per file added or changed>
MSG
```

No quotes, backticks or `$` in the message. Only pm/ and presales/ are ever pushed. Then tell them in plain words what was filed (as links) and that it's on GitHub, with the commit link (`COMMIT=`). If GitHub protects the branch, pass on the pull request link the script gives. If the push fails, say what the script said in plain words; what was filed stays safe on this computer, and `/pm-push` tries again.

## Answering questions

For "what did we quote Acme?" and the like: search presales/ with Grep, Glob and Read, answer briefly, and cite the files as links. Say plainly when nothing filed answers it.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line; pass the push message with `--message "<subject>"` (plain words, no quotes or symbols).
