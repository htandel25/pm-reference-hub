---
name: pm-push
description: Save the PM Hub project's pm/ changes to GitHub (stage pm/ only, commit, pull, push).
argument-hint: "[--keep-mine]"
disable-model-invocation: true
allowed-tools: Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *) PowerShell(git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" *)
---
# Push pm/ to GitHub

The PM asked to push. Arguments: `$ARGUMENTS`

1. See what will go: run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" status`. If nothing is waiting, say so and stop.
2. Write a commit message for a project manager's reference files: a subject line under 70 characters in the imperative ("Add kickoff meeting notes and SOW"), a blank line, then 1-4 short bullet lines naming what was added or changed. No quotes, no backticks, no `$`, no sign-off (the script adds "added by <name> via PM Hub").
3. Push with this one Bash command (10-minute timeout: GitHub may ask the PM to sign in in the browser). Add `--keep-mine` after `push` only if the PM passed it.

   ```
   sh "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" push --message-stdin <<'MSG'
   <the commit message>
   MSG
   ```

4. Tell the PM the result in one or two plain sentences, with the commit link (`COMMIT=` line) as a link. The script only ever stages pm/; nothing outside it is pushed. If GitHub protects the branch, the script pushes to a branch of its own and gives a pull request link: pass it on. If it reports a clash with someone else's change, explain it and offer `/pm-push --keep-mine`.

Never run git yourself (other than the script, as below) and never force-push.

If you have no Bash tool (Windows without Git Bash, where Claude Code uses PowerShell), run the same script through git instead: `git -c 'alias.pmhub=!sh' pmhub "${CLAUDE_PLUGIN_ROOT}/scripts/pm.sh" <command>`, with nothing else on the line.
In PowerShell pass the message with `--message "<subject>"` instead of `--message-stdin`: one line of plain words, without quotes, brackets or other symbols.
