# Switch PM Hub on for a project (for developers)

Commit one small file to the project repo, once. After that, a PM opens the project in Claude Code with one line, and PM Hub (filing into `pm/` and `presales/`, `/pm-file`, `/presales-file`, `/pm-status`, `/pm-push`) is ready without `/plugin` or `/pm-connect`.

## The file

`.claude/settings.json` in the project repo, with these two keys ([`project-template/.claude/settings.json`](.claude/settings.json)):

```json
{
  "extraKnownMarketplaces": {
    "pm-reference-hub": {
      "source": { "source": "github", "repo": "htandel25/pm-reference-hub" }
    }
  },
  "enabledPlugins": {
    "pm-hub@pm-reference-hub": true
  }
}
```

If the project already has a `.claude/settings.json`, add the two keys to it and keep everything else.

## Add it (dev steps)

From a clone of the project (macOS, Linux, or Git Bash on Windows):

```sh
curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/project-template/add-pm-hub.sh | sh
```

It makes a branch `pm-hub-setup` from the default branch on GitHub, adds the two keys to `.claude/settings.json` (merging with what's there, using jq, python or node), pushes that branch and prints the pull request link. It never pushes to the default branch and doesn't touch your working folder or current branch. Options: `| sh -s -- --branch <name>` for another branch name, `--no-push` to only create the branch. Then open the pull request, review the one-file change and merge it.

Or by hand: add the two keys, commit on a branch, open a pull request.

## What it does

- When someone trusts the project folder in Claude Code, Claude Code registers the PM Hub marketplace (this GitHub repo, which is public) and adds the PM Hub plugin by itself. In our test with Claude Code 2.1.347 there was no separate install prompt: the plugin was there after the trust dialog.
- **Commands:** `/pm-file` (PMs, into `pm/`), `/presales-file` (pre-sales, into `presales/`), and for every other role `/ba-file`, `/strategy-file`, `/content-file`, `/devlead-file`, `/dev-file`, `/qa-file` (into the shared `project-context/`, checked by the quality filter; needs Node.js, which the PM Hub installers add). `/pc-ask`, `/pc-fsd`, `/pc-tracker` and `/pc-plan` read the context. Type the command with what to file, or drag in a document, and it is filed and pushed to GitHub straight away. Talking normally ("file this RFP") works too. `/pm-status` shows anything still waiting, `/pm-push` retries a push that failed.
- **For PMs:** their copy (made by the PM Hub open command) has only `pm/`, `.claude/` and the top-level files. PM Hub treats that folder as connected: no `/pm-connect`. In it, Claude may only write inside `pm/`.
- **For developers:** your full clone is never connected by itself, so the `pm/`-only guard stays off and nothing changes for your work. The plugin's commands are there but idle unless you run them. If you don't want them, turn the plugin off for yourself with `/plugin` (or `"enabledPlugins": { "pm-hub@pm-reference-hub": false }` in `.claude/settings.local.json`).
- Claude Code ignores these keys until the folder is trusted.

## Tell the PM

Send them the one line for their computer, with your repo in it. It downloads a light copy (only `pm/` and `.claude/`; a multi-GB repo takes seconds to minutes) or reuses the one they have, then opens Claude Code in it:

- Windows (PowerShell): `$env:PMHUB_REPO='your-org/your-repo'; irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.ps1 | iex`
- macOS (Terminal): `curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.sh | bash -s your-org/your-repo`

The PM site has the same line with a box to type the repo: https://htandel25.github.io/pm-reference-hub/

## Things to know

- The project's own `.claude/` comes with the PM's copy: its hooks, permissions and skills apply to the PM too. Hooks that need Node.js or folders outside `pm/` and `.claude/` print errors in a PM's session (PMs have no Node.js and only a light copy). If your project has such hooks, make them skip quietly when their files or `node` are missing.
- A project's `.mcp.json` servers are offered to the PM the first time too; they can say no.

## Optional: a note for the project's CLAUDE.md

```markdown
## PM references (pm/)

Project managers file briefs, SOWs, meeting notes, decisions and links into `pm/` with PM Hub.
`pm/INDEX.md` lists everything with a one-line summary; each original has a `.md` summary next to it.
Read `pm/` for client decisions and context. Don't edit files under `pm/` unless asked: PMs own them.
```
