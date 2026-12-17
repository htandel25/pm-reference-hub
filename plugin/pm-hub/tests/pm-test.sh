#!/bin/sh
# End-to-end tests for the PM Hub plugin's pm.sh (connect, where, status, push) against local bare
# repos standing in for GitHub (git's url.insteadOf), so no network or sign-in is needed.
# POSIX sh and git only. Usage: sh plugin/pm-hub/tests/pm-test.sh

T=$(cd "$(dirname "$0")" && pwd)
PM="$(cd "$T/.." && pwd)/scripts/pm.sh"
WORK=$(mktemp -d 2>/dev/null || mktemp -d -t pmhub)
WORK=$(cd "$WORK" && pwd -P)
command -v cygpath >/dev/null 2>&1 && WORK=$(cygpath -m "$WORK")
trap 'rm -rf "$WORK"' EXIT

export PM_HUB_DATA_DIR="$WORK/data"
export GIT_CONFIG_GLOBAL="$WORK/gitconfig"
export GIT_CONFIG_NOSYSTEM=1
export PM_HUB_GCM=0
git config --global user.name "Test PM"
git config --global user.email "pm@example.com"
git config --global init.defaultBranch main
git config --global url."file://$WORK/github/".insteadOf "https://github.com/"
git config --global protocol.file.allow always

pass=0; failed=0
ok() { pass=$((pass + 1)); }
bad() { failed=$((failed + 1)); printf 'FAIL: %s\n' "$*"; }
expect() { # name, text, pattern
  if printf '%s' "$2" | grep -q -- "$3"; then ok; else bad "$1: expected '$3' in:"; printf '%s\n' "$2" | sed 's/^/    /'; fi
}
pmsh() { (cd "${CWD:-$WORK}" && sh "$PM" "$@" 2>&1); }

mkdir -p "$WORK/github/acme"

