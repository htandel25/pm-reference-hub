#!/bin/sh
# PM Hub for Claude Code: the git side of /pm-connect, /pm-status and /pm-push, plus `where` for filing.
# It does what PM Hub's app does (app/src/server/git.ts): a light copy with only pm/, and pushes that
# only ever stage pm/. POSIX sh and git only; GitHub sign-in goes through Git Credential Manager.
#
#   pm.sh connect <GitHub link> [--folder <path>] [--account <github login>] [--branch <branch>]
#   pm.sh where
#   pm.sh status
#   pm.sh push [--message <text> | --message-stdin] [--keep-mine]
#   pm.sh copy <file> <destination under pm/>
#   pm.sh text <file>

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib.sh"

export GIT_TERMINAL_PROMPT=0
# Run through `git -c alias.pmhub=!sh pmhub` (Windows without Git Bash, and the open command), git
# hands its own repo to the script in GIT_DIR. Every git command here names its folder with -C, and
# must not be pointed back at whatever repo the command was started from.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX
PROJECTS="$PMH_STATE/projects"
CURRENT="$PMH_STATE/current"

say() { printf '%s\n' "$*"; }
fail() { say "$*"; exit 1; }

# ---------------- GitHub sign-in (Git Credential Manager, like the app) ----------------

# Git Credential Manager is slow to start, so it's asked once per run, and only by commands that go
# to GitHub (connect, status, push). PM_HUB_GCM=0 turns it off (tests use local repos).
GCM=
GCM_LIST=
gcm_init() {
  [ -z "${GCM_DONE:-}" ] || return 0
  GCM_DONE=1
  [ "${PM_HUB_GCM:-1}" = 0 ] && return 0
  if _raw=$(git credential-manager github list 2>/dev/null); then
    GCM=1
    GCM_LIST=$(printf '%s\n' "$_raw" | tr -d '\r' | grep -E '^[A-Za-z0-9-]+$')
  fi
}
gcm_accounts() { [ -n "$GCM_LIST" ] && printf '%s\n' "$GCM_LIST"; }

ACCOUNTS_FILE="$PMH_STATE/accounts" # "owner/repo<TAB>login": the account that can reach each project

app_account() { sed -n 's/.*"githubAccount"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9-]*\)".*/\1/p' "$PMH_DATA/settings.json" 2>/dev/null | head -n 1; }
project_account() { [ -n "${SLUG:-}" ] && awk -F '\t' -v s="$SLUG" '$1 == s { a = $2 } END { print a }' "$ACCOUNTS_FILE" 2>/dev/null; }

# Accounts in the order to try: the one used for this project (or picked with --account), the PM Hub app's
# choice, git's configured github.com username, then the rest of the signed-in accounts.
account_order() {
  _list=$(gcm_accounts)
  [ -n "$_list" ] || return 0
  {
    for _want in "$(project_account)" "$(app_account)" "$(git config --get credential.https://github.com.username 2>/dev/null)"; do
      [ -n "$_want" ] && printf '%s\n' "$_list" | grep -i -x -F -- "$_want"
    done
    printf '%s\n' "$_list"
  } | awk 'NF && !seen[tolower($0)]++'
}

choose_account() { account_order | head -n 1; }

remember_account() { # $1 = login, for $SLUG
  [ -n "$1" ] && [ -n "${SLUG:-}" ] || return 0
  mkdir -p "$PMH_STATE"
  { awk -F '\t' -v s="$SLUG" '$1 != s' "$ACCOUNTS_FILE" 2>/dev/null; printf '%s\t%s\n' "$SLUG" "$1"; } > "$ACCOUNTS_FILE.tmp.$$" && mv -f "$ACCOUNTS_FILE.tmp.$$" "$ACCOUNTS_FILE"
}

# With several GitHub accounts signed in, use the first one that can see the repo (never shows a window).
find_account() { # $1 = repo URL
  _order=$(account_order)
  [ "$(printf '%s\n' "$_order" | grep -c .)" -gt 1 ] || { printf '%s\n' "$_order" | head -n 1; return 0; }
  for _a in $_order; do
    if GCM_INTERACTIVE=never git -c credential.https://github.com.helper= -c credential.https://github.com.helper=manager \
      -c "credential.https://github.com.username=$_a" ls-remote --heads "$1" >/dev/null 2>&1; then
      say "$_a"; return 0
    fi
  done
  printf '%s\n' "$_order" | head -n 1
}

ACCOUNT=
# git with github.com always going through Git Credential Manager and the chosen account.
G() {
  if [ -n "$GCM" ]; then
    if [ -n "$ACCOUNT" ]; then
      git -c credential.https://github.com.helper= -c credential.https://github.com.helper=manager -c "credential.https://github.com.username=$ACCOUNT" "$@"
    else
      git -c credential.https://github.com.helper= -c credential.https://github.com.helper=manager "$@"
    fi
  else
    git "$@"
  fi
}

# ---------------- explaining git errors in plain words (mirrors explainGitError) ----------------

