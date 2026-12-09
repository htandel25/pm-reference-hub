# PM Hub install prompt for Claude Code

PMs who already use Claude Code can paste the prompt below into it. Claude Code runs the PM Hub installer for their computer, fixes anything that goes wrong, checks their GitHub and Claude sign-ins, and opens PM Hub. Running the same prompt again updates PM Hub.

The prompt only uses the two install lines that are also on the download page, so both routes install PM Hub the same way and in the same place.

---

```text
Install and open PM Hub for me. Go step by step, tell me in one short line what you're doing, and if a step fails, fix it before moving on. Only change things inside the PM Hub folder, apart from installing missing tools and creating the PM Hub shortcut.

1. Work out whether I'm on Windows or macOS.

2. Run the PM Hub installer for my computer. It installs anything missing (Node.js, Git, GitHub CLI) for my user only, downloads PM Hub, builds it, adds a "PM Hub" shortcut and opens it. The first run takes a few minutes, so allow up to 15 minutes and don't stop it early.
   - Windows: run this in PowerShell (not cmd or bash):
     irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 | iex
   - macOS: run this in a shell:
     curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh | bash
   If that address gives "404 Not Found", PM Hub isn't on main yet: use the same line with main replaced by refs/heads/htandel25/pm-chat-app.
   Read the installer's output. If it ends with "PM Hub couldn't be installed", fix the cause it names (for example, install the missing tool yourself with winget on Windows or Homebrew on macOS) and run the same line again.

3. GitHub: run `gh auth status`. If I'm not signed in, run `gh auth login --web --hostname github.com --git-protocol https`, show me the one-time code it prints, and wait while I approve it in the browser. Then run `gh auth setup-git`. If gh isn't found, it's in %LOCALAPPDATA%\PMHub\tools\gh\bin (Windows) or ~/Library/Application Support/PMHub/tools/gh/bin (macOS).

4. Claude: run `claude auth status`. PM Hub uses my Claude subscription through this sign-in. If I'm not signed in, tell me to type /login here and finish signing in, then continue.

5. Check that PM Hub is running: http://127.0.0.1:4823/api/health should answer with "pm-hub". If it doesn't, start it with the PM Hub shortcut (Windows: run wscript.exe "%LOCALAPPDATA%\PMHub\PM Hub.vbs"; macOS: open "$HOME/Applications/PM Hub.app"), wait a few seconds and check again. Then open http://127.0.0.1:4823 in my browser.

6. Finish with three short lines: where PM Hub is installed, how to open it next time, and that running this prompt again updates it.
```

---

## What it does on each system

| | Windows | macOS |
|---|---|---|
| Install line | `irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 \| iex` | `curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh \| bash` |
| Missing tools | winget, for the user only. If that isn't possible, private copies in `tools\`. No admin needed. | Homebrew if it's there. Otherwise private copies in `tools/`, plus Apple's Command Line Tools for Git. |
| Installed to | `%LOCALAPPDATA%\PMHub` | `~/Library/Application Support/PMHub` |
| Shortcut | "PM Hub" in the Start menu and on the desktop | "PM Hub" in `~/Applications` (Spotlight finds it) |
| Chats and settings | `%APPDATA%\pm-hub` (kept on update and uninstall) | `~/Library/Application Support/pm-hub` |
| Uninstall | `powershell -File "%LOCALAPPDATA%\PMHub\uninstall.ps1"` | `bash ~/Library/Application\ Support/PMHub/uninstall.sh` |

Until PM Hub is merged into `main`, replace `main` in the install lines with `refs/heads/htandel25/pm-chat-app`.
