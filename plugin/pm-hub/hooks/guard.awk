# PM Hub guard: reads a Claude Code PreToolUse hook's JSON on stdin and decides. guard.sh runs it.
# POSIX awk (gawk, mawk, macOS awk); no Node.js, jq or Python.
#
# The guard is on in a "PM Hub session": one that has run the plugin's own pm.sh (/pm-connect,
# /pm-status, /pm-push, or filing, which starts with `pm.sh where`), or whose working folder is inside
# a connected project. There it mirrors PM Hub's app (app/src/server/policy.ts): Claude may only write
# strictly inside <project>/pm/ (never in .git), git is limited to read-only subcommands (pushing is
# /pm-push's job), a short list of read-only commands runs freely, file commands (cp, mkdir, rm, tee,
# ...) and redirections may only write inside pm/, and anything the guard can't reason about (other
# programs, interpreters, $(...), variables in paths) is refused. Other sessions are left alone.
#
# Output, one line, fields separated by a TAB:
#   ALLOW                       let the call through
#   DENY <reason>               block it
#   CHECK <roots> <paths>       allowed so far; guard.sh still checks the paths for symlinks
# plus, first, "MARK <file>" when the session has to be remembered as a PM Hub session.
#
# Environment: PMH_HOME, PMH_SCRIPT (the plugin's pm.sh), PMH_OS (windows, mac or other), and the
# variables that locate PM Hub's data folder (PM_HUB_DATA_DIR, APPDATA, XDG_DATA_HOME).

{ buf = buf $0 "\n" }