explain() { # $1 = git output, $2 = push|pull|clone|fetch
  _s=$1
  case "$_s" in
    *"protected branch"* | *GH006* | *"Protected branch"*)
      say "GitHub doesn't allow pushing straight to this branch (it's protected)." ;;
    *"Repository not found"* | *"not found"* | *"does not appear to be a git repository"*)
      if [ "$2" = clone ]; then say "GitHub couldn't find that repo, or your GitHub account can't see it. Check the link, and that you're signed in to GitHub with an account that has access."
      else say "GitHub couldn't find the repo, or your account can't reach it. Check that you're signed in to GitHub with an account that has access."; fi ;;
    *"Authentication failed"* | *"could not read Username"* | *"terminal prompts disabled"* | *"403"* | *"Permission to"*"denied"* | *"Invalid username or"*)
      if [ "$2" = push ]; then say "GitHub didn't accept the push. Make sure you're signed in to GitHub with an account that can write to this repo."
      else say "GitHub needs you to sign in. Run /pm-connect again and finish the GitHub sign-in window that opens."; fi ;;
    *CONFLICT* | *"could not apply"* | *"Merge conflict"*)
      _file=$(printf '%s\n' "$_s" | sed -n 's/.*Merge conflict in \(.*\)$/\1/p' | head -n 1)
      say "Someone changed ${_file:-the same file} on GitHub in a way that clashes with your change. PM Hub put everything back as it was, so nothing is lost. Run /pm-push --keep-mine to keep your version of the clashing lines, or ask Claude to merge the two." ;;
    *"[rejected]"* | *non-fast-forward* | *"fetch first"* | *"Updates were rejected"* | *"failed to push some refs"*)
      say "GitHub has newer changes. Run /pm-push again: it brings them in first." ;;
    *"Could not resolve host"* | *"unable to access"* | *"Failed to connect"* | *"timed out"*)
      say "Can't reach GitHub. Check your internet connection and try again." ;;
    *)
      say "Git said: $(printf '%s\n' "$_s" | grep -v '^[[:space:]]*$' | tail -n 2 | tr '\n' ' ')" ;;
  esac
}

# ---------------- projects ----------------

remember_project() { # $1 = folder
  mkdir -p "$PMH_STATE" || fail "Couldn't create $PMH_STATE."
  _c=$(pmh_native "$(pmh_canon "$1")")
  _f=$(pmh_fold "$(pmh_lex "$_c")")
  _tmp="$PROJECTS.tmp.$$"
  : > "$_tmp"
  if [ -f "$PROJECTS" ]; then
    while IFS= read -r _l || [ -n "$_l" ]; do
      [ -n "$_l" ] && [ -d "$_l" ] || continue
      [ "$(pmh_fold "$(pmh_lex "$_l")")" = "$_f" ] && continue
      printf '%s\n' "$_l" >> "$_tmp"
    done < "$PROJECTS"
  fi
  printf '%s\n' "$_c" >> "$_tmp"
  mv -f "$_tmp" "$PROJECTS"
  printf '%s\n' "$_c" > "$CURRENT"
}

# "owner/repo" for a GitHub link or remote URL, lower case; empty when it isn't one.
slug_of() {
  printf '%s\n' "$1" | tr -d '\r' | sed -e 's#^git@github\.com:#https://github.com/#' -e 's#^ssh://git@github\.com/#https://github.com/#' \
    -e 's#^https\{0,1\}://\([^@/]*@\)\{0,1\}github\.com/##' -e 's#^github\.com/##' -e 's#[?#].*$##' -e 's#\.git/*$##' |
    awk -F/ 'NF >= 2 && $1 ~ /^[A-Za-z0-9-]+$/ && $2 ~ /^[A-Za-z0-9._-]+$/ { sub(/\.git$/, "", $2); print tolower($1 "/" $2) }'
}

origin_slug() { slug_of "$(git -C "$1" config --get remote.origin.url 2>/dev/null)"; }

# A PM Hub project: its committed .claude/settings.json turns the PM Hub plugin on (see project-template/).
is_pmhub_project() { grep -q '"pm-hub@pm-reference-hub"[[:space:]]*:[[:space:]]*true' "$1/.claude/settings.json" 2>/dev/null; }
is_light_copy() { [ "$(git -C "$1" config --get core.sparseCheckout 2>/dev/null)" = true ]; }

# The team folders PM Hub files into and pushes: pm/ for project managers, presales/ for pre-sales.
# Nothing outside them is ever staged. guard.awk allows writes in the same folders (keep both lists equal).
TEAMS="pm presales"
# The project context (decisions, how-to, glossary, ...), shared by every role. Claude never writes it
# directly: entries go through `pm.sh pc-add` (scripts/pc.mjs, the connector's quality filter). It is
# pushed with the team folders. PMHUB_CONTEXT_ROOT moves it (end-to-end tests use pm/hub-test/context).
CONTEXT_ROOT=${PMHUB_CONTEXT_ROOT:-project-context}
FOLDERS="$TEAMS $CONTEXT_ROOT"
team_paths() { for _t in $FOLDERS; do printf '%s/\n' "$_t"; done; }

# A light copy made before pre-sales existed only has pm/ and .claude/ checked out: add what's missing.
ensure_cone() {
  is_light_copy "$P" || return 0
  _have=$(git -C "$P" sparse-checkout list 2>/dev/null)
  for _t in $FOLDERS .claude; do
    printf '%s\n' "$_have" | grep -q -x -F -- "$_t" && continue
    G -C "$P" sparse-checkout add "$_t" >/dev/null 2>&1 || say "(Couldn't add the $_t folder to the light copy just now.)"
  done
}

