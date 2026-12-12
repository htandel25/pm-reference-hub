# Shared helpers for the PM Hub plugin's scripts (pm.sh and the guard hook).
# POSIX sh only: no Node.js, no jq, no Python. On Windows these run in Git Bash.

pmh_os() {
  case "$(uname -s 2>/dev/null)" in
    MINGW* | MSYS* | CYGWIN*) echo windows ;;
    Darwin) echo mac ;;
    *) echo other ;;
  esac
}

PMH_OS=$(pmh_os)

# Lexical path clean-up: "\" -> "/", "C:" -> "/c", drops "." and resolves "..". Relative paths are
# taken from $2 (a folder), or the current folder.
pmh_lex() {
  PMH_P=$1 PMH_B=${2:-$PWD} LC_ALL=C awk '
    function drive(s) {
      gsub(/\\/, "/", s)
      if (s ~ /^[A-Za-z]:/) s = "/" tolower(substr(s, 1, 1)) substr(s, 3)
      return s
    }
    BEGIN {
      p = drive(ENVIRON["PMH_P"]); base = drive(ENVIRON["PMH_B"])
      if (substr(p, 1, 1) != "/") p = base "/" p
      n = split(p, a, "/"); k = 0
      for (i = 1; i <= n; i++) {
        if (a[i] == "" || a[i] == ".") continue
        if (a[i] == "..") { if (k > 0) k--; continue }
        st[++k] = a[i]
      }
      out = ""
      for (i = 1; i <= k; i++) out = out "/" st[i]
      print (out == "" ? "/" : out)
    }'
}

# Case-fold a path where the file system ignores case (Windows, macOS).
pmh_fold() {
  if [ "$PMH_OS" = other ]; then printf '%s\n' "$1"; else printf '%s\n' "$1" | tr '[:upper:]' '[:lower:]'; fi
}

# The real location of a path: resolves symlinks in the part that exists, keeps the rest as written.
pmh_canon() {
  _p=$(pmh_lex "$1")
  _rest=
  while [ "$_p" != / ] && [ ! -e "$_p" ] && [ ! -L "$_p" ]; do
    _rest="/${_p##*/}$_rest"
    _p=${_p%/*}
    [ -z "$_p" ] && _p=/
  done
  _i=0
  while [ -L "$_p" ] && [ "$_i" -lt 20 ]; do
    _t=$(readlink "$_p" 2>/dev/null) || break
    _p=$(pmh_lex "$_t" "${_p%/*}")
    _i=$((_i + 1))
  done
  if [ -d "$_p" ]; then
    _r=$(cd -P "$_p" 2>/dev/null && pwd -P) || _r=$_p
  else
    _d=${_p%/*}
    [ -z "$_d" ] && _d=/
    _r=$( (cd -P "$_d" 2>/dev/null && pwd -P) ) || _r=$_d
    _r="${_r%/}/${_p##*/}"
  fi
  [ "$_r" = / ] && _r=
  printf '%s%s\n' "$_r" "$_rest"
}

# A path the PM (and Windows programs) can read: C:/Users/... on Windows.
pmh_native() {
  if [ "$PMH_OS" = windows ] && command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi
}

# PM Hub's data folder, the same one the PM Hub app uses:
# %APPDATA%\pm-hub on Windows, ~/Library/Application Support/pm-hub on macOS.
pmh_data_dir() {
  if [ -n "${PM_HUB_DATA_DIR:-}" ]; then pmh_lex "$PM_HUB_DATA_DIR"; return; fi
  case "$PMH_OS" in
    windows)
      if [ -n "${APPDATA:-}" ]; then pmh_lex "$APPDATA/pm-hub"; else pmh_lex "$HOME/AppData/Roaming/pm-hub"; fi ;;
    mac) printf '%s\n' "$HOME/Library/Application Support/pm-hub" ;;
    *) printf '%s\n' "${XDG_DATA_HOME:-$HOME/.local/share}/pm-hub" ;;
  esac
}

PMH_DATA=$(pmh_data_dir)
# What the plugin remembers: connected folders, the current one, and sessions where the guard is on.
PMH_STATE="$PMH_DATA/claude-plugin"
