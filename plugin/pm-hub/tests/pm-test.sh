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
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "src/agenda.txt"); expect "copy outside pm/" "$out" "only files into the project's pm/ folder"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "pm/../agenda.txt"); expect "copy dot-dot" "$out" "only files into the project's pm/ folder"
out=$(CWD=$SITE pmsh copy "$WORK/Kickoff Agenda.txt" "pm/.git/x"); expect "copy into .git" "$out" ".git"
out=$(CWD=$SITE pmsh text "$WORK/Kickoff Agenda.txt"); expect "text of a text file" "$out" "agenda"

# ---------- bad input ----------
out=$(pmsh connect "not a link"); expect "bad link" "$out" "doesn't look like a GitHub repo link"
out=$(pmsh connect https://github.com/acme/missing); expect "missing repo" "$out" "couldn't find that repo"
out=$(PM_HUB_DATA_DIR="$WORK/none" pmsh status); expect "nothing connected" "$out" "/pm-connect"

echo "pm.sh tests: $pass passed, $failed failed"
[ "$failed" -eq 0 ]