# The project to work on, in P: the connected folder that holds the current folder; else the folder
# Claude was opened in, when it is a PM's light copy of a PM Hub project (it is then connected
# without /pm-connect); else the last one connected. A developer's full copy of a PM Hub project is
# never connected by itself, so the pm/-only guard doesn't switch on where people write code.
current_project() {
  P=; AUTO=; FULL=; INSIDE=
  _here=$(pmh_fold "$(pmh_lex "$(pmh_native "$(pmh_canon "$PWD")")")")
  if [ -f "$PROJECTS" ]; then
    while IFS= read -r _l || [ -n "$_l" ]; do
      [ -n "$_l" ] && [ -d "$_l/.git" ] || continue
      case "$_here/" in "$(pmh_fold "$(pmh_lex "$_l")")"/*) P=$_l; INSIDE=1; return 0 ;; esac
    done < "$PROJECTS"
  fi
  _top=$(git rev-parse --show-toplevel 2>/dev/null)
  if [ -n "$_top" ] && [ -n "$(origin_slug "$_top")" ] && is_pmhub_project "$_top"; then
    if is_light_copy "$_top"; then P=$(pmh_lex "$_top"); AUTO=1; return 0; fi
    FULL=$_top
  fi
  _c=$(cat "$CURRENT" 2>/dev/null)
  [ -n "$_c" ] && [ -d "$_c/.git" ] && { P=$_c; return 0; }
  return 1
}

need_project() {
  current_project
  if [ -n "$FULL" ] && [ -z "$AUTO" ]; then
    _s=$(origin_slug "$FULL")
    fail "This folder is a full copy of $_s (a developer's copy), so PM Hub doesn't switch on here by itself: it would stop Claude writing code outside pm/. PMs open their project with the PM Hub open command, which makes a light copy. To file from this copy anyway, run /pm-connect https://github.com/$_s"
  fi
  [ -n "$P" ] || fail "No PM Hub project is connected yet. Run /pm-connect with the GitHub link of the project repo, for example: /pm-connect https://github.com/your-org/your-repo"
  SLUG=$(origin_slug "$P")
  URL="https://github.com/$SLUG"
  if [ -n "$AUTO" ]; then
    # Opened straight in a PM Hub project: connect it now, as /pm-connect would.
    prepare_clone
    remember_project "$P"
    P=$(cat "$CURRENT")
  fi
}

# For the project-context commands: also a developer's full copy, which is never connected (that would
# switch the pm/-only guard on where people write code). There an entry is committed on the current
# branch and goes to the default branch with the developer's own pull request: DEV=1.
need_context_project() {
  current_project
  DEV=
  _top=$(git rev-parse --show-toplevel 2>/dev/null)
  # Inside a connected folder (or a PM's light copy): the normal way. Inside any other GitHub repo: a
  # developer's copy. Outside every repo: the last connected project.
  if [ -z "$INSIDE" ] && [ -z "$AUTO" ] && [ -n "$_top" ] && [ -n "$(origin_slug "$_top")" ]; then
    P=$(pmh_lex "$_top"); DEV=1
  fi
  if [ -z "$DEV" ]; then need_project; return; fi
  SLUG=$(origin_slug "$P")
  URL="https://github.com/$SLUG"
}

use_github() { gcm_init; ACCOUNT=$(choose_account); }

remote_empty() { [ -z "$(git -C "$P" for-each-ref --format='%(refname)' refs/remotes/origin | grep -v '/HEAD$')" ]; }

# Default branch: ask GitHub, else what the clone remembers; an empty repo gets "main" (mirrors detectDefaultBranch).
detect_branch() {
  _ls=$(G -C "$P" ls-remote --symref origin 2>/dev/null) && _online=1 || _online=
  _head=$(printf '%s\n' "$_ls" | sed -n 's#^ref: refs/heads/\([^[:space:]]*\)[[:space:]]*HEAD$#\1#p' | head -n 1)
  _branches=$(printf '%s\n' "$_ls" | sed -n 's#^[0-9a-f]\{40,64\}[[:space:]]*refs/heads/\(.*\)$#\1#p')
  [ -n "$_online" ] || _branches=$(git -C "$P" for-each-ref --format='%(refname:strip=3)' refs/remotes/origin | grep -v '^HEAD$')
  EMPTY=
  if [ -z "$_branches" ]; then
    EMPTY=1; BRANCH=main
    if ! git -C "$P" rev-parse --verify --quiet HEAD >/dev/null; then git -C "$P" symbolic-ref HEAD refs/heads/main; fi
    return
  fi
  BRANCH=
  for _b in "$_head" "$(git -C "$P" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')" main master; do
    [ -n "$_b" ] && printf '%s\n' "$_branches" | grep -q -x -F -- "$_b" && { BRANCH=$_b; break; }
  done
  [ -n "$BRANCH" ] || BRANCH=$(printf '%s\n' "$_branches" | head -n 1)
  git -C "$P" rev-parse --verify --quiet "refs/remotes/origin/$BRANCH" >/dev/null && git -C "$P" symbolic-ref refs/remotes/origin/HEAD "refs/remotes/origin/$BRANCH"
}

branch_of() { # the branch PM Hub pushes to, from what the clone remembers
  # A copy opened on another branch (open --branch) pushes to that branch, not the default one.
  _cur=$(git -C "$P" symbolic-ref --short HEAD 2>/dev/null)
  if [ -n "$_cur" ] && [ "$(git -C "$P" config --get "branch.$_cur.remote" 2>/dev/null)" = origin ]; then
    _b=$(git -C "$P" config --get "branch.$_cur.merge" 2>/dev/null | sed 's#^refs/heads/##')
    case "$_b" in "" | pm-hub/*) ;; *) git -C "$P" rev-parse --verify --quiet "refs/remotes/origin/$_b" >/dev/null && { say "$_b"; return; } ;; esac
  fi
  _b=$(git -C "$P" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')
  [ -n "$_b" ] || _b=$(git -C "$P" symbolic-ref --short HEAD 2>/dev/null)
  [ -n "$_b" ] || _b=main
  say "$_b"
}

# Local-only setup (mirrors prepareClone): ignore PM Hub's inbox, merge INDEX.md files line by line.
prepare_clone() {
  _info="$P/.git/info"
  mkdir -p "$_info"
  add_line "$_info/exclude" "/.pm-hub/"
  for _t in $FOLDERS; do
    add_line "$_info/attributes" "$_t/**/INDEX.md merge=union"
    add_line "$_info/attributes" "$_t/INDEX.md merge=union"
  done
}