# ---------- an empty repo: connect, file, first push creates main ----------
git init -q --bare "$WORK/github/acme/empty.git"
out=$(pmsh connect https://github.com/acme/empty)
expect "connect empty" "$out" "Connected to acme/empty"
expect "connect empty says empty" "$out" "empty on GitHub"
EMPTY=$(printf '%s\n' "$out" | sed -n 's/^PROJECT_DIR=//p')
[ -d "$EMPTY/.git" ] && ok || bad "empty clone folder missing: $EMPTY"
mkdir -p "$EMPTY/pm/hub-test" && printf '# Note\n' > "$EMPTY/pm/hub-test/note.md"
printf 'x\n' > "$EMPTY/outside.txt"
out=$(pmsh status)
expect "status empty: new file" "$out" "new: *pm/hub-test/note.md"
expect "status empty: creates branch" "$out" "creates its main branch"
expect "status empty: outside change noted" "$out" "outside pm/"
out=$(pmsh push --message "Add a test note")
expect "first push" "$out" "Created the main branch"
files=$(git --git-dir="$WORK/github/acme/empty.git" ls-tree -r --name-only main)
[ "$files" = "pm/hub-test/note.md" ] && ok || bad "first push should contain only pm/hub-test/note.md, got: $files"
msg=$(git --git-dir="$WORK/github/acme/empty.git" log -1 --format=%B main)
expect "commit signature" "$msg" "added by Test PM via PM Hub"
out=$(pmsh status)
expect "status after push" "$out" "up to date"

# ---------- a repo with code: light copy, only pm/ is pushed, rebase on new GitHub changes ----------
git init -q "$WORK/seed" && (
  cd "$WORK/seed" && mkdir -p src pm/meetings && printf 'code\n' > src/app.ts && printf '# Readme\n' > README.md &&
  printf '# PM reference index\n\n| Date | Reference | Category | Added by | Summary |\n| --- | --- | --- | --- | --- |\n' > pm/INDEX.md &&
  printf 'line one\n' > pm/meetings/shared.md && git add -A && git commit -q -m seed &&
  git clone -q --bare . "$WORK/github/acme/site.git"
)
out=$(pmsh connect "git@github.com:acme/site.git")
expect "connect site" "$out" "Connected to acme/site"
expect "connect site branch" "$out" "Branch: main"
expect "connect site light" "$out" "Light copy"
SITE=$(printf '%s\n' "$out" | sed -n 's/^PROJECT_DIR=//p')
[ -f "$SITE/pm/INDEX.md" ] && [ -f "$SITE/README.md" ] && ok || bad "pm/ and top-level files should be checked out"
[ ! -e "$SITE/src" ] && ok || bad "src/ should not be checked out in a light copy"
out=$(CWD=$WORK pmsh where)
expect "where (last connected)" "$out" "REPO=acme/site"
expect "where added by" "$out" "ADDED_BY=Test PM"
out=$(pmsh connect https://github.com/acme/site)
expect "connect again reuses" "$out" "already on this computer"
CWD=$SITE/pm out=$(CWD=$SITE/pm pmsh where)
expect "where inside a project" "$out" "REPO=acme/site"
CWD=$EMPTY out=$(CWD=$EMPTY pmsh where)
expect "where picks the folder you're in" "$out" "REPO=acme/empty"

# Someone else pushes to pm/ meanwhile.
git clone -q "$WORK/github/acme/site.git" "$WORK/other" && (cd "$WORK/other" && printf 'theirs\n' > pm/meetings/theirs.md && git add -A && git commit -q -m theirs && git push -q origin main)
printf 'mine\n' > "$SITE/pm/meetings/mine.md"
printf 'changed\n' > "$SITE/README.md"
out=$(CWD=$SITE pmsh status)
expect "status site: new" "$out" "new: *pm/meetings/mine.md"
expect "status site: behind" "$out" "new change(s) on GitHub"
expect "status site: outside" "$out" "1 change(s) outside pm/"
out=$(CWD=$SITE pmsh push --message-stdin <<'MSG'
Add my meeting note

- pm/meetings/mine.md
MSG
)
expect "push site" "$out" "Pushed to GitHub (main)"
expect "push site commit link" "$out" "COMMIT=https://github.com/acme/site/commit/"
changed=$(git --git-dir="$WORK/github/acme/site.git" show --name-only --format= main)
[ "$changed" = "pm/meetings/mine.md" ] && ok || bad "push should only touch pm/meetings/mine.md, got: $changed"
[ "$(git --git-dir="$WORK/github/acme/site.git" show main:README.md)" = "# Readme" ] && ok || bad "README change outside pm/ was pushed"
git --git-dir="$WORK/github/acme/site.git" cat-file -e main:pm/meetings/theirs.md && ok || bad "their change was lost"
out=$(CWD=$SITE pmsh push)
expect "nothing to push" "$out" "Nothing to push"

# A clash on the same line: nothing is lost, --keep-mine resolves it.
(cd "$WORK/other" && git pull -q && printf 'their edit\n' > pm/meetings/shared.md && git commit -q -am theirs2 && git push -q origin main)
printf 'my edit\n' > "$SITE/pm/meetings/shared.md"
out=$(CWD=$SITE pmsh push --message "Edit shared note")
expect "clash explained" "$out" "clashes with your change"
[ ! -d "$SITE/.git/rebase-merge" ] && [ ! -d "$SITE/.git/rebase-apply" ] && ok || bad "rebase left in progress"
expect "clash keeps my file" "$(cat "$SITE/pm/meetings/shared.md")" "my edit"
out=$(CWD=$SITE pmsh push --keep-mine)
expect "keep mine pushes" "$out" "Pushed to GitHub"
expect "keep mine result" "$(git --git-dir="$WORK/github/acme/site.git" show main:pm/meetings/shared.md)" "my edit"

# ---------- filing an original: pm.sh copy ----------
printf 'agenda\n' > "$WORK/Kickoff Agenda.txt"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "pm/hub-test/meetings/2026-12-11-kickoff-agenda.txt")
expect "copy into pm/" "$out" "Saved pm/hub-test/meetings/2026-12-11-kickoff-agenda.txt"
[ -f "$WORK/Kickoff Agenda.txt" ] && ok || bad "copy must keep the original"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "$SITE/pm/hub-test/meetings/2026-12-11-kickoff-agenda.txt")
expect "copy never overwrites" "$out" "2026-12-11-kickoff-agenda-2.txt"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "src/agenda.txt"); expect "copy outside pm/" "$out" "only files into the project's pm/ and presales/ folders"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "pm/../agenda.txt"); expect "copy dot-dot" "$out" "only files into the project's pm/ and presales/ folders"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "pm/.git/x"); expect "copy into .git" "$out" ".git"
out=$(CWD=$SITE pmsh text "$WORK/Kickoff Agenda.txt"); expect "text of a text file" "$out" "agenda"

