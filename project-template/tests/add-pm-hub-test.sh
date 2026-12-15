#!/bin/sh
# Tests for project-template/add-pm-hub.sh against a local bare repo standing in for GitHub.
# POSIX sh and git (plus jq, python or node for the merge). Usage: sh project-template/tests/add-pm-hub-test.sh

T=$(cd "$(dirname "$0")" && pwd)
ADD="$T/../add-pm-hub.sh"
TEMPLATE="$T/../.claude/settings.json"
WORK=$(mktemp -d 2>/dev/null || mktemp -d -t pmhub)
WORK=$(cd "$WORK" && pwd -P)
trap 'rm -rf "$WORK"' EXIT
export GIT_CONFIG_GLOBAL="$WORK/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.name "Test Dev"
git config --global user.email "dev@example.com"
git config --global init.defaultBranch main

pass=0; failed=0
ok() { pass=$((pass + 1)); }
bad() { failed=$((failed + 1)); printf 'FAIL: %s\n' "$*"; }
expect() { if printf '%s' "$2" | grep -q -- "$3"; then ok; else bad "$1: expected '$3' in:"; printf '%s\n' "$2" | sed 's/^/    /'; fi; }
json_has() { # file, text
  tr -d ' \n\r' < "$1" | grep -q -F -- "$2"
}

# A project whose settings already have other things in them.
git config --global url."file://$WORK/gh/".insteadOf "https://github.com/"
git config --global protocol.file.allow always
mkdir -p "$WORK/gh/acme"
git init -q "$WORK/seed" && (
  cd "$WORK/seed" && mkdir -p .claude src && printf 'code\n' > src/app.ts &&
  printf '{\n  "permissions": { "allow": ["Read"] },\n  "enabledPlugins": { "other@market": true }\n}\n' > .claude/settings.json &&
  git add -A && git commit -q -m seed && git clone -q --bare . "$WORK/gh/acme/site.git"
)
git clone -q https://github.com/acme/site "$WORK/dev"
(cd "$WORK/dev" && git checkout -q -b my-work && printf 'wip\n' > src/wip.ts)
MAIN_BEFORE=$(git --git-dir="$WORK/gh/acme/site.git" rev-parse main)

out=$(cd "$WORK/dev" && sh "$ADD" 2>&1)
expect "pushes a branch" "$out" "Created branch pm-hub-setup"
expect "prints the PR link" "$out" "compare/main...pm-hub-setup"
[ "$(git --git-dir="$WORK/gh/acme/site.git" rev-parse main)" = "$MAIN_BEFORE" ] && ok || bad "main must not change"
changed=$(git --git-dir="$WORK/gh/acme/site.git" diff --name-only main pm-hub-setup)
[ "$changed" = ".claude/settings.json" ] && ok || bad "only .claude/settings.json should change, got: $changed"
git --git-dir="$WORK/gh/acme/site.git" show pm-hub-setup:.claude/settings.json > "$WORK/merged.json"
json_has "$WORK/merged.json" '"pm-hub@pm-reference-hub":true' && ok || bad "plugin not enabled"
json_has "$WORK/merged.json" '"repo":"htandel25/pm-reference-hub"' && ok || bad "marketplace not added"
json_has "$WORK/merged.json" '"other@market":true' && ok || bad "existing plugin lost"
json_has "$WORK/merged.json" '"allow":["Read"]' && ok || bad "existing permissions lost"
[ "$(git -C "$WORK/dev" symbolic-ref --short HEAD)" = my-work ] && [ -f "$WORK/dev/src/wip.ts" ] && ok || bad "the dev's branch or working folder changed"
[ -z "$(git -C "$WORK/dev" diff --name-only)" ] && ok || bad "the dev's tracked files changed"

out=$(cd "$WORK/dev" && sh "$ADD" --branch main 2>&1); expect "never the default branch" "$out" "never pushes to the default branch"
out=$(cd "$WORK/dev" && sh "$ADD" --branch other --no-push 2>&1); expect "no push" "$out" "Not pushed"
git --git-dir="$WORK/gh/acme/site.git" rev-parse --verify --quiet refs/heads/other >/dev/null && bad "--no-push pushed" || ok

# A project with no settings file: the result is the template.
git init -q "$WORK/seed2" && (cd "$WORK/seed2" && printf 'x\n' > README.md && git add -A && git commit -q -m seed && git clone -q --bare . "$WORK/origin2.git")
git clone -q "$WORK/origin2.git" "$WORK/dev2"
out=$(cd "$WORK/dev2" && sh "$ADD" 2>&1); expect "new settings file" "$out" "Created branch pm-hub-setup"
git --git-dir="$WORK/origin2.git" show pm-hub-setup:.claude/settings.json | tr -d ' \n\r' > "$WORK/a"; tr -d ' \n\r' < "$TEMPLATE" > "$WORK/b"
cmp -s "$WORK/a" "$WORK/b" && ok || bad "a new settings file should match project-template/.claude/settings.json"

# Already switched on: nothing to do.
(cd "$WORK/seed2" && mkdir -p .claude && cp "$TEMPLATE" .claude/settings.json && git add -A && git commit -q -m on && git push -q "$WORK/origin2.git" main)
out=$(cd "$WORK/dev2" && sh "$ADD" --branch again 2>&1); expect "already on" "$out" "already switched on"

echo "add-pm-hub tests: $pass passed, $failed failed"
[ "$failed" -eq 0 ]