add_line() { grep -q -x -F -- "$2" "$1" 2>/dev/null || printf '%s\n' "$2" >> "$1"; }

who_am_i() {
  _n=$(git -C "$P" config user.name 2>/dev/null)
  [ -n "$_n" ] || _n=$ACCOUNT
  [ -n "$_n" ] || _n=$(id -un 2>/dev/null)
  say "${_n:-a PM}"
}

describe_pm() { # what's in each team folder now
  for _t in $TEAMS; do
    if [ ! -d "$P/$_t" ]; then say "$_t/ doesn't exist yet: it's created when the first reference is filed there."; continue; fi
    _n=$(find "$P/$_t" -type f 2>/dev/null | wc -l | tr -d ' ')
    _dirs=$(cd "$P/$_t" && find . -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sed 's#^\./##' | sort | tr '\n' ',' | sed 's/,$//; s/,/, /g')
    if [ "$_n" = 0 ]; then say "$_t/ is empty: nothing filed yet."
    else say "$_t/ has $_n file(s)${_dirs:+ in: $_dirs}."; fi
  done
}

projects_dir() { # where clones live: the PM Hub app's projects folder, so the app and the plugin share them
  _custom=$(sed -n 's/.*"projectsDir"[[:space:]]*:[[:space:]]*"\(\([^"\\]\|\\.\)*\)".*/\1/p' "$PMH_DATA/settings.json" 2>/dev/null | head -n 1 | sed 's/\\\\/\\/g')
  if [ -n "$_custom" ]; then pmh_lex "$_custom"; else say "$PMH_DATA/projects"; fi
}

# ---------------- commands ----------------

cmd_connect() {
  LINK=; FOLDER=; WANT_ACCOUNT=; WANT_BRANCH=
  while [ $# -gt 0 ]; do
    case "$1" in
      --folder) FOLDER=$2; shift 2 ;;
      --branch) WANT_BRANCH=$2; shift 2 ;;
      --account) WANT_ACCOUNT=$2; shift 2 ;;
      *) [ -z "$LINK" ] && LINK=$1; shift ;;
    esac
  done
  [ -n "$LINK" ] || fail "Give the GitHub link of the project repo, for example: /pm-connect https://github.com/your-org/your-repo"
  SLUG=$(slug_of "$LINK")
  [ -n "$SLUG" ] || fail "That doesn't look like a GitHub repo link. It should look like https://github.com/your-org/your-repo"
  URL="https://github.com/$SLUG"
  mkdir -p "$PMH_STATE"
  gcm_init
  if [ -n "$WANT_ACCOUNT" ]; then
    ACCOUNT=$(gcm_accounts | grep -i -x -F -- "$WANT_ACCOUNT" | head -n 1)
    [ -n "$ACCOUNT" ] || ACCOUNT=$WANT_ACCOUNT
  else
    ACCOUNT=$(find_account "$URL.git")
  fi
  find "$PMH_STATE/sessions" -type f -mtime +30 -exec rm -f {} + 2>/dev/null

  # Reuse a clone of this repo if there is one: the given folder, the current folder, a connected
  # folder, or the PM Hub app's copy.
  P=
  if [ -n "$FOLDER" ]; then
    FOLDER=$(pmh_lex "$FOLDER")
    if [ -d "$FOLDER/.git" ]; then
      [ "$(origin_slug "$FOLDER")" = "$SLUG" ] || fail "$(pmh_native "$FOLDER") is a copy of a different repo ($(origin_slug "$FOLDER")). Pick another folder."
      P=$FOLDER
    fi
  else
    _top=$(git rev-parse --show-toplevel 2>/dev/null)
    [ -n "$_top" ] && [ "$(origin_slug "$_top")" = "$SLUG" ] && P=$(pmh_lex "$_top")
    if [ -z "$P" ] && [ -f "$PROJECTS" ]; then
      while IFS= read -r _l || [ -n "$_l" ]; do
        [ -n "$_l" ] && [ -d "$_l/.git" ] && [ "$(origin_slug "$_l")" = "$SLUG" ] && { P=$_l; break; }
      done < "$PROJECTS"
    fi
    _owner=${SLUG%%/*}; _repo=${SLUG#*/}
    _default="$(projects_dir)/$(printf '%s__%s' "$_owner" "$_repo" | sed 's/[^A-Za-z0-9_.-]/_/g')"
    if [ -z "$P" ] && [ -d "$_default/.git" ] && [ "$(origin_slug "$_default")" = "$SLUG" ]; then P=$_default; fi
    [ -n "$P" ] || FOLDER=$_default
  fi

  if [ -n "$P" ]; then
    REUSED=1
    say "Using the copy of $SLUG that's already on this computer."
    G -C "$P" fetch --prune --quiet origin >/dev/null 2>&1 || say "(Couldn't reach GitHub just now; using the copy as it is.)"
  else
    REUSED=
    [ -e "$FOLDER" ] && [ -n "$(ls -A "$FOLDER" 2>/dev/null)" ] && fail "$(pmh_native "$FOLDER") already exists and isn't a copy of $SLUG. Pick another folder with --folder."
    mkdir -p "$(dirname "$FOLDER")" || fail "Couldn't create $(pmh_native "$(dirname "$FOLDER")")."
    say "Downloading a light copy of $SLUG (only the pm/, presales/ and .claude/ folders and the top-level files)..."
    set -- clone --quiet --filter=blob:none --sparse
    [ -n "$WANT_BRANCH" ] && set -- "$@" --branch "$WANT_BRANCH"
    if ! _out=$(G "$@" "$URL.git" "$FOLDER" 2>&1); then
      rm -rf "$FOLDER"
      explain "$_out" clone
      exit 1
    fi
    # shellcheck disable=SC2086
    if ! _out=$(G -C "$FOLDER" sparse-checkout set --cone $FOLDERS .claude 2>&1); then
      rm -rf "$FOLDER"
      explain "$_out" clone
      exit 1
    fi
    P=$FOLDER
  fi

  # A light copy also gets .claude/ (a project's committed settings switch PM Hub on there) and every team folder.
  [ -n "$REUSED" ] && ensure_cone
  if [ -n "$WANT_BRANCH" ] && [ "$(git -C "$P" symbolic-ref --short HEAD 2>/dev/null)" != "$WANT_BRANCH" ]; then
    # shellcheck disable=SC2046
    [ -z "$(git -C "$P" status --porcelain -- $(team_paths) 2>/dev/null)" ] || fail "There are pm/ or presales/ changes in $(pmh_native "$P") that aren't on GitHub yet. Push them with /pm-push before switching to the $WANT_BRANCH branch."
    G -C "$P" fetch --quiet origin "+refs/heads/$WANT_BRANCH:refs/remotes/origin/$WANT_BRANCH" >/dev/null 2>&1
    git -C "$P" rev-parse --verify --quiet "refs/remotes/origin/$WANT_BRANCH" >/dev/null || fail "GitHub has no branch called $WANT_BRANCH in $SLUG."
    if ! _out=$(git -C "$P" checkout --quiet -B "$WANT_BRANCH" --track "origin/$WANT_BRANCH" 2>&1); then explain "$_out" clone; exit 1; fi
  fi

  prepare_clone
  detect_branch
  remember_project "$P"
  remember_account "$ACCOUNT"
  NATIVE=$(pmh_native "$P")
  say ""
  say "Connected to $SLUG."
  say "Folder: $NATIVE"
  if [ -n "$EMPTY" ]; then
    say "The repo is empty on GitHub. File something, then /pm-push creates its $BRANCH branch."
  else
    say "Branch: $(branch_of)"
  fi
  if is_light_copy "$P"; then say "Light copy: only pm/, presales/, .claude/ and the top-level files are on this computer (the rest of the repo stays on GitHub)."; fi
  if is_pmhub_project "$P"; then say "This project has PM Hub switched on in its settings: opening Claude Code in the folder connects it by itself."; fi
  describe_pm
  _all=$(gcm_accounts)
  if [ -n "$ACCOUNT" ]; then
    _others=$(printf '%s\n' "$_all" | grep -v -i -x -F -- "$ACCOUNT" | tr '\n' ',' | sed 's/,$//; s/,/, /g')
    say "GitHub account: $ACCOUNT${_others:+ (also signed in: $_others; to use another, run /pm-connect $URL --account <name>)}"
  elif [ -n "$GCM" ]; then
    say "GitHub: not signed in yet. The first /pm-push opens GitHub in your browser to sign in."
  else
    say "GitHub: Git Credential Manager isn't installed, so pushing uses your own git sign-in."
  fi
  say "Filed by: $(who_am_i)"
  say ""
  say "PROJECT_DIR=$NATIVE"
  say "REPO=$SLUG"
}

