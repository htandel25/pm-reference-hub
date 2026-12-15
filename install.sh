#!/usr/bin/env bash
# PM Hub installer for macOS.
#
# Paste this into Terminal (no admin needed):
#   curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh | bash
#
# It installs what's missing (Node.js, Git, and Git Credential Manager for the GitHub sign-in) with
# Homebrew or Apple's Command Line Tools, or as private copies inside PM Hub's own folder. It then downloads PM Hub to
# ~/Library/Application Support/PMHub, builds it, adds "PM Hub" to ~/Applications, and opens it.
# Run it again any time to update. Your chats and settings (in ~/Library/Application Support/pm-hub)
# are kept.
#
# Options (environment variables):
#   PMHUB_REF           branch to install (default: main once PM Hub is on main, else the preview branch)
#   PMHUB_DIR           install folder (default: ~/Library/Application Support/PMHub)
#   PMHUB_PORTABLE=1    always use private copies of Node.js and Git Credential Manager (never Homebrew or system ones)
#   PMHUB_NO_START=1    don't open PM Hub at the end
#   PMHUB_NO_SHORTCUTS=1  don't create ~/Applications/PM Hub.app

set -uo pipefail

REPO="htandel25/pm-reference-hub"
PREVIEW_REF="htandel25/pm-chat-app"
ROOT="${PMHUB_DIR:-$HOME/Library/Application Support/PMHub}"
TOOLS="$ROOT/tools"
TMP="$ROOT/download"
PORTABLE="${PMHUB_PORTABLE:-0}"
case "$(uname -m)" in arm64|aarch64) ARCH=arm64 ;; *) ARCH=x64 ;; esac
EXTRA_PATH=""

say() { printf '  %s\n' "$*"; }
step() { printf '\n\033[36m==> %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m  %s\n' "$*"; }
fail() {
  printf '\n\033[31mPM Hub couldn'"'"'t be installed: %s\033[0m\n' "$*"
  printf '\033[31mFix the problem above and paste the install line again. A PM Hub you already had keeps working.\033[0m\n'
  printf '\033[33mIf you have Claude Code, you can paste the PM Hub install prompt into it and it will sort this out.\033[0m\n\n'
  exit 1
}
add_path() { EXTRA_PATH="$1${EXTRA_PATH:+:$EXTRA_PATH}"; export PATH="$1:$PATH"; }
have() { command -v "$1" >/dev/null 2>&1; }
node_ok() {
  [ -n "${1:-}" ] && [ -x "$1" ] || return 1
  local v major minor
  v="$("$1" --version 2>/dev/null)" || return 1
  v="${v#v}"; major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  [ "$major" -gt 20 ] 2>/dev/null || { [ "$major" -eq 20 ] && [ "$minor" -ge 11 ]; } 2>/dev/null
}
brew_ok() { [ "$PORTABLE" != "1" ] && have brew; }
download() { say "Downloading $(basename "$1")..."; curl -fsSL --retry 3 -o "$2" "$1" || fail "Couldn't download $1. Check your internet connection."; }
# A release download link: from GitHub's API, or, when the API refuses (it allows 60 calls an hour
# per network, which shared office connections and CI runners run out of), from the release page.
latest_asset() {
  local url tag
  url="$(curl -fsSL -H 'User-Agent: pm-hub-installer' "https://api.github.com/repos/$1/releases/latest" 2>/dev/null |
    grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*"\(https[^"]*\)"/\1/' | grep -E "$2" | head -n 1)"
  if [ -z "$url" ]; then
    tag="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$1/releases/latest" 2>/dev/null | sed 's#.*/tag/##')"
    [ -n "$tag" ] && url="$(curl -fsSL "https://github.com/$1/releases/expanded_assets/$tag" 2>/dev/null |
      grep -o 'href="/[^"]*/releases/download/[^"]*"' | sed 's#href="#https://github.com#; s#"$##' | grep -E "$2" | head -n 1)"
  fi
  printf '%s\n' "$url"
}

printf '\nPM Hub installer\n'
say "Installing to $ROOT"
mkdir -p "$ROOT" "$TOOLS" "$TMP" || fail "Couldn't create $ROOT."

# --- Node.js ------------------------------------------------------
step "Checking Node.js"
NODE=""
if node_ok "$TOOLS/node/bin/node"; then NODE="$TOOLS/node/bin/node"
elif [ "$PORTABLE" != "1" ] && node_ok "$(command -v node || true)"; then NODE="$(command -v node)"
elif brew_ok; then say "Installing Node.js with Homebrew..."; brew install node >/dev/null && NODE="$(command -v node || true)"
fi
if ! node_ok "$NODE"; then
  say "Getting a private copy of Node.js for PM Hub (no admin needed)..."
  VERSION="$(curl -fsSL https://nodejs.org/dist/index.tab | awk -F'\t' 'NR>1 && $10 != "-" { print $1; exit }')"
  [ -n "$VERSION" ] || fail "Couldn't find the latest Node.js LTS version."
  download "https://nodejs.org/dist/$VERSION/node-$VERSION-darwin-$ARCH.tar.gz" "$TMP/node.tar.gz"
  rm -rf "$TOOLS/node" && mkdir -p "$TOOLS/node" && tar -xzf "$TMP/node.tar.gz" -C "$TOOLS/node" --strip-components 1 || fail "Couldn't unpack Node.js."
  NODE="$TOOLS/node/bin/node"
