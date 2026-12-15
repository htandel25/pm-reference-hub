#!/bin/bash
# PM Hub: open a project in Claude Code, on macOS (Linux works too).
#
# Paste this into Terminal, with your project's GitHub repo (no admin needed):
#   curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.sh | bash -s your-org/your-repo
#
# It downloads a light copy of the repo with only its pm/ and .claude/ folders (plus the top-level
# files), so even a repo of several GB takes seconds to minutes, or reuses the copy already on this
# computer (the PM Hub app's copies in ~/Library/Application Support/pm-hub/projects included). Then
# it starts Claude Code in that folder. When the project has PM Hub switched on (its
# .claude/settings.json, see project-template/ in this repo), Claude Code adds the PM Hub plugin by
# itself once you trust the folder, and /pm-status, filing and /pm-push work straight away, without
# /pm-connect. For a project without that file, it adds the plugin to Claude Code for you.
#
# GitHub sign-in goes through Git Credential Manager: the first time, GitHub opens in your browser.
# It installs Claude Code for your user if it's missing. No Node.js. Run the same line again any
# time: it reuses the copy and brings in what's new.
#
#   bash -s <your-org/your-repo or GitHub link> [--branch <branch>] [--folder <path>]
# Options (environment): PMHUB_REF (version of PM Hub's scripts, default main),
# PMHUB_NO_CLAUDE=1 (only get the copy ready; don't start Claude Code).

set -u
HUB=htandel25/pm-reference-hub
REF=${PMHUB_REF:-main}

say() { printf '  %s\n' "$*"; }
step() { printf '\n\033[36m==> %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK  %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mPM Hub couldn'"'"'t open the project: %s\033[0m\n\n' "$*"; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

REPO=; BRANCH=; FOLDER=
while [ $# -gt 0 ]; do
  case "$1" in
    --branch) BRANCH=${2:-}; shift 2 ;;
    --folder) FOLDER=${2:-}; shift 2 ;;
    *) [ -z "$REPO" ] && REPO=$1; shift ;;
  esac
done

printf '\n\033[1mPM Hub: open a project in Claude Code\033[0m\n'
[ -n "$REPO" ] || fail "say which project, like this: curl -fsSL https://raw.githubusercontent.com/$HUB/main/open.sh | bash -s your-org/your-repo"
SLUG=$(printf '%s\n' "$REPO" | sed -e 's#^git@github\.com:##' -e 's#^https\{0,1\}://\(www\.\)\{0,1\}github\.com/##' -e 's#^github\.com/##' -e 's#[?#].*$##' -e 's#\.git/*$##' -e 's#/*$##' |
  awk -F/ 'NF >= 2 && $1 ~ /^[A-Za-z0-9-]+$/ && $2 ~ /^[A-Za-z0-9._-]+$/ { print $1 "/" $2 }')
[ -n "$SLUG" ] || fail "$REPO doesn't look like a GitHub repo. Use your-org/your-repo or its GitHub link."
say "Project: $SLUG${BRANCH:+ (branch $BRANCH)}"
export PATH="$HOME/.local/bin:$PATH"
for d in "$HOME/Library/Application Support/PMHub/tools/gcm" /usr/local/share/gcm-core; do
  [ -d "$d" ] && PATH="$d:$PATH"
done

# --- Git, with Git Credential Manager for the GitHub sign-in ---
step "Checking Git"
if ! git --version >/dev/null 2>&1; then
  [ "$(uname -s)" = Darwin ] && xcode-select --install >/dev/null 2>&1
  fail "Git is needed. If your Mac asked to install the \"command line developer tools\", click Install, wait for it to finish, then paste the line again."
fi
if GCM_VERSION=$(git credential-manager --version 2>/dev/null); then ok "$(git --version), Git Credential Manager ${GCM_VERSION%%+*}"
else
  ok "$(git --version)"
  say "Git Credential Manager isn't installed, so GitHub sign-in uses your own git setup. PM Hub's setup (or 'brew install --cask git-credential-manager') adds it."
fi

# --- Claude Code (the native installer: no Node.js) ---
step "Checking Claude Code"
if ! have claude && [ "${PMHUB_NO_CLAUDE:-}" != 1 ]; then
  say "Installing Claude Code (for your user only)..."
  curl -fsSL https://claude.ai/install.sh | bash || fail "Claude Code could not be installed. See https://code.claude.com/docs/en/setup, then paste the line again."
  have claude || fail "Claude Code could not be installed. See https://code.claude.com/docs/en/setup, then paste the line again."
fi
have claude && ok "$(claude --version 2>/dev/null)"

# --- The light copy (PM Hub's own script, the same one /pm-connect runs) ---
step "Getting the project"
case "$(uname -s)" in
  Darwin) SCRIPTS="$HOME/Library/Application Support/PMHub/open" ;;
  *) SCRIPTS="${XDG_DATA_HOME:-$HOME/.local/share}/PMHub/open" ;;
esac
mkdir -p "$SCRIPTS" || fail "Couldn't create $SCRIPTS."
for f in pm.sh lib.sh; do
  curl -fsSL "https://raw.githubusercontent.com/$HUB/$REF/plugin/pm-hub/scripts/$f" -o "$SCRIPTS/$f" || fail "Couldn't download PM Hub's scripts. Check your internet connection."
done
set -- connect "https://github.com/$SLUG"
[ -n "$BRANCH" ] && set -- "$@" --branch "$BRANCH"
[ -n "$FOLDER" ] && set -- "$@" --folder "$FOLDER"
FOUND=$(mktemp 2>/dev/null || mktemp -t pmhub)
sh "$SCRIPTS/pm.sh" "$@" 2>&1 | while IFS= read -r line; do
  case "$line" in
    PROJECT_DIR=*) printf '%s\n' "${line#PROJECT_DIR=}" > "$FOUND" ;;
    REPO=* | "") ;;
    *) say "$line" ;;
  esac
done
DIR=$(cat "$FOUND"); rm -f "$FOUND"
[ -n "$DIR" ] && [ -d "$DIR" ] || fail "the project could not be opened (see above)."
ok "Your copy: $DIR"
[ "${PMHUB_NO_CLAUDE:-}" = 1 ] && { echo; exit 0; }

# A project without PM Hub in its settings: add the plugin to Claude Code (safe to repeat).
if ! grep -q '"pm-hub@pm-reference-hub"[[:space:]]*:[[:space:]]*true' "$DIR/.claude/settings.json" 2>/dev/null; then
  step "Adding PM Hub to Claude Code"
  claude plugin marketplace add "$HUB" >/dev/null 2>&1
  claude plugin marketplace update pm-reference-hub >/dev/null 2>&1
  if claude plugin install pm-hub@pm-reference-hub >/dev/null 2>&1; then
    claude plugin update pm-hub@pm-reference-hub >/dev/null 2>&1
    ok 'PM Hub is in Claude Code (/pm-status, /pm-push, "file this")'
  else say "Claude Code could not add PM Hub just now. Run PM Hub's setup, then paste this line again."; fi
fi

# --- Open Claude Code there ---
step "Opening Claude Code"
say "The first time, Claude Code asks whether you trust this folder: choose Yes."
say "PM Hub then comes by itself. If /pm-status says unknown command, type /reload-plugins."
say 'Then type /pm-status, or drop in a file and say "file this". /pm-push saves to GitHub.'
say "Prefer the Claude desktop app? Open its Code tab and choose this folder: $DIR"
echo
cd "$DIR" || fail "Couldn't open $DIR."
# This script arrives on a pipe, so give Claude Code the keyboard.
if [ -t 0 ]; then exec claude; else exec claude < /dev/tty; fi