cmd_where() {
  if [ "${1:-}" = --context ]; then need_context_project; else need_project; fi
  say "PROJECT_DIR=$(pmh_native "$P")"
  say "PM_DIR=$(pmh_native "$P")/pm"
  say "PRESALES_DIR=$(pmh_native "$P")/presales"
  say "CONTEXT_DIR=$(pmh_native "$P")/$CONTEXT_ROOT"
  say "REPO=$SLUG"
  say "BRANCH=$(branch_of)"
  say "ADDED_BY=$(who_am_i)"
  say "TODAY=$(date +%Y-%m-%d)"
  for _t in $TEAMS; do
    if [ -f "$P/$_t/INDEX.md" ]; then say "INDEX=$_t/INDEX.md"; else say "INDEX=none yet in $_t/"; fi
  done
  for _t in $TEAMS; do
    [ -d "$P/$_t" ] || continue
    say "FOLDERS in $_t/:"
    (cd "$P/$_t" && find . -mindepth 1 -maxdepth 2 -type d ! -path '*/.git*' 2>/dev/null | sed "s#^\\./#  $_t/#" | sort)
  done
}

# Team-folder changes not committed: "A path", "M path", "D path", "R new <- old"
pm_changes() {
  # shellcheck disable=SC2046
  git -C "$P" -c core.quotepath=false status --porcelain=v1 -z --untracked-files=all -- $(team_paths) 2>/dev/null |
    tr '\0' '\n' | awk '
      skip { skip = 0; print "R\t" newp "\t" $0; next }
      { xy = substr($0, 1, 2); p = substr($0, 4) }
      xy ~ /R/ { newp = p; skip = 1; next }
      xy == "??" || xy ~ /A/ { print "A\t" p; next }
      xy ~ /D/ { print "D\t" p; next }
      length(p) { print "M\t" p }'
}