END {
  WIN = (ENVIRON["PMH_OS"] == "windows"); FOLD = (WIN || ENVIRON["PMH_OS"] == "mac")
  HOME = lex(ENVIRON["PMH_HOME"], "/")
  PMSCRIPT = fold(lex(ENVIRON["PMH_SCRIPT"], "/"))
  tool = jget("tool_name")
  CWD = jget("cwd")
  CWD = (CWD == "" ? "?" : lex(CWD, "/"))
  START = CWD

  if (tool == "Write" || tool == "Edit" || tool == "MultiEdit") {
    writepath(jget("file_path"), jcount("file_path"))
  } else if (tool == "NotebookEdit") {
    writepath(jget("notebook_path"), jcount("notebook_path"))
  } else if (tool == "PowerShell") {
    # Without Git Bash, Claude Code only has PowerShell: then the plugin's own script, run through
    # git (git -c 'alias.pmhub=!sh' pmhub "<plugin>/scripts/pm.sh" ...), is the only command allowed.
    cmd = jget("command")
    if (jcount("command") != 1 || cmd ~ /[$`;|&<>(){}\n\r@]/) psblock()
    else { shell(cmd); if (!PMRUN || nseg != 1 || nb > 0 || np > 0) { nb = 0; np = 0; psblock() } }
  } else if (tool == "Bash") {
    if (jcount("command") != 1) block("PM Hub couldn't read this command.")
    else shell(jget("command"))
  }
  decide(jget("session_id"))
}

# ---------------- the decision ----------------

function datadir(   d) {
  if (ENVIRON["PM_HUB_DATA_DIR"] != "") return lex(ENVIRON["PM_HUB_DATA_DIR"], "/")
  if (WIN) return lex((ENVIRON["APPDATA"] != "" ? ENVIRON["APPDATA"] : HOME "/AppData/Roaming") "/pm-hub", "/")
  if (ENVIRON["PMH_OS"] == "mac") return HOME "/Library/Application Support/pm-hub"
  d = ENVIRON["XDG_DATA_HOME"]
  return lex((d != "" ? d : HOME "/.local/share") "/pm-hub", "/")
}

function fold(s) { return FOLD ? tolower(s) : s }
function native(p) { return (WIN && p ~ /^\/[a-z](\/|$)/) ? toupper(substr(p, 2, 1)) ":" (length(p) > 2 ? substr(p, 3) : "/") : p }
function within(p, r) { return p == r || substr(p, 1, length(r) + 1) == r "/" }

# The team folders PM Hub writes in (keep equal to TEAMS in scripts/pm.sh): strictly inside one of them.
function inteam(p, r,   t, n, i) {
  n = split("pm presales", t, " ")
  for (i = 1; i <= n; i++) if (within(p, r "/" t[i]) && p != r "/" t[i]) return 1
  return 0
}

function decide(session,   state, line, nroots, root, i, k, active, sfile, rel, ok, out, roots, inroot) {
  state = datadir() "/claude-plugin"
  nroots = 0
  while ((getline line < (state "/projects")) > 0) {
    sub(/\r$/, "", line)
    if (line != "") root[++nroots] = fold(lex(line, "/"))
  }
  close(state "/projects")
  gsub(/[^A-Za-z0-9_-]/, "", session)
  sfile = (session != "") ? state "/sessions/" session : ""

  active = PMRUN
  if (!active && sfile != "" && (getline line < sfile) >= 0) { active = 1; close(sfile) }
  inroot = 0
  if (START != "?") for (i = 1; i <= nroots; i++) if (within(fold(START), root[i])) inroot = 1
  if (!active && inroot) active = 1
  if (!active) { print "ALLOW"; return }
  # A developer's full copy of a project with PM Hub in its settings is never a connected folder
  # (pm.sh only connects a PM's light copy by itself). Running a PM Hub command there must not lock
  # the developer's whole session to pm/, so the session isn't remembered.
  if (PMRUN && sfile != "" && (inroot || !devcopy(START))) print "MARK\t" sfile

  if (nb > 0) { print "DENY\t" bl[1]; return }
  if (np == 0) { print "ALLOW"; return }
  if (nroots == 0) { print "DENY\tNo PM Hub project is connected, so there is no pm/ or presales/ folder to write to. Run /pm-connect <GitHub link> first."; return }
  out = ""; roots = ""
  for (k = 1; k <= np; k++) {
    ok = 0
    for (i = 1; i <= nroots && !ok; i++) {
      if (!inteam(fold(pl[k]), root[i])) continue
      rel = substr(fold(pl[k]), length(root[i]) + 2)
      if (("/" rel "/") ~ /\/\.git\//) continue
      ok = 1
      out = out "\t" root[i] "\t" rel
    }
    if (!ok) { print "DENY\tPM Hub only writes inside the project's pm/ and presales/ folders. " native(pl[k]) " is outside them, so this was blocked."; return }
  }
  print "CHECK" out
}

# Is the git work tree that holds a folder a project whose .claude/settings.json switches PM Hub on?
# Only the work tree's top folder counts: the user's own ~/.claude/settings.json may name PM Hub too.
function devcopy(d,   f, line, hit, n, top) {
  if (d == "?") return 0
  for (n = 0; n < 40; n++) {
    top = ((getline line < (d "/.git/HEAD")) > 0); close(d "/.git/HEAD")
    if (!top) { top = ((getline line < (d "/.git")) > 0 && line ~ /^gitdir:/); close(d "/.git") }
    if (top) break
    if (d == "/" || d !~ /\//) return 0
    sub(/\/[^\/]*$/, "", d)
    if (d == "") d = "/"
  }
  if (!top || fold(d) == fold(HOME)) return 0
  f = d "/.claude/settings.json"; hit = 0
  while ((getline line < f) > 0) if (line ~ /"pm-hub@pm-reference-hub"[ \t]*:[ \t]*true/) hit = 1
  close(f)
  return hit
}

function psblock() {
  block("In PowerShell, PM Hub only runs its own script: git -c 'alias.pmhub=!sh' pmhub \"<plugin>/scripts/pm.sh\" <command>. Use the Write and Edit tools for files under pm/ or presales/, and pm.sh copy to file an original.")
}

# ---------------- collecting what to check ----------------

function oneline(s) { gsub(/[\t\r\n]/, " ", s); return s }
function block(reason) { bl[++nb] = oneline(reason) }
function must(path, what) {
  if (path ~ /[\n\t]/) { block("PM Hub can't write to a path with a line break or tab in it."); return }
  pl[++np] = path
}

function writepath(p, n) {
  if (n != 1 || p == "") { block("PM Hub couldn't tell which file this writes to."); return }
  must(lex(p, CWD == "?" ? "/" : CWD), "write")
}

# ---------------- JSON ----------------
# Only top-level keys are read. A key can't be faked from inside a JSON string: every quote in a
# string is escaped, so the text `"key":` only appears outside strings.

function jre(key) { return "\"" key "\"[ \t\r\n]*:[ \t\r\n]*\"([^\"\\\\]|\\\\.)*\"" }

function jcount(key,   s, n, re) {
  s = buf; n = 0; re = jre(key)
  while (match(s, re)) { n++; s = substr(s, RSTART + RLENGTH) }
  return n
}

function jget(key,   m) {
  if (!match(buf, jre(key))) return ""
  m = substr(buf, RSTART, RLENGTH)
  m = substr(m, index(m, ":") + 1)
  sub(/^[ \t\r\n]*"/, "", m)
  return jdecode(substr(m, 1, length(m) - 1))
}

function hexval(h,   i, c, v) {
  v = 0
  for (i = 1; i <= length(h); i++) {
    c = index("0123456789abcdef", tolower(substr(h, i, 1)))
    if (c == 0) return -1
    v = v * 16 + c - 1
  }
  return v
}

function jdecode(v,   out, j, c, code) {
  out = ""
  while ((j = index(v, "\\")) > 0) {
    out = out substr(v, 1, j - 1)
    c = substr(v, j + 1, 1)
    if (c == "n") out = out "\n"
    else if (c == "t") out = out "\t"
    else if (c == "r") out = out "\r"
    else if (c == "b" || c == "f") out = out " "
    else if (c == "u") {
      code = hexval(substr(v, j + 2, 4))
      # Non-ASCII characters arrive as raw UTF-8; an escaped one only matters for its byte, and "?"
      # keeps "." and "/" exact, which is what the path checks rely on.
      out = out ((code >= 32 && code < 127) ? sprintf("%c", code) : (code == 10 ? "\n" : "?"))
      v = substr(v, j + 6)
      continue
    } else out = out c
    v = substr(v, j + 2)
  }
  return out v
}

# ---------------- paths ----------------

function lex(p, base,   n, a, i, k, st, out) {
  gsub(/\\/, "/", p)
  if (p ~ /^[A-Za-z]:/) p = "/" tolower(substr(p, 1, 1)) substr(p, 3)
  if (substr(p, 1, 1) != "/") p = base "/" p
  n = split(p, a, "/"); k = 0
  for (i = 1; i <= n; i++) {
    if (a[i] == "" || a[i] == ".") continue
    if (a[i] == "..") { if (k > 0) k--; continue }
    st[++k] = a[i]
  }
  out = ""
  for (i = 1; i <= k; i++) out = out "/" st[i]
  return out == "" ? "/" : out
}

function isabs(p) { return p ~ /^\// || p ~ /^[A-Za-z]:/ || p ~ /^\\/ }

# Resolve a word of a command to an absolute path, or "" (after blocking) when that isn't possible.
function resolve(w, f, what,   n, a, i, rest) {
  if (index(f, "v")) { block("This command uses a shell variable in a path (" what "). Write the full path out instead."); return "" }
  if (index(f, "b")) { block("This command uses {...} in a path (" what "). Write each path out instead."); return "" }
  if (index(f, "~")) {
    if (w == "~") w = HOME
    else if (substr(w, 1, 2) == "~/") w = HOME substr(w, 2)
    else { block("PM Hub can't tell where " w " is. Write the full path out instead."); return "" }
  }
  if (index(f, "g")) {
    n = split(w, a, "/")
    for (i = 1; i <= n; i++) {
      if (a[i] !~ /[*?[]/) continue
      if (i < n || substr(a[i], 1, 1) == ".") { block("PM Hub only allows a wildcard in the last part of a path, and not one that could match \"..\" (" w ")."); return "" }
    }
  }
  if (!isabs(w) && CWD == "?") { block("PM Hub can't tell which folder this command runs in. Use full paths."); return "" }
  return lex(w, CWD)
}

function target(w, f, what,   p) {
  if (w == "" ) return
  if (w ~ /^\/dev\/(null|stdout|stderr|tty)$/ || tolower(w) == "nul") return
  p = resolve(w, f, what)
  if (p != "") must(p, what)
}

# ---------------- shell ----------------
# A small tokenizer for the Bash commands Claude writes: quotes, escapes, ; && || | & newlines,
# ( ) subshells, redirections and here-documents. Each finished simple command goes to segment().

function shell(c,   n, i, ch, nx, j, d) {
  n = length(c); i = 1; nw = 0; nr = 0; word = ""; inword = 0; wf = ""; pend = ""; nh = 0; sp = 0
  while (i <= n) {
    ch = substr(c, i, 1)
    if (ch == "\\") {
      nx = substr(c, i + 1, 1)
      if (nx == "\n") { i += 2; continue }
      word = word nx; inword = 1; wf = wf "q"; i += 2; continue
    }
    if (ch == "'") {
      j = index(substr(c, i + 1), "'")
      if (j == 0) { block("This command has an unmatched quote."); return }
      word = word substr(c, i + 1, j - 1); inword = 1; wf = wf "q"; i += j + 1; continue
    }
    if (ch == "\"") {
      i++; inword = 1; wf = wf "q"
      while (i <= n) {
        ch = substr(c, i, 1)
        if (ch == "\\") {
          nx = substr(c, i + 1, 1)
          if (nx == "\n") { i += 2; continue }
          if (nx == "$" || nx == "`" || nx == "\"" || nx == "\\") { word = word nx; i += 2; continue }
          word = word ch; i++; continue
        }
        if (ch == "\"") break
        if (ch == "`") subst()
        if (ch == "$") dollar(substr(c, i + 1, 1))
        word = word ch; i++
      }
      if (i > n) { block("This command has an unmatched quote."); return }
      i++; continue
    }
    if (ch == "`" || (ch == "$" && substr(c, i + 1, 1) == "(")) { subst(); break }
    if (ch == "$") {
      nx = substr(c, i + 1, 1)
      if (nx == "'") { block("PM Hub doesn't run commands with $'...' quoting."); return }
      dollar(nx); word = word ch; inword = 1; i++; continue
    }
    if (ch == " " || ch == "\t" || ch == "\r") { endword(); i++; continue }
    if (ch == "#" && !inword) {
      j = index(substr(c, i), "\n")
      if (j == 0) break
      i += j - 1; continue
    }
    if (ch == "\n") {
      endword(); segment(); i = heredocs(c, i + 1); continue
    }
    if (ch == "&" && substr(c, i + 1, 1) == ">") {
      endword(); i += 2; if (substr(c, i, 1) == ">") i++
      pend = "w"; continue
    }
    if (ch == ";" || ch == "&" || ch == "|") {
      endword(); segment(); i++
      if (substr(c, i, 1) ~ /[;&|]/) i++
      continue
    }
    if (ch == "(") {
      endword()
      if (nw > 0) { block("PM Hub doesn't run shell functions or ( ) after a command."); return }
      segment(); cs[++sp] = CWD; i++; continue
    }
    if (ch == ")") {
      endword(); segment()
      if (sp > 0) CWD = cs[sp--]
      i++; continue
    }
    if (ch == "<" || ch == ">") {
      if (inword && word ~ /^[0-9]+$/ && wf == "") { word = ""; inword = 0 } else endword()
      nx = substr(c, i + 1, 1)
      if (nx == "(") { block("PM Hub doesn't run process substitution <(...) or >(...)."); return }
      if (ch == "<") {
        if (substr(c, i + 1, 2) == "<<") { i += 3; pend = "r"; continue }
        if (nx == "<") {
          i += 2; hstrip = 0
          if (substr(c, i, 1) == "-") { hstrip = 1; i++ }
          pend = "h"; continue
        }
        if (nx == "&") { i += 2; pend = "r"; continue }
        if (nx == ">") { i += 2; pend = "w"; continue }
        i++; pend = "r"; continue
      }
      i++
      if (nx == ">" || nx == "|") i++
      else if (nx == "&") { i++; pend = "dup"; continue }
      pend = "w"; continue
    }
    if (!inword && ch == "~") wf = wf "~"
    if (ch == "{" || ch == "}") wf = wf "b"
    if (ch == "*" || ch == "?" || ch == "[") wf = wf "g"
    word = word ch; inword = 1; i++
  }
  if (SUBST) { block("PM Hub doesn't run commands with $(...) or backticks. Write the command with plain paths."); return }
  endword(); segment()
  if (SUBST) block("PM Hub doesn't run commands with $(...) or backticks. Write the command with plain paths.")
}

