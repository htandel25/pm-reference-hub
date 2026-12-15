#!/bin/sh
# Switch PM Hub on for a project: adds the PM Hub plugin to the project's .claude/settings.json on a
# new branch and pushes that branch, ready for a pull request. For developers; run it once per project.
#
# From a clone of the project (macOS, Linux, or Git Bash on Windows):
#   curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/project-template/add-pm-hub.sh | sh
#   ... | sh -s -- --branch my-branch --no-push
#
# It never changes your working folder or your current branch: the commit is built straight from
# the default branch on GitHub (git plumbing), so even a multi-GB repo takes seconds. It never pushes
# to the default branch. An existing .claude/settings.json keeps everything else in it (merged with
# jq, python or node, whichever you have).

set -u
BRANCH=pm-hub-setup
PUSH=1
while [ $# -gt 0 ]; do
  case "$1" in
    --branch) BRANCH=${2:-}; shift 2 ;;
    --no-push) PUSH=; shift ;;
    *) echo "Usage: add-pm-hub.sh [--branch <name>] [--no-push]"; exit 2 ;;
  esac
done
# PMHUB_MARKET_REF pins the PM Hub version (a branch or tag of htandel25/pm-reference-hub); unset = main.
MARKET_REF=${PMHUB_MARKET_REF:-}
FILE=.claude/settings.json

fail() { printf 'add-pm-hub: %s\n' "$*" >&2; exit 1; }
git rev-parse --git-dir >/dev/null 2>&1 || fail "run this inside a clone of the project repo."
URL=$(git config --get remote.origin.url) || fail "this repo has no 'origin' remote."
case "$URL" in
  *github.com[:/]*) SLUG=$(printf '%s\n' "$URL" | sed -e 's#^git@github\.com:##' -e 's#^ssh://git@github\.com/##' -e 's#^https\{0,1\}://\([^@/]*@\)\{0,1\}github\.com/##' -e 's#\.git$##') ;;
  *) SLUG= ;;
esac

git fetch --quiet origin || fail "couldn't reach origin."
DEFAULT=$(git ls-remote --symref origin HEAD 2>/dev/null | sed -n 's#^ref: refs/heads/\(.*\)[[:space:]]HEAD$#\1#p')
[ -n "$DEFAULT" ] || DEFAULT=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')
[ -n "$DEFAULT" ] || fail "couldn't tell the default branch."
[ "$BRANCH" != "$DEFAULT" ] || fail "the branch must not be $DEFAULT: this script never pushes to the default branch."
git check-ref-format --branch "$BRANCH" >/dev/null 2>&1 || fail "$BRANCH isn't a valid branch name."
BASE=$(git rev-parse --verify --quiet "refs/remotes/origin/$DEFAULT^{commit}") || fail "origin/$DEFAULT not found."

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t pmhub)
trap 'rm -rf "$TMP"' EXIT
if git cat-file -e "$BASE:$FILE" 2>/dev/null; then git show "$BASE:$FILE" > "$TMP/old.json"; else printf '{}\n' > "$TMP/old.json"; fi

FLAT=$(tr -d ' \t\r\n' < "$TMP/old.json")
case "$FLAT" in
  *'"pm-hub@pm-reference-hub":true'*'"repo":"htandel25/pm-reference-hub"'* | *'"repo":"htandel25/pm-reference-hub"'*'"pm-hub@pm-reference-hub":true'*)
    [ -z "$MARKET_REF" ] && { echo "PM Hub is already switched on in $FILE on $DEFAULT. Nothing to do."; exit 0; } ;;
esac

if [ -n "$MARKET_REF" ]; then
  SOURCE='{"source": "github", "repo": "htandel25/pm-reference-hub", "ref": "'"$MARKET_REF"'"}'
else
  SOURCE='{"source": "github", "repo": "htandel25/pm-reference-hub"}'
fi
merged=
if command -v jq >/dev/null 2>&1; then
  jq --indent 2 --argjson src "$SOURCE" '.extraKnownMarketplaces = ((.extraKnownMarketplaces // {}) + {"pm-reference-hub": {"source": $src}}) | .enabledPlugins = ((.enabledPlugins // {}) + {"pm-hub@pm-reference-hub": true})' "$TMP/old.json" > "$TMP/new.json" && merged=1
fi
if [ -z "$merged" ]; then
  for py in python3 python; do
    command -v "$py" >/dev/null 2>&1 || continue
    "$py" -c '
import json, sys
s = json.load(open(sys.argv[1], encoding="utf-8"))
s.setdefault("extraKnownMarketplaces", {})["pm-reference-hub"] = {"source": json.loads(sys.argv[2])}
s.setdefault("enabledPlugins", {})["pm-hub@pm-reference-hub"] = True
open(sys.argv[3], "w", encoding="utf-8", newline="\n").write(json.dumps(s, indent=2, ensure_ascii=False) + "\n")
' "$TMP/old.json" "$SOURCE" "$TMP/new.json" && merged=1 && break
  done
fi
if [ -z "$merged" ] && command -v node >/dev/null 2>&1; then
  node -e '
const fs = require("fs"); const [, a, src, b] = process.argv;
const s = JSON.parse(fs.readFileSync(a, "utf8"));
(s.extraKnownMarketplaces ??= {})["pm-reference-hub"] = { source: JSON.parse(src) };
(s.enabledPlugins ??= {})["pm-hub@pm-reference-hub"] = true;
fs.writeFileSync(b, JSON.stringify(s, null, 2) + "\n");
' -- "$TMP/old.json" "$SOURCE" "$TMP/new.json" && merged=1
fi
[ -n "$merged" ] || fail "$FILE couldn't be merged (needs jq, python or node). Add the two keys from project-template/.claude/settings.json by hand."
if cmp -s "$TMP/old.json" "$TMP/new.json"; then echo "PM Hub is already switched on in $FILE on $DEFAULT. Nothing to do."; exit 0; fi

# Build the commit without touching the working folder: a private index, a tree, a commit.
BLOB=$(git hash-object -w "$TMP/new.json") || fail "git hash-object failed."
export GIT_INDEX_FILE="$TMP/index"
git read-tree "$BASE" || fail "git read-tree failed."
git update-index --add --cacheinfo "100644,$BLOB,$FILE" || fail "git update-index failed."
TREE=$(git write-tree) || fail "git write-tree failed."
unset GIT_INDEX_FILE
COMMIT=$(printf 'Switch PM Hub on for this project\n\nAdds the PM Hub plugin (htandel25/pm-reference-hub) to %s, so PMs who open\nthe project in Claude Code get /pm-status, filing and /pm-push without /pm-connect.\n' "$FILE" | git commit-tree "$TREE" -p "$BASE") || fail "git commit-tree failed."
git update-ref "refs/heads/$BRANCH" "$COMMIT" || fail "couldn't create the $BRANCH branch."
echo "Created branch $BRANCH (commit $(git rev-parse --short "$COMMIT")) from $DEFAULT, changing only $FILE."
[ -n "$PUSH" ] || { echo "Not pushed (--no-push). Push it with: git push -u origin $BRANCH"; exit 0; }
git push -u origin "refs/heads/$BRANCH:refs/heads/$BRANCH" || fail "push failed."
case "$SLUG" in ?*/?*) echo "Open the pull request: https://github.com/$SLUG/compare/$DEFAULT...$BRANCH?expand=1" ;; esac