# ---------- pre-sales: presales/ is filed and pushed the same way, nothing else ----------
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "presales/rfps/2026-12-11-rfp.txt")
expect "copy into presales/" "$out" "Saved presales/rfps/2026-12-11-rfp.txt"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "presales/../src/x.txt"); expect "copy out of presales/" "$out" "only files into the project's pm/ and presales/ folders"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "presales"); expect "presales/ itself is not a file" "$out" "only files into"
printf '# RFP summary\n' > "$SITE/presales/rfps/2026-12-11-rfp.md"
printf 'code change\n' > "$SITE/README.md"
out=$(CWD=$SITE pmsh status)
expect "status lists presales" "$out" "new: *presales/rfps/2026-12-11-rfp.md"
expect "status lists pm too" "$out" "new: *pm/hub-test/meetings/2026-12-11-kickoff-agenda.txt"
out=$(CWD=$SITE pmsh where)
expect "where gives the presales folder" "$out" "PRESALES_DIR="
out=$(CWD=$SITE pmsh push --message "File the RFP and the agenda")
expect "push presales and pm" "$out" "Pushed to GitHub (main)"
changed=$(git --git-dir="$WORK/github/acme/site.git" show --name-only --format= main | sort | tr '\n' ' ')
expect "presales pushed" "$changed" "presales/rfps/2026-12-11-rfp.txt"
expect "pm pushed in the same commit" "$changed" "pm/hub-test/meetings/2026-12-11-kickoff-agenda.txt"
case "$changed" in *README*) bad "README outside the team folders was pushed" ;; *) ok ;; esac
grep -q -x -F "presales/INDEX.md merge=union" "$SITE/.git/info/attributes" && ok || bad "presales INDEX.md should merge line by line"
out=$(CWD=$SITE pmsh push --message "Only presales")
expect "nothing more to push" "$out" "Nothing to push"
git -C "$SITE" checkout -q -- README.md

# ---------- the project context: every role adds through pc-add (the quality filter), pushed with the rest ----------
if command -v node >/dev/null 2>&1; then
  DECISION='# Footer layout

## Decision
The footer uses three columns on desktop and one column on mobile, with the newsletter form last.