cmd_status() {
  need_project
  use_github
  BRANCH=$(branch_of)
  if ! _out=$(GCM_INTERACTIVE=never G -C "$P" fetch --prune --quiet origin 2>&1); then
    FETCH_NOTE="(Couldn't check GitHub just now, so this only shows what's on this computer: $(explain "$_out" fetch))"
  else FETCH_NOTE=; fi
  _changes=$(pm_changes)
  _other=$(git -C "$P" status --porcelain=v1 --untracked-files=all 2>/dev/null | grep -v -E "^.. \"?($(printf '%s' "$FOLDERS" | tr ' ' '|'))/" | grep -c . )
  say "Project: $SLUG ($(pmh_native "$P"))"
  [ -n "$FETCH_NOTE" ] && say "$FETCH_NOTE"
  if [ -n "$_changes" ]; then
    _n=$(printf '%s\n' "$_changes" | grep -c .)
    say ""
    say "Not saved to GitHub yet ($_n):"
    printf '%s\n' "$_changes" | awk -F '\t' '
      $1 == "A" { print "  new:     " $2 }
      $1 == "M" { print "  changed: " $2 }
      $1 == "D" { print "  deleted: " $2 }
      $1 == "R" { print "  moved:   " $3 " -> " $2 }'
  fi
  _unpushed=
  if remote_empty; then
    if git -C "$P" rev-parse --verify --quiet HEAD >/dev/null; then _unpushed=$(git -C "$P" log --format='%s' HEAD); fi
    say ""
    say "The repo is empty on GitHub: the first push creates its $BRANCH branch with what you filed."
  elif git -C "$P" rev-parse --verify --quiet "refs/remotes/origin/$BRANCH" >/dev/null; then
    _unpushed=$(git -C "$P" log --format='%s' "origin/$BRANCH..HEAD")
    _behind=$(git -C "$P" rev-list --count "HEAD..origin/$BRANCH" 2>/dev/null)
  fi
  _side=$(git -C "$P" for-each-ref --format='%(refname:strip=3)' 'refs/remotes/origin/pm-hub/*' 2>/dev/null)
  for _s in $_side; do
    if [ -n "$_unpushed" ] && git -C "$P" merge-base --is-ancestor HEAD "origin/$_s" 2>/dev/null; then
      say ""
      say "Your saved changes are on GitHub in the $_s branch, waiting for a pull request: $URL/compare/$BRANCH...$_s?expand=1"
      _unpushed=
    fi
  done
  if [ -n "$_unpushed" ]; then
    say ""
    say "Saved on this computer but not pushed yet:"
    printf '%s\n' "$_unpushed" | sed 's/^/  - /'
  fi
  if [ "${_behind:-0}" -gt 0 ] 2>/dev/null; then
    say ""
    say "$_behind new change(s) on GitHub that aren't on this computer yet. They come in by themselves the next time you /pm-push something; you don't need to do anything now."
  fi
  if [ "${_other:-0}" -gt 0 ] 2>/dev/null; then
    say ""
    say "$_other change(s) outside pm/, presales/ and $CONTEXT_ROOT/ are on this computer too. PM Hub never pushes those."
  fi
  _pending=$(( $(printf '%s' "$_changes" | grep -c .) + $(printf '%s' "$_unpushed" | grep -c .) ))
  say ""
  _new=
  [ "${_behind:-0}" -gt 0 ] 2>/dev/null && _new=" · $_behind new on GitHub"
  if [ "$_pending" -gt 0 ]; then say "Summary: $_pending change(s) not pushed$_new. Run /pm-push to save them to GitHub."
  elif [ "${_behind:-0}" -gt 0 ] 2>/dev/null; then say "Summary: $_behind new on GitHub. Nothing of yours to push."
  elif remote_empty; then say "Summary: empty repo, nothing filed yet."
  else say "Summary: up to date with GitHub."; fi
}

fallback_message() {
  _files=$(pm_changes)
  _added=$(printf '%s\n' "$_files" | grep -c '^A')
  _total=$(printf '%s\n' "$_files" | grep -c .)
  _changed=$((_total - _added))
  _parts=
  [ "$_added" -gt 0 ] && _parts="add $_added reference$([ "$_added" -eq 1 ] || echo s)"
  [ "$_changed" -gt 0 ] && _parts="${_parts:+$_parts and }update $_changed file$([ "$_changed" -eq 1 ] || echo s)"
  if [ -n "$_parts" ]; then say "References: $_parts"; else say "Update references"; fi
  say ""
  printf '%s\n' "$_files" | head -n 8 | awk -F '\t' 'NF { print "- " $2 }'
}

push_side_branch() { # the default branch is protected: push to pm-hub/<who> and point at a pull request
  _who=$(printf '%s' "${ACCOUNT:-$(who_am_i)}" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9-][^a-z0-9-]*/-/g; s/^-//; s/-$//')
  _side="pm-hub/${_who:-pm}"
  if ! _out=$(G -C "$P" push --force-with-lease -u origin "HEAD:refs/heads/$_side" 2>&1); then explain "$_out" push; exit 1; fi
  G -C "$P" fetch --quiet origin >/dev/null 2>&1
  say "GitHub protects the $BRANCH branch, so your changes went to a branch of their own, $_side."
  say "Open a pull request to merge them: $URL/compare/$BRANCH...$_side?expand=1"
  say "COMMIT=$URL/commit/$(git -C "$P" rev-parse HEAD)"
  exit 0
}

