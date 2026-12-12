#!/bin/sh
# PM Hub guard: a Claude Code PreToolUse hook for Write, Edit, MultiEdit, NotebookEdit, Bash and PowerShell.
# guard.awk reads the tool call and decides (see the notes at its top); this wrapper only remembers
# PM Hub sessions and refuses writes that go through a symlink inside pm/. It runs on every such tool
# call in every session, so it starts as few programs as it can. No Node.js, jq or Python.

case "$0" in */*) HERE=${0%/*} ;; *\\*) HERE=${0%\\*} ;; *) HERE=. ;; esac
ROOT=${CLAUDE_PLUGIN_ROOT:-$HERE/..}

if [ "${OS:-}" = Windows_NT ]; then PMH_OS=windows
else case "$(uname -s 2>/dev/null)" in Darwin) PMH_OS=mac ;; *) PMH_OS=other ;; esac; fi
PMH_SCRIPT="$ROOT/scripts/pm.sh"
PMH_HOME=$HOME
export PMH_OS PMH_SCRIPT PMH_HOME

deny() {
  _why=$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "$_why"
  exit 0
}

OUT=$(LC_ALL=C awk -f "$HERE/guard.awk") || deny "PM Hub's guard couldn't read this tool call, so it was blocked."
TAB='	'
NL='
'
case "$OUT" in
  MARK"$TAB"*)
    _mark=${OUT%%"$NL"*}; _mark=${_mark#MARK"$TAB"}
    [ -d "${_mark%/*}" ] || mkdir -p "${_mark%/*}" 2>/dev/null
    : > "$_mark" 2>/dev/null
    case "$OUT" in *"$NL"*) OUT=${OUT#*"$NL"} ;; esac ;;
esac

case "$OUT" in
  ALLOW) exit 0 ;;
  DENY"$TAB"*) deny "${OUT#DENY"$TAB"}" ;;
  CHECK*) ;;
  *) deny "PM Hub's guard couldn't check this tool call, so it was blocked." ;;
esac

# CHECK <root> <path in root> ...: refuse a write that would go through a symlink below the project
# folder (a link inside pm/ could point anywhere).
set -f
OLDIFS=$IFS
IFS=$TAB
set -- ${OUT#CHECK}
IFS=$OLDIFS
while [ $# -ge 2 ]; do
  _cur=$1; _rel=$2; shift 2
  IFS=/
  for _part in $_rel; do
    IFS=$OLDIFS
    _cur="$_cur/$_part"
    [ -L "$_cur" ] && deny "PM Hub doesn't write through links: pm/${_rel#pm/} goes through a link to another folder."
    [ -e "$_cur" ] || break
  done
  IFS=$OLDIFS
done
exit 0
