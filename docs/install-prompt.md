# PM Hub install prompt for Claude Code

PMs who already use Claude Code can paste the prompt below into it. Claude Code runs the PM Hub installer for their computer, fixes anything that goes wrong, checks their Claude sign-in, adds PM Hub's commands to Claude Code itself (`/pm-connect`, `/pm-status`, `/pm-push`, and filing by saying "file this"), and opens PM Hub. Running the same prompt again updates both.

The prompt only uses the two install lines that are also on the download page, so both routes install PM Hub the same way and in the same place. The commands come from the PM Hub plugin in this repo ([`plugin/pm-hub`](../plugin/pm-hub)); the one-line installers also add it quietly when they find the `claude` command.

---

```text
Install and open PM Hub for me. Go step by step, tell me in one short line what you're doing, and if a step fails, fix it before moving on. Only change things inside the PM Hub folder, apart from installing missing tools and creating the PM Hub shortcut.

1. Work out whether I'm on Windows or macOS.

2. Run the PM Hub installer for my computer. It installs anything missing (Node.js, and Git with Git Credential Manager for the GitHub sign-in) for my user only, downloads PM Hub, builds it, adds a "PM Hub" shortcut and opens it. The first run takes a few minutes: run it in the foreground (not in the background) with the longest timeout you can use, and wait for it to finish. If it's cut off before it finishes, run the same line again: it's safe to re-run.
   - Windows: run this in PowerShell (not cmd or bash):
     irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 | iex
   - macOS: run this in a shell:
     curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh | bash
   If that address gives "404 Not Found", PM Hub isn't on main yet: use the same line with main replaced by refs/heads/htandel25/pm-chat-app.
   Read the installer's output. If it ends with "PM Hub couldn't be installed", fix the cause it names (for example, install the missing tool yourself with winget on Windows or Homebrew on macOS) and run the same line again. A line saying I'm not signed in to Claude is only a warning.

3. Claude: run `claude auth status`. PM Hub uses my Claude subscription through the same sign-in as Claude Code. If I'm not signed in, tell me to type /login here and finish signing in, then continue. (PM Hub also has its own "Sign in to Claude" button.)

4. Add PM Hub's commands to Claude Code, so I can also file references from here (/pm-connect, /pm-status, /pm-push). The installer may have done this already; these lines are safe to repeat:
     claude plugin marketplace add htandel25/pm-reference-hub
     claude plugin marketplace update pm-reference-hub
     claude plugin install pm-hub@pm-reference-hub
   If the first line says the marketplace file isn't found, PM Hub isn't on main yet: use claude plugin marketplace add "https://github.com/htandel25/pm-reference-hub.git#htandel25/pm-chat-app" instead. Then run claude plugin list and check that pm-hub@pm-reference-hub is there and enabled. If the claude command isn't available, tell me to type the same lines here myself with /plugin in place of claude plugin.

5. Check that PM Hub is running: http://127.0.0.1:4823/api/health should answer with "pm-hub". If it doesn't, start it with the PM Hub shortcut (Windows: run wscript.exe "%LOCALAPPDATA%\PMHub\PM Hub.vbs"; macOS: open "$HOME/Applications/PM Hub.app"), wait a few seconds and check again. Then open http://127.0.0.1:4823 in my browser.

6. Finish with four short lines: where PM Hub is installed; how to open it next time (the first time I add a project, PM Hub asks me to sign in to GitHub in my browser); that in a new Claude Code chat I can type /pm-connect and my project's GitHub link, then drop in files or notes and say "file this", with /pm-status and /pm-push to check and save; and that running this prompt again updates both.
```

---

## What it does on each system

| | Windows | macOS |
|---|---|---|
| Install line | `irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 \| iex` | `curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh \| bash` |
| Missing tools | Node.js and Git (Git for Windows includes Git Credential Manager), with winget for the user only. If that isn't possible, private copies in `tools\`. No admin needed. | Node.js with Homebrew if it's there, else a private copy. Git from Apple's Command Line Tools. A private copy of Git Credential Manager in `tools/gcm`. |
| GitHub sign-in | Git Credential Manager: PM Hub opens GitHub in the browser and the PM clicks Authorize. No GitHub CLI needed (it's only used, if present, to open pull requests). | Same |
| Claude sign-in | Only checked. If it's missing, PM Hub shows a "Sign in to Claude" button in place of the chat box. | Same |
| Installed to | `%LOCALAPPDATA%\PMHub` | `~/Library/Application Support/PMHub` |
| Shortcut | "PM Hub" in the Start menu and on the desktop | "PM Hub" in `~/Applications` (Spotlight finds it) |
| Chats and settings | `%APPDATA%\pm-hub` (kept on update and uninstall) | `~/Library/Application Support/pm-hub` |
| PM Hub in Claude Code | The `pm-hub` plugin from the `pm-reference-hub` marketplace (this repo), for the user. Its commands work in any new Claude Code chat. | Same |
| Uninstall | `powershell -File "%LOCALAPPDATA%\PMHub\uninstall.ps1"`, and `claude plugin uninstall pm-hub@pm-reference-hub` for the commands | `bash ~/Library/Application\ Support/PMHub/uninstall.sh`, and the same `claude plugin uninstall` line |

Until PM Hub is merged into `main`, replace `main` in the install lines with `refs/heads/htandel25/pm-chat-app`, and add the marketplace with `claude plugin marketplace add "https://github.com/htandel25/pm-reference-hub.git#htandel25/pm-chat-app"`.