cmd_push() {
  MESSAGE=; KEEP=; CONTEXT=
  while [ $# -gt 0 ]; do
    case "$1" in
      --context) CONTEXT=1; shift ;;
      --message | -m) MESSAGE=$2; shift 2 ;;
      --message-stdin) MESSAGE=$(cat); shift ;;
      --keep-mine) KEEP=1; shift ;;
      *) shift ;;
    esac
  done
  if [ -n "$CONTEXT" ]; then need_context_project; else need_project; fi
  [ -n "$DEV" ] && { commit_context_on_branch; exit 0; }
  use_github
  BRANCH=$(branch_of)
  [ -d "$P/.git/rebase-merge" ] || [ -d "$P/.git/rebase-apply" ] && git -C "$P" rebase --abort >/dev/null 2>&1

  # 1. commit the team folders' changes, and only those
  ensure_cone
  [ -n "$MESSAGE" ] || MESSAGE=$(fallback_message)
  _staged=
  for _t in $FOLDERS; do
    _add=$(git -C "$P" add -A -- "$_t/" 2>&1) || case "$_add" in *"did not match any files"*) ;; *) explain "$_add" push; exit 1 ;; esac
    [ -n "$(git -C "$P" diff --cached --name-only -- "$_t/")" ] && _staged="$_staged $_t/"
  done
  if [ -n "$_staged" ]; then
    _name=$(git -C "$P" config user.name); _mail=$(git -C "$P" config user.email)
    set -- -c core.quotepath=false
    [ -n "$_name" ] || set -- "$@" -c "user.name=$(who_am_i)"
    [ -n "$_mail" ] || set -- "$@" -c "user.email=${ACCOUNT:-pm-hub}@users.noreply.github.com"
    _body=$(printf '%s\n' "$MESSAGE" | sed '/added by .* via PM Hub[[:space:]]*$/d')
    _msg=$(printf '%s\n\nadded by %s via PM Hub' "$_body" "$(who_am_i)")
    # shellcheck disable=SC2086
    if ! _out=$(git -C "$P" "$@" commit --quiet -m "$_msg" --only -- $_staged 2>&1); then explain "$_out" push; exit 1; fi
    say "Saved your changes in${_staged} in a commit."
  fi

  if ! _out=$(G -C "$P" fetch --prune --quiet origin 2>&1); then explain "$_out" fetch; exit 1; fi

  # Empty repo on GitHub: the first push creates the default branch (mirrors pushFirstBranch).
  if remote_empty; then
    git -C "$P" rev-parse --verify --quiet HEAD >/dev/null || { say "Nothing to push yet. File something first."; exit 0; }
    _cur=$(git -C "$P" symbolic-ref --short HEAD 2>/dev/null)
    [ "$_cur" = "$BRANCH" ] || git -C "$P" checkout --quiet -B "$BRANCH" || exit 1
    if ! _out=$(G -C "$P" push -u origin "HEAD:refs/heads/$BRANCH" 2>&1); then explain "$_out" push; exit 1; fi
    G -C "$P" fetch --quiet origin >/dev/null 2>&1
    git -C "$P" symbolic-ref refs/remotes/origin/HEAD "refs/remotes/origin/$BRANCH" 2>/dev/null
    say "Created the $BRANCH branch on GitHub with what you filed."
    say "COMMIT=$URL/commit/$(git -C "$P" rev-parse HEAD)"
    exit 0
  fi

  _ahead=$(git -C "$P" rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 0)
  if [ "$_ahead" = 0 ]; then say "Nothing to push: GitHub already has everything."; exit 0; fi

  # 2. bring in what's new on GitHub, then 3. push (once more if someone pushed in between)
  for _try in 1 2; do
    if [ -n "$KEEP" ]; then set -- pull --rebase --autostash --no-edit -X theirs origin "$BRANCH"
    else set -- pull --rebase --autostash --no-edit origin "$BRANCH"; fi
    if ! _out=$(G -C "$P" "$@" 2>&1); then
      git -C "$P" rebase --abort >/dev/null 2>&1
      explain "$_out" pull
      exit 1
    fi
    if _out=$(G -C "$P" push origin "HEAD:refs/heads/$BRANCH" 2>&1); then
      G -C "$P" fetch --quiet origin >/dev/null 2>&1
      say "Pushed to GitHub ($BRANCH)."
      say "COMMIT=$URL/commit/$(git -C "$P" rev-parse HEAD)"
      exit 0
    fi
    case "$_out" in
      *"protected branch"* | *GH006* | *"Protected branch"*) push_side_branch ;;
      *"[rejected]"* | *non-fast-forward* | *"fetch first"*) [ "$_try" = 1 ] && { G -C "$P" fetch --quiet origin >/dev/null 2>&1; continue; } ;;
    esac
    explain "$_out" push
    exit 1
  done
  say "GitHub kept rejecting the push. Try again in a minute."
  exit 1
}

# In a developer's full copy: commit only the project context, on the current branch, and push nothing.
commit_context_on_branch() {
  [ -n "$MESSAGE" ] || MESSAGE="Add to the project context"
  _add=$(git -C "$P" add -A -- "$CONTEXT_ROOT/" 2>&1) || case "$_add" in *"did not match any files"*) ;; *) explain "$_add" push; exit 1 ;; esac
  if [ -z "$(git -C "$P" diff --cached --name-only -- "$CONTEXT_ROOT/")" ]; then say "Nothing to save: the project context has no new changes."; return; fi
  _body=$(printf '%s\n' "$MESSAGE" | sed '/added by .* via PM Hub[[:space:]]*$/d')
  if ! _out=$(git -C "$P" -c core.quotepath=false commit --quiet -m "$(printf '%s\n\nadded by %s via PM Hub' "$_body" "$(who_am_i)")" --only -- "$CONTEXT_ROOT/" 2>&1); then explain "$_out" push; exit 1; fi
  _cur=$(git -C "$P" symbolic-ref --short HEAD 2>/dev/null || echo "this branch")
  say "This is a developer's copy, so nothing was pushed: the entry is saved in a commit on your branch $_cur."
  say "It reaches the main branch with your pull request (push your branch as usual)."
}

# Add one entry to the project context through the quality filter (scripts/pc.mjs). The entry is read
# from stdin; options go to pc.mjs (--role, --folder, --title, --related-checked, --supersedes, --go-ahead).
cmd_pc_add() {
  need_context_project
  command -v node >/dev/null 2>&1 || fail "Adding to the project context needs Node.js, and it isn't installed. Run the PM Hub installer from https://htandel25.github.io/pm-reference-hub/ (it installs Node.js), then try again."
  [ -n "$DEV" ] || ensure_cone
  node "$HERE/pc.mjs" add --repo "$(pmh_native "$P")" --root "$CONTEXT_ROOT" --added-by "$(who_am_i)" "$@"
}