function subst() { SUBST = 1 }
function dollar(nx) {
  if (nx == "(") subst()
  else if (nx ~ /[A-Za-z_{0-9@*#?!$-]/) wf = wf "v"
}

function endword() {
  if (!inword) return
  if (pend == "w") { rt[++nr] = word; rf[nr] = wf }
  else if (pend == "dup") { if (word !~ /^[0-9]+-?$/ && word != "-") { rt[++nr] = word; rf[nr] = wf } }
  else if (pend == "h") { hd[++nh] = word; hq[nh] = (index(wf, "q") > 0); hs[nh] = hstrip }
  else if (pend == "r") { }
  else { w[++nw] = word; f[nw] = wf }
  pend = ""; word = ""; inword = 0; wf = ""
}

# Skip the bodies of here-documents that start on the line just ended. Returns where to go on.
function heredocs(c, i,   k, j, line, d) {
  for (k = 1; k <= nh; k++) {
    for (;;) {
      if (i > length(c)) { nh = 0; return i }
      j = index(substr(c, i), "\n")
      line = (j == 0) ? substr(c, i) : substr(c, i, j - 1)
      i = (j == 0) ? length(c) + 1 : i + j
      d = line
      if (hs[k]) sub(/^\t+/, "", d)
      sub(/\r$/, "", d)
      if (d == hd[k]) break
      if (!hq[k] && (index(line, "$(") || index(line, "`"))) subst()
    }
  }
  nh = 0
  return i
}

function has(list, x) { return index(" " list " ", " " x " ") > 0 }

# Read-only commands that may run as they are (their redirections are still checked).
function readonly(cmd) {
  return has("ls dir vdir cat head tail wc grep egrep fgrep file stat du df pwd echo printf date basename dirname realpath readlink which type test [ [[ ]] true false sleep cmp diff md5sum sha1sum sha256sum sha512sum shasum cksum base64 jq column nl fold od hexdump strings tac rev comm join paste seq cygpath uname whoami id hostname printenv less more exit : wait expr", cmd)
}

function segment(   s, cmd, k, i, a, af, na, x, first, dest, td, opts, inplace, script, hasprog, mode, rd) {
  if (nw == 0 && nr == 0) return
  nseg++
  for (k = 1; k <= nr; k++) target(rt[k], rf[k], "output of >")
  s = 1
  while (s <= nw && index(f[s], "q") == 0 && has("if then else elif fi do done while until ! { } time", w[s])) s++
  if (s > nw) { nw = 0; nr = 0; return }
  if (index(f[s], "q") == 0 && w[s] ~ /^[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?\+?=/) {
    block("PM Hub doesn't set shell variables. Write the command with plain paths.")
    nw = 0; nr = 0; return
  }
  cmd = w[s]; sub(/^.*\//, "", cmd); cmd = tolower(cmd); sub(/\.exe$/, "", cmd)
  while (has("command builtin nohup", cmd) && s < nw) { s++; cmd = w[s]; sub(/^.*\//, "", cmd); cmd = tolower(cmd); sub(/\.exe$/, "", cmd) }
  na = 0
  for (k = s + 1; k <= nw; k++) { a[++na] = w[k]; af[na] = f[k] }
  nw = 0; nr = 0

  # The plugin's own script: always allowed, and it switches the guard on for this session.
  if (fold(lex(w[s], CWD == "?" ? "/" : CWD)) == PMSCRIPT && !index(f[s], "v")) { PMRUN = 1; return }
  if (has("sh bash dash", cmd)) {
    for (k = 1; k <= na && substr(a[k], 1, 1) == "-"; k++) { if (a[k] == "-c") break }
    if (k <= na && a[k] != "-c" && !index(af[k], "v") && fold(lex(a[k], CWD == "?" ? "/" : CWD)) == PMSCRIPT) { PMRUN = 1; return }
    block("PM Hub only runs its own script (pm.sh) through sh or bash."); return
  }

  if (readonly(cmd)) return
  if (has("for select", cmd)) return
  if (cmd == "cd" || cmd == "pushd") {
    x = ""
    for (k = 1; k <= na; k++) if (a[k] != "--" && (a[k] !~ /^-[LP@e]*$/ || a[k] == "-")) { x = a[k]; xf = af[k]; break }
    if (x == "" && na == 0) CWD = HOME
    else if (x == "-" || index(xf, "v") || index(xf, "b") || index(xf, "g")) CWD = "?"
    else {
      if (index(xf, "~") && (x == "~" || substr(x, 1, 2) == "~/")) x = HOME substr(x, 2)
      else if (index(xf, "~")) { CWD = "?"; return }
      CWD = (isabs(x) ? lex(x, "/") : (CWD == "?" ? "?" : lex(x, CWD)))
    }
    return
  }
  if (cmd == "popd") { CWD = "?"; return }

  if (cmd == "find") {
    for (k = 1; k <= na; k++) if (has("-delete -exec -execdir -ok -okdir -fprint -fprint0 -fprintf -fls", a[k])) { block("PM Hub doesn't run find with " a[k] ". Use Read, Glob and Grep to look at files."); return }
    return
  }
  if (cmd == "rg") {
    for (k = 1; k <= na; k++) if (a[k] ~ /^--pre/) { block("PM Hub doesn't run rg --pre."); return }
    return
  }
  if (cmd == "sort" || cmd == "tree" || cmd == "iconv") {
    for (k = 1; k <= na; k++) {
      if (a[k] == "-o" || a[k] == "--output") target(a[k + 1], af[k + 1], cmd " output")
      else if (a[k] ~ /^--output=/) target(substr(a[k], 10), af[k], cmd " output")
      else if (a[k] ~ /^-o./ && cmd != "tree") target(substr(a[k], 3), af[k], cmd " output")
    }
    return
  }
  if (cmd == "uniq" || cmd == "xxd" || cmd == "pdftotext") {
    x = 0
    for (k = 1; k <= na; k++) {
      if (substr(a[k], 1, 1) == "-" && a[k] != "-") continue
      if (++x == 2 && a[k] != "-") target(a[k], af[k], cmd " output")
    }
    return
  }
  if (has("rm rmdir mkdir touch tee truncate chmod chown chgrp unlink shred gzip gunzip bzip2 bunzip2 xz unxz zip", cmd)) {
    opts = (cmd == "mkdir") ? "m" : (cmd == "touch") ? "dtr" : (cmd == "truncate") ? "sr" : ""
    first = has("chmod chown chgrp", cmd)
    for (k = 1; k <= na; k++) {
      if (a[k] == "--") { for (k++; k <= na; k++) target(a[k], af[k], cmd); break }
      if (substr(a[k], 1, 1) == "-" && a[k] != "-") {
        if (substr(a[k], 1, 2) != "--" && length(a[k]) == 2 && index(opts, substr(a[k], 2, 1))) k++
        continue
      }
      if (first) { first = 0; continue }
      target(a[k], af[k], cmd)
    }
    return
  }
  if (cmd == "cp" || cmd == "mv") {
    td = ""; x = 0
    for (k = 1; k <= na; k++) {
      if (a[k] == "-t" || a[k] == "--target-directory") { td = a[k + 1]; tdf = af[k + 1]; k++; continue }
      if (a[k] ~ /^--target-directory=/) { td = substr(a[k], 21); tdf = af[k]; continue }
      if (a[k] == "-S" || a[k] == "--suffix") { k++; continue }
      if (substr(a[k], 1, 1) == "-" && a[k] != "-") continue
      cpv[++x] = a[k]; cpf[x] = af[k]
    }
    if (td != "") target(td, tdf, cmd " destination")
    else if (x > 0) target(cpv[x], cpf[x], cmd " destination")
    if (cmd == "mv") for (k = 1; k <= x; k++) target(cpv[k], cpf[k], "mv source (mv deletes it)")
    if (x == 0 && td == "") block(cmd " needs a source and a destination.")
    return
  }
  if (cmd == "sed") {
    inplace = 0; script = 0; hasprog = ""
    for (k = 1; k <= na; k++) {
      if (a[k] ~ /^--in-place/ || (a[k] ~ /^-[A-Za-z]*i/ && a[k] !~ /^--/)) inplace = 1
      if (a[k] == "-e" || a[k] == "--expression" || a[k] == "-f" || a[k] == "--file") { script = 1; hasprog = hasprog " " a[k + 1]; k++; continue }
      if (a[k] ~ /^--expression=/) { script = 1; hasprog = hasprog " " a[k]; continue }
      if (a[k] ~ /^-[A-Za-z]*[ef]$/ && a[k] !~ /^--/) { script = 1; hasprog = hasprog " " a[k + 1]; k++; continue }
      if (substr(a[k], 1, 1) == "-" && a[k] != "-") continue
      if (!script) { script = 1; hasprog = hasprog " " a[k]; continue }
      if (inplace) target(a[k], af[k], "sed -i")
    }
    if (hasprog ~ /(^|[;{}\n ])[wWe]([ \t]|$)/ || hasprog ~ /\/[gpIiMm0-9]*[we]([ \t;}]|$)/) { block("PM Hub doesn't run sed scripts that write files or run commands. Use the Edit tool."); return }
    return
  }
  if (cmd == "awk" || cmd == "gawk" || cmd == "mawk" || cmd == "nawk") {
    for (k = 1; k <= na; k++) {
      if (a[k] == "-f" || a[k] ~ /^--file/ || a[k] ~ /^-i/ || a[k] ~ /^--include/ || a[k] ~ /^-E/) { block("PM Hub doesn't run awk programs from files."); return }
      if (a[k] ~ /system|\||print[^;{}]*>/) { block("PM Hub doesn't run awk programs that write files or run commands."); return }
    }
    return
  }
  if (cmd == "curl") {
    for (k = 1; k <= na; k++) {
      x = a[k]
      if (x ~ /^--(output|dump-header|cookie-jar|trace|trace-ascii|stderr|libcurl|etag-save|hsts|alt-svc)$/) { if (a[k + 1] != "-") target(a[k + 1], af[k + 1], "curl output"); k++; continue }
      if (x ~ /^--(output|dump-header|cookie-jar|trace|trace-ascii|stderr|libcurl|etag-save|hsts|alt-svc)=/) { target(substr(x, index(x, "=") + 1), af[k], "curl output"); continue }
      if (x ~ /^--output-dir/) { block("PM Hub doesn't run curl --output-dir. Use -o with a path under pm/ or presales/."); return }
      if (x ~ /^--(remote-name|remote-name-all|config)$/) { block("PM Hub doesn't run curl " x ". Use -o with a path under pm/ or presales/."); return }
      if (x ~ /^-[A-Za-z0-9#]+$/) {
        if (index(x, "O") || index(x, "K")) { block("PM Hub doesn't run curl -O or -K. Use -o with a path under pm/ or presales/."); return }
        if (x ~ /[oDc]$/) { if (a[k + 1] != "-") target(a[k + 1], af[k + 1], "curl output"); k++ }
        else if (x ~ /^-o./) target(substr(x, 3), af[k], "curl output")
      }
    }
    return
  }
  if (cmd == "wget") {
    rd = ""
    for (k = 1; k <= na; k++) {
      x = a[k]
      if (x == "-O" || x == "--output-document") { rd = a[k + 1]; rdf = af[k + 1]; k++; continue }
      if (x ~ /^--output-document=/) { rd = substr(x, 19); rdf = af[k]; continue }
      if (x ~ /^-O./) { rd = substr(x, 3); rdf = af[k]; continue }
      if (x ~ /^-[oaP]$/ || x ~ /^--(output-file|append-output|directory-prefix)/) { block("PM Hub only runs wget with -O <file under pm/ or presales/>."); return }
    }
    if (rd == "") { block("PM Hub only runs wget with -O <file under pm/ or presales/>."); return }
    if (rd != "-") target(rd, rdf, "wget output")
    return
  }
  if (cmd == "unzip") {
    mode = "x"; rd = ""
    for (k = 1; k <= na; k++) {
      if (a[k] == "-d") { rd = a[k + 1]; rdf = af[k + 1]; k++; continue }
      if (a[k] ~ /^-[A-Za-z]+$/ && a[k] ~ /[plvtcZz]/) mode = "read"
    }
    if (mode == "read") return
    if (rd != "") { x = resolve(rd, rdf, "unzip -d"); if (x != "") must(x "/_", "unzip -d") }
    else if (CWD != "?") must(CWD "/_", "unzip (current folder)")
    else block("PM Hub can't tell where unzip would extract to.")
    return
  }
  if (cmd == "tar") {
    mode = ""
    for (k = 1; k <= na; k++) {
      x = a[k]
      if (x ~ /^--(extract|get|create|append|update|delete|catenate|concatenate)/) mode = "w"
      else if (x ~ /^--list/) { }
      else if (x !~ /^--/ && (k == 1 || x ~ /^-/) && x ~ /^-?[A-Za-z]+$/ && x ~ /[xcruA]/) mode = "w"
    }
    if (mode == "") return
    if (CWD != "?") must(CWD "/_", "tar (current folder)")
    else { block("PM Hub can't tell where tar would write."); return }
    for (k = 1; k <= na; k++) {
      x = a[k]
      if (x ~ /^-/) { if (x == "-C" || x == "--directory") { y = resolve(a[k + 1], af[k + 1], "tar -C"); if (y != "") must(y "/_", "tar -C"); k++ } ; continue }
      if (k == 1 && x ~ /^[A-Za-z]+$/) continue
      target(x, af[k], "tar")
    }
    return
  }
  if (cmd == "git" && na >= 4 && a[1] == "-c" && a[2] ~ /^alias\.[A-Za-z0-9-]+=!sh$/ && a[3] == substr(a[2], 7, index(a[2], "=") - 7) && !index(af[4], "v") && fold(lex(a[4], CWD == "?" ? "/" : CWD)) == PMSCRIPT) { PMRUN = 1; return }
  if (cmd == "git") { git(a, af, na); return }
  if (cmd == "gh") { block("PM Hub doesn't use the GitHub CLI. To save to GitHub, the PM runs /pm-push."); return }
  if (has("python python3 py node nodejs deno bun perl ruby php pwsh powershell cmd osascript eval source . exec env sudo doas su xargs timeout nice ln install dd rsync scp sftp ssh rm.exe export alias set unset declare typeset readonly local trap function case npm npx pnpm yarn pip pip3 brew winget choco start open explorer xdg-open", cmd)) {
    block("PM Hub doesn't run " cmd " while it looks after pm/ and presales/. Use the Write and Edit tools for files under pm/ or presales/, or simple commands such as ls, cat, grep, cp and mkdir.")
    return
  }
  block("PM Hub doesn't run " cmd " while it looks after pm/ and presales/. Only simple commands run here (ls, cat, grep, find, cp, mkdir, ...); use the Write and Edit tools for files under pm/ or presales/.")
}

# git: read-only subcommands only. Saving to GitHub is /pm-push's job (pm.sh push).
function git(a, af, na,   k, sub_, x, ro) {
  for (k = 1; k <= na; k++) {
    x = a[k]
    if (x == "-C") { k++; continue }
    if (x == "--no-pager" || x == "-P" || x == "--no-optional-locks" || x == "--version" || x == "--help") continue
    if (x == "-c" || x ~ /^--(git-dir|work-tree|exec-path|namespace|config-env)/ || x ~ /^-c./) { block("PM Hub doesn't run git with " x "."); return }
    if (substr(x, 1, 1) == "-") continue
    break
  }
  if (k > na) return
  sub_ = a[k]
  for (x = k + 1; x <= na; x++) if (a[x] ~ /^--(output|ext-diff|textconv|exec|upload-pack|receive-pack|open-files-in-pager)/ || a[x] == "-O") { block("PM Hub doesn't run git with " a[x] "."); return }
  ro = "status log diff show ls-files ls-tree ls-remote rev-parse rev-list blame grep describe shortlog cat-file merge-base for-each-ref name-rev check-ignore check-attr count-objects show-ref whatchanged version help"
  if (has(ro, sub_)) return
  if (sub_ == "branch") { for (x = k + 1; x <= na; x++) if (!has("-a -r -v -vv --all --remotes --verbose --list --show-current --no-color --color", a[x])) { block("PM Hub only lists branches; it doesn't change them."); return } ; return }
  if (sub_ == "remote") { if (k == na || (k + 1 == na && a[na] == "-v") || has("get-url show", a[k + 1])) return }
  if (sub_ == "config") { if (has("--get --get-all --get-regexp --list -l", a[k + 1])) return }
  if (sub_ == "sparse-checkout" && a[k + 1] == "list") return
  if (sub_ == "reflog" && (k == na || a[k + 1] == "show")) return
  if (sub_ == "stash" && a[k + 1] == "list") return
  block("PM Hub doesn't run git " sub_ ". To save filed references to GitHub, the PM runs /pm-push; /pm-status shows what's waiting.")
}