fi
node_ok "$NODE" || fail "Node.js couldn't be set up. Install it from https://nodejs.org (LTS), then run this again."
add_path "$(dirname "$NODE")"
NPM="$(dirname "$NODE")/npm"; [ -x "$NPM" ] || NPM="$(command -v npm)"
ok "Node.js $("$NODE" --version)"

# --- Git (comes with Apple's Command Line Tools) -----------------
step "Checking Git"
if xcode-select -p >/dev/null 2>&1 && git --version >/dev/null 2>&1; then :
elif brew_ok && brew install git >/dev/null 2>&1; then :
else
  say "macOS needs its Command Line Tools for Git. A window will appear: click Install (it takes a few minutes)."
  xcode-select --install >/dev/null 2>&1 || true
  for _ in $(seq 1 180); do xcode-select -p >/dev/null 2>&1 && git --version >/dev/null 2>&1 && break; sleep 10; done
fi
git --version >/dev/null 2>&1 || fail "Git isn't available. Finish installing the Command Line Tools (or run: xcode-select --install), then run this again."
ok "$(git --version)"

# --- Git Credential Manager (signs PM Hub in to GitHub in your browser) ---
step "Checking GitHub sign-in (Git Credential Manager)"
GCM_BIN="$(find "$TOOLS/gcm" -name git-credential-manager -type f 2>/dev/null | head -n 1)"
[ -n "$GCM_BIN" ] && add_path "$(dirname "$GCM_BIN")"
if ! git credential-manager --version >/dev/null 2>&1; then
  say "Getting a private copy of Git Credential Manager for PM Hub (no admin needed)..."
  URL="$(latest_asset git-ecosystem/git-credential-manager "gcm-osx-${ARCH}-[0-9.]+\.tar\.gz$")"
  [ -n "$URL" ] || fail "Couldn't find the Git Credential Manager download."
  download "$URL" "$TMP/gcm.tar.gz"
  rm -rf "$TOOLS/gcm" && mkdir -p "$TOOLS/gcm" && tar -xzf "$TMP/gcm.tar.gz" -C "$TOOLS/gcm" || fail "Couldn't unpack Git Credential Manager."
  GCM_BIN="$(find "$TOOLS/gcm" -name git-credential-manager -type f | head -n 1)"
  [ -n "$GCM_BIN" ] && chmod +x "$GCM_BIN" && add_path "$(dirname "$GCM_BIN")"
fi
GCM_VERSION="$(git credential-manager --version 2>/dev/null)" || fail "Git Credential Manager couldn't be set up, so PM Hub couldn't sign you in to GitHub."
ok "Git Credential Manager ${GCM_VERSION%%+*}"

# --- PM Hub -------------------------------------------------------
step "Downloading PM Hub"
REF="${PMHUB_REF:-}"
if [ -z "$REF" ]; then
  if curl -fsI "https://raw.githubusercontent.com/$REPO/main/app/package.json" >/dev/null 2>&1; then REF=main; else REF="$PREVIEW_REF"; fi
fi
say "Version: $REF"
download "https://codeload.github.com/$REPO/zip/refs/heads/$REF" "$TMP/pm-hub.zip"
rm -rf "$TMP/source" "$ROOT/app.new"
unzip -q "$TMP/pm-hub.zip" -d "$TMP/source" || fail "Couldn't unpack PM Hub."
mv "$TMP/source"/*/app "$ROOT/app.new" || fail "The PM Hub download looks incomplete."

step "Building PM Hub (this takes a few minutes the first time)"
( cd "$ROOT/app.new" && "$NPM" ci --no-audit --no-fund --loglevel=error ) || fail "Installing PM Hub's packages failed (npm ci). Check your internet connection and run this again."
( cd "$ROOT/app.new" && "$NPM" run build --silent ) || fail "Building PM Hub failed (npm run build)."
ok "Built"

step "Installing"
pkill -f "$ROOT/app/dist/server/main.js" 2>/dev/null && say "Stopped the running PM Hub." && sleep 1
rm -rf "$ROOT/app" && mv "$ROOT/app.new" "$ROOT/app" || fail "Couldn't replace the old PM Hub in $ROOT/app."
rm -rf "$TMP"

# --- Claude: only a check. If you're not signed in, PM Hub shows a "Sign in to Claude" button. ---
CLAUDE_BIN="$(find "$ROOT/app/node_modules/@anthropic-ai" -path '*claude-agent-sdk-darwin-*/claude' -type f 2>/dev/null | head -n 1)"
if [ -n "$CLAUDE_BIN" ] && "$CLAUDE_BIN" auth status 2>/dev/null | grep -q '"loggedIn": *true'; then ok "Signed in to Claude"
else printf '  \033[33m!   Not signed in to Claude yet. PM Hub shows a "Sign in to Claude" button when it opens.\033[0m\n'; fi