# What changed in the project context over the last N days (default 7), newest first, from git history.
cmd_pc_recent() {
  need_context_project
  _days=${1:-7}
  case "$_days" in *[!0-9]* | "") _days=7 ;; esac
  [ -n "$DEV" ] || G -C "$P" fetch --quiet origin >/dev/null 2>&1
  _ref=HEAD
  [ -n "$DEV" ] || { _b=$(branch_of); git -C "$P" rev-parse --verify --quiet "refs/remotes/origin/$_b" >/dev/null && _ref="origin/$_b"; }
  say "Changes in $CONTEXT_ROOT/ in the last $_days days (newest first):"
  git -C "$P" -c core.quotepath=false log "$_ref" --since="$_days.days" --date=short --name-status --no-renames --format='%ad %an: %s' -- "$CONTEXT_ROOT/" 2>/dev/null |
    awk -F '\t' 'NF == 2 && $1 ~ /^[AMD]$/ { if ($2 ~ /INDEX\.md$/) next; print "  " ($1 == "A" ? "added" : $1 == "D" ? "deleted" : "changed") " " $2; next } NF'
  _pending=$(git -C "$P" status --porcelain=v1 --untracked-files=all -- "$CONTEXT_ROOT/" 2>/dev/null)
  [ -z "$_pending" ] || { say ""; say "Not pushed yet:"; printf '%s\n' "$_pending" | sed 's/^/  /'; }
}

# Copy an original the PM gave into pm/ (mirrors the app's save_reference): the destination must be
# inside the project's pm/ folder, the original is never moved or changed, and an existing file is
# never overwritten (a "-2" is added to the name instead).
cmd_copy() {
  [ $# -eq 2 ] || fail "Usage: pm.sh copy <file> <destination under pm/ or presales/>"
  need_project
  _src=$1
  [ -f "$_src" ] || fail "Can't find the file $_src."
  case "$2" in /* | [A-Za-z]:* | \\*) _dst=$(pmh_lex "$2") ;; *) _dst=$(pmh_lex "$2" "$P") ;; esac
  _root=$(pmh_fold "$(pmh_lex "$P")")
  _team=
  for _t in $TEAMS; do case "$(pmh_fold "$_dst")" in "$_root/$_t"/?*) _team=$_t ;; esac; done
  [ -n "$_team" ] || fail "PM Hub only files into the project's pm/ and presales/ folders ($(pmh_native "$P")). $(pmh_native "$_dst") is outside them."
  case "/$(pmh_fold "$_dst")/" in */.git/*) fail "PM Hub doesn't write in .git folders." ;; esac
  _dir=${_dst%/*}
  mkdir -p "$_dir" || fail "Couldn't create $(pmh_native "$_dir")."
  case "$(pmh_fold "$(pmh_canon "$_dir")")/" in
    "$(pmh_fold "$(pmh_canon "$P")")/$_team"/*) ;;
    *) fail "That folder links outside $_team/, so PM Hub didn't copy into it." ;;
  esac
  _final=$_dst
  _n=2
  while [ -e "$_final" ]; do
    _base=${_dst##*/}
    case "$_base" in *.*) _final="$_dir/${_base%.*}-$_n.${_base##*.}" ;; *) _final="$_dst-$_n" ;; esac
    _n=$((_n + 1))
  done
  cp "$_src" "$_final" || fail "Couldn't copy $_src."
  say "Saved $_team/${_final#"$(pmh_lex "$P")/$_team/"}"
  say "PATH=$(pmh_native "$_final")"
}

# The text of a document, for reading it: Word, Excel and PowerPoint files are unpacked; others printed.
cmd_text() {
  [ $# -eq 1 ] && [ -f "$1" ] || fail "Usage: pm.sh text <file>"
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    *.docx) _parts="word/document.xml" ;;
    *.xlsx) _parts="xl/sharedStrings.xml xl/worksheets/sheet*.xml" ;;
    *.pptx) _parts="ppt/slides/slide*.xml" ;;
    *) cat "$1"; return ;;
  esac
  command -v unzip >/dev/null 2>&1 || fail "unzip isn't installed, so PM Hub can't read this file's text."
  # shellcheck disable=SC2086
  unzip -p "$1" $_parts 2>/dev/null |
    sed -e 's#</w:p>#\
#g' -e 's#</a:p>#\
#g' -e 's#</si>#\
#g' -e 's#</row>#\
#g' -e 's#<[^>]*>##g' -e 's#&amp;#\&#g; s#&lt;#<#g; s#&gt;#>#g; s#&quot;#"#g; s#&apos;#'"'"'#g' |
    awk 'NF' | head -c 200000
}

case "${1:-}" in
  connect) shift; cmd_connect "$@" ;;
  copy) shift; cmd_copy "$@" ;;
  text) shift; cmd_text "$@" ;;
  where) shift; cmd_where "$@" ;;
  pc-add) shift; cmd_pc_add "$@" ;;
  pc-recent) shift; cmd_pc_recent "$@" ;;
  status) cmd_status ;;
  push) shift; cmd_push "$@" ;;
  *) say "Usage: pm.sh connect <GitHub link> | where [--context] | status | push [--context] [--message <text> | --message-stdin] [--keep-mine] | copy <file> <destination under pm/ or presales/> | text <file> | pc-add --role <role> --folder <folder> --title <title> (entry on stdin) | pc-recent [days]"; exit 2 ;;
esac