## Why
The client wants the newsletter less prominent, and this matches the approved design from the review.'
  out=$(cd "$SITE" && printf '%s\n' "$DECISION" | sh "$PM" pc-add --role qa --folder decisions --title "Footer layout" 2>&1)
  expect "pc-add: role refused" "$out" "you can add to qa-findings"
  out=$(cd "$SITE" && printf '# Footer\n\n## Decision\nThree columns.\n' | sh "$PM" pc-add --role ba --folder decisions --title "Footer" 2>&1)
  expect "pc-add: thin entry refused" "$out" "REFUSED"
  out=$(cd "$SITE" && printf '%s\n\nStaging password: Hunter2Hunter2\n' "$DECISION" | sh "$PM" pc-add --role ba --folder decisions --title "Footer layout" 2>&1)
  expect "pc-add: secret refused" "$out" "Not safe"
  [ ! -e "$SITE/project-context" ] && ok || bad "a refused entry must write nothing"
  out=$(cd "$SITE" && printf '%s\n' "$DECISION" | sh "$PM" pc-add --role ba --folder decisions --title "Footer layout" --date 2026-12-15 2>&1)
  expect "pc-add: added" "$out" "FILE=project-context/decisions/2026-12-15-footer-layout.md"
  expect "pc-add: index" "$out" "INDEX=project-context/INDEX.md"
  out=$(cd "$SITE" && printf '%s\n' "$DECISION" | sh "$PM" pc-add --role ba --folder decisions --title "Footer layout" 2>&1)
  expect "pc-add: duplicate refused" "$out" "Duplicate"
  out=$(CWD=$SITE pmsh where --context)
  expect "where gives the context folder" "$out" "CONTEXT_DIR="
  out=$(CWD=$SITE pmsh push --context --message "Add footer decision")
  expect "push the context" "$out" "Pushed to GitHub (main)"
  changed=$(git --git-dir="$WORK/github/acme/site.git" show --name-only --format= main | sort | tr '\n' ' ')
  expect "context pushed" "$changed" "project-context/decisions/2026-12-15-footer-layout.md"
  out=$(CWD=$SITE pmsh pc-recent 3650)
  expect "pc-recent lists the entry" "$out" "added project-context/decisions/2026-12-15-footer-layout.md"
  case "$out" in *INDEX.md*) bad "pc-recent should leave out INDEX.md" ;; *) ok ;; esac
  git -C "$SITE" sparse-checkout list | grep -q -x project-context && ok || bad "the light copy should have project-context/ checked out"

  # A developer's full copy: the entry is committed on their branch, never pushed.
  git clone -q "$WORK/github/acme/site.git" "$WORK/devcopy" && git -C "$WORK/devcopy" remote set-url origin https://github.com/acme/site
  git -C "$WORK/devcopy" checkout -q -b feature/search && printf 'code\n' > "$WORK/devcopy/src/search.ts"
  before=$(git --git-dir="$WORK/github/acme/site.git" rev-parse main)
  MISTAKE='# Stale cache after publish

## What happened
Pages showed old content for an hour after publishing because the CDN cache was not cleared.

## Fix
Purge the CDN cache for the published paths as part of the publish step.

## How to avoid it
Always run the purge job after publishing and check one page in a private window.'
  out=$(cd "$WORK/devcopy/src" && printf '%s\n' "$MISTAKE" | sh "$PM" pc-add --role dev --folder mistakes --title "Stale cache after publish" 2>&1)
  expect "dev copy: pc-add" "$out" "FILE=project-context/mistakes/"
  out=$(CWD="$WORK/devcopy" pmsh push --context --message "Add stale cache mistake")
  expect "dev copy: committed on the branch" "$out" "commit on your branch feature/search"
  [ "$(git --git-dir="$WORK/github/acme/site.git" rev-parse main)" = "$before" ] && ok || bad "a developer's copy must not push"
  [ "$(git -C "$WORK/devcopy" log -1 --name-only --format= | grep -c .)" = 2 ] && ok || bad "the commit should hold only the entry and INDEX.md"
  git -C "$WORK/devcopy" status --porcelain | grep -q "src/search.ts" && ok || bad "the developer's own change must stay uncommitted"
else
  echo "(no Node.js: project-context tests skipped)"
fi