# --- PM Hub's commands in Claude Code (/pm-connect, /pm-status, /pm-push) ---
# Only when the claude command is installed; never stops the install. Safe to repeat.
if have claude; then
  step "Adding PM Hub to Claude Code"
  if [ "$REF" = main ]; then MARKET="$REPO"; else MARKET="https://github.com/$REPO.git#$REF"; fi
  claude plugin marketplace add "$MARKET" >/dev/null 2>&1
  claude plugin marketplace update pm-reference-hub >/dev/null 2>&1
  if claude plugin install pm-hub@pm-reference-hub >/dev/null 2>&1 && { claude plugin update pm-hub@pm-reference-hub >/dev/null 2>&1; true; }; then ok "Claude Code now has /pm-connect, /pm-status and /pm-push (start a new Claude Code chat to use them)"
  else say "Skipped: Claude Code could not add the PM Hub commands. The PM Hub app works without them."; fi
fi

# Launcher script: starts PM Hub in the background and opens it (or just opens it if it's already running).
LAUNCH="$ROOT/pm-hub.sh"
cat > "$LAUNCH" <<EOF
#!/bin/bash
# Starts PM Hub. Created by install.sh; run that again to update.
export PATH="$EXTRA_PATH:\$PATH"
cd "$ROOT/app" || exit 1
nohup "$NODE" "$ROOT/app/dist/server/main.js" --open --log "$ROOT/pmhub.log" >/dev/null 2>&1 &
EOF
chmod +x "$LAUNCH"

cat > "$ROOT/uninstall.sh" <<EOF
#!/bin/bash
# Removes PM Hub. Your chats and settings in ~/Library/Application Support/pm-hub are kept.
pkill -f "$ROOT/app/dist/server/main.js" 2>/dev/null
rm -rf "$HOME/Applications/PM Hub.app" "$ROOT"
echo "PM Hub removed. Your chats and settings are still in ~/Library/Application Support/pm-hub."
EOF
chmod +x "$ROOT/uninstall.sh"

APP="$HOME/Applications/PM Hub.app"
if [ "${PMHUB_NO_SHORTCUTS:-0}" != "1" ]; then
  rm -rf "$APP" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  cat > "$APP/Contents/MacOS/PM Hub" <<EOF
#!/bin/bash
exec "$LAUNCH"
EOF
  chmod +x "$APP/Contents/MacOS/PM Hub"
  cat > "$APP/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>PM Hub</string>
  <key>CFBundleDisplayName</key><string>PM Hub</string>
  <key>CFBundleIdentifier</key><string>com.horizontal.pmhub.launcher</string>
  <key>CFBundleExecutable</key><string>PM Hub</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF
  # Icon: build an .icns from the PNG with macOS's own tools
  ICONSET="$ROOT/icon.iconset"; rm -rf "$ICONSET"; mkdir -p "$ICONSET"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$ROOT/app/assets/icon.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null 2>&1
    sips -z $((s*2)) $((s*2)) "$ROOT/app/assets/icon.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null 2>&1
  done
  iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/icon.icns" >/dev/null 2>&1 || true
  rm -rf "$ICONSET"
  touch "$APP"
  ok "Added PM Hub to your Applications folder (~/Applications). Find it with Spotlight: PM Hub."
fi

if [ "${PMHUB_NO_START:-0}" != "1" ]; then
  step "Opening PM Hub"
  "$LAUNCH"
  UP=""
  for _ in $(seq 1 40); do
    sleep 0.75
    for port in 4823 4824 4825 4826 4827; do
      curl -fs "http://127.0.0.1:$port/api/health" 2>/dev/null | grep -q '"pm-hub"' && UP=1 && break
    done
    [ -n "$UP" ] && break
  done
  if [ -n "$UP" ]; then ok "PM Hub is open in your browser."; else say "PM Hub is starting; if your browser doesn't open, open PM Hub from Applications. Log: $ROOT/pmhub.log"; fi
fi

printf '\n\033[32mDone. Open PM Hub any time from Applications (or Spotlight: PM Hub).\033[0m\n'
printf '\033[32mTo update later, paste the same install line again.\033[0m\n\n'