# ---------- a PM Hub project (its .claude/settings.json turns the plugin on): no /pm-connect needed ----------
git init -q "$WORK/seed2" && (
  cd "$WORK/seed2" && mkdir -p src pm .claude && printf 'code\n' > src/app.ts && printf '# PM\n' > pm/README.md &&
  printf '{ "theme": "dark" }\n' > .claude/settings.json && git add -A && git commit -q -m seed &&
  git checkout -q -b pm-hub-test && cp "$T/../../../project-template/.claude/settings.json" .claude/settings.json &&
  git add -A && git commit -q -m "turn on PM Hub" && git checkout -q main &&
  git clone -q --bare . "$WORK/github/acme/proj.git"
)
out=$(pmsh connect https://github.com/acme/proj --branch pm-hub-test --folder "$WORK/proj-light")
expect "connect a branch" "$out" "Branch: pm-hub-test"
expect "connect says switched on" "$out" "switched on in its settings"
[ -f "$WORK/proj-light/.claude/settings.json" ] && [ ! -e "$WORK/proj-light/src" ] && ok || bad "light copy should have .claude/ and no src/"
# Forget the connection: opening Claude Code in the folder must connect it by itself.
rm -rf "$PM_HUB_DATA_DIR/claude-plugin"
out=$(CWD="$WORK/proj-light" pmsh where)
expect "auto-connect in a PM Hub project" "$out" "REPO=acme/proj"
expect "auto-connect pushes to the opened branch" "$out" "BRANCH=pm-hub-test"
grep -q "proj-light" "$PM_HUB_DATA_DIR/claude-plugin/projects" && ok || bad "auto-connect should remember the folder (that's what switches the guard on)"
mkdir -p "$WORK/proj-light/pm/hub-test" && printf '# n\n' > "$WORK/proj-light/pm/hub-test/n.md"
out=$(CWD="$WORK/proj-light/pm" pmsh push --message "Add n")
expect "push to the opened branch" "$out" "Pushed to GitHub (pm-hub-test)"
git --git-dir="$WORK/github/acme/proj.git" cat-file -e pm-hub-test:pm/hub-test/n.md && ok || bad "note should be on the pm-hub-test branch"
git --git-dir="$WORK/github/acme/proj.git" cat-file -e main:pm/hub-test/n.md 2>/dev/null && bad "main must not get the note" || ok
# The same project without the settings (its main branch): not a PM Hub project, so not connected by itself.
rm -rf "$PM_HUB_DATA_DIR/claude-plugin"
git clone -q --filter=blob:none --sparse "$WORK/github/acme/proj.git" "$WORK/proj-main" 2>/dev/null
git -C "$WORK/proj-main" remote set-url origin https://github.com/acme/proj
out=$(CWD="$WORK/proj-main" pmsh where); expect "no settings: not connected" "$out" "No PM Hub project is connected"
# A developer's full copy with the settings: never switched on by itself.
git clone -q -b pm-hub-test "$WORK/github/acme/proj.git" "$WORK/proj-full"
git -C "$WORK/proj-full" remote set-url origin https://github.com/acme/proj
out=$(CWD="$WORK/proj-full/src" pmsh where); expect "full copy is not auto-connected" "$out" "full copy of acme/proj"
[ ! -s "$PM_HUB_DATA_DIR/claude-plugin/projects" ] && ok || bad "a full copy must not be remembered"
# Run through git's alias from inside another repo (how PowerShell and the open command run it): git
# then exports GIT_DIR, which must not send pm.sh's git commands to that other repo.
rm -rf "$WORK/proj-alias"
out=$(cd "$WORK/seed" && git -c 'alias.pmhub=!sh' pmhub "$PM" connect https://github.com/acme/proj --branch pm-hub-test --folder "$WORK/proj-alias" 2>&1)
expect "connect through git alias" "$out" "Branch: pm-hub-test"
[ "$(git -C "$WORK/seed" config --get core.sparseCheckout)" != true ] && [ "$(git -C "$WORK/seed" symbolic-ref --short HEAD)" = main ] && ok || bad "the repo it was started from was changed"
# Reusing a copy and switching it to another branch.
out=$(pmsh connect https://github.com/acme/proj --folder "$WORK/proj-main" --branch pm-hub-test)
expect "reuse + switch branch" "$out" "Branch: pm-hub-test"
[ -f "$WORK/proj-main/.claude/settings.json" ] && ok || bad "reused light copy should get .claude/"
git -C "$WORK/proj-main" sparse-checkout list | grep -q -x presales && ok || bad "a light copy made before pre-sales should get presales/ when reused"
out=$(pmsh connect https://github.com/acme/proj --folder "$WORK/proj-main" --branch nope); expect "missing branch" "$out" "no branch called nope"

# ---------- bad input ----------
out=$(pmsh connect "not a link"); expect "bad link" "$out" "doesn't look like a GitHub repo link"
out=$(pmsh connect https://github.com/acme/missing); expect "missing repo" "$out" "couldn't find that repo"
out=$(PM_HUB_DATA_DIR="$WORK/none" pmsh status); expect "nothing connected" "$out" "/pm-connect"

echo "pm.sh tests: $pass passed, $failed failed"
[ "$failed" -eq 0 ]
