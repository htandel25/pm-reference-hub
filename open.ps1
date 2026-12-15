# PM Hub: open a project in Claude Code, on Windows.
#
# Paste this into PowerShell, with your project's GitHub repo (no admin needed):
#   $env:PMHUB_REPO='your-org/your-repo'; irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.ps1 | iex
#
# It downloads a light copy of the repo with only its pm/ and .claude/ folders (plus the top-level
# files), so even a repo of several GB takes seconds to minutes, or reuses the copy already on this
# computer (the PM Hub app's copies in %APPDATA%\pm-hub\projects included). Then it starts Claude Code
# in that folder. When the project has PM Hub switched on (its .claude/settings.json, see
# project-template/ in this repo), Claude Code adds the PM Hub plugin by itself once you trust the
# folder, and /pm-status, filing and /pm-push work straight away, without /pm-connect. For a project
# without that file, it adds the plugin to Claude Code for you (as PM Hub's setup does).
#
# GitHub sign-in goes through Git Credential Manager (it comes with Git): the first time, GitHub opens
# in your browser. It installs Git and Claude Code for your user if they're missing. No Node.js.
# Run the same line again any time: it reuses the copy and brings in what's new.
#
# Options (set before running, like PMHUB_REPO):
#   PMHUB_REPO      the project: your-org/your-repo, or its GitHub link (required)
#   PMHUB_BRANCH    open this branch instead of the repo's main branch (PM Hub then pushes to it)
#   PMHUB_FOLDER    where to keep the copy (default: %APPDATA%\pm-hub\projects\<org>__<repo>)
#   PMHUB_REF       which version of PM Hub's scripts to use (default: main)
#   PMHUB_NO_CLAUDE 1 = only get the copy ready; don't start Claude Code

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $Hub = 'htandel25/pm-reference-hub'
  $Ref = if ($env:PMHUB_REF) { $env:PMHUB_REF } else { 'main' }

  function Say($msg) { Write-Host "  $msg" }
  function Step($msg) { Write-Host ''; Write-Host "==> $msg" -ForegroundColor Cyan }
  function Ok($msg) { Write-Host "  OK  $msg" -ForegroundColor Green }
  function Fail($msg) { throw [System.Exception]::new($msg) }
  function Find-Exe($name) {
    $c = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
  }
  function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $extra = @((Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'), (Join-Path $HOME '.local\bin'), (Join-Path $env:LOCALAPPDATA 'PMHub\tools\git\cmd'))
    $env:Path = (@($env:Path, $machine, $user) + $extra | Where-Object { $_ }) -join ';'
  }

  try {
    Write-Host ''
    Write-Host 'PM Hub: open a project in Claude Code' -ForegroundColor White

    # --- Which project ---
    $repo = "$env:PMHUB_REPO".Trim()
    if (-not $repo) { Fail "Say which project first, like this: `$env:PMHUB_REPO='your-org/your-repo'; irm https://raw.githubusercontent.com/$Hub/main/open.ps1 | iex" }
    $slug = $repo -replace '^git@github\.com:', '' -replace '^https?://(www\.)?github\.com/', '' -replace '^github\.com/', '' -replace '[?#].*$', '' -replace '\.git/?$', '' -replace '/+$', ''
    $parts = $slug -split '/'
    if ($parts.Count -lt 2 -or $parts[0] -notmatch '^[A-Za-z0-9-]+$' -or $parts[1] -notmatch '^[A-Za-z0-9._-]+$') { Fail "$repo doesn't look like a GitHub repo. Use your-org/your-repo or its GitHub link." }
    $slug = "$($parts[0])/$($parts[1])"
    Say "Project: $slug$(if ($env:PMHUB_BRANCH) { " (branch $env:PMHUB_BRANCH)" })"
    Refresh-Path

    # --- Git, with Git Credential Manager for the GitHub sign-in ---
    Step 'Checking Git'
    $git = Find-Exe 'git'
    if (-not $git -and (Find-Exe 'winget')) {
      Say 'Installing Git with winget (for your user only)...'
      & winget install --id Git.Git -e --scope user --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Host
      Refresh-Path
      $git = Find-Exe 'git'
    }
    if (-not $git) { Fail 'Git is needed. Install it from https://git-scm.com (it includes Git Credential Manager), then paste the line again.' }
    $gcm = ''
    try { $gcm = ((& $git credential-manager --version 2>$null) -join '').Trim() } catch { $gcm = '' }
    if ($gcm) { Ok "$((& $git --version) -join ''), Git Credential Manager $($gcm -replace '\+.*$', '')" }
    else { Say "Git Credential Manager isn't installed, so GitHub sign-in uses your own git setup. Installing Git from https://git-scm.com adds it." }

    # --- Claude Code (the native installer: no Node.js) ---
    Step 'Checking Claude Code'
    $claude = Find-Exe 'claude'
    if (-not $claude -and $env:PMHUB_NO_CLAUDE -ne '1') {
      Say 'Installing Claude Code (for your user only)...'
      & ([scriptblock]::Create((Invoke-RestMethod -Uri 'https://claude.ai/install.ps1'))) | Out-Host
      Refresh-Path
      $claude = Find-Exe 'claude'
      if (-not $claude) { Fail 'Claude Code could not be installed. See https://code.claude.com/docs/en/setup, then paste the line again.' }
    }
    if ($claude) { Ok ((& $claude --version) -join '') }

    # --- The light copy (PM Hub's own script, the same one /pm-connect runs) ---
    Step 'Getting the project'
    $scripts = Join-Path $env:LOCALAPPDATA 'PMHub\open'
    New-Item -ItemType Directory -Force -Path $scripts | Out-Null
    foreach ($f in 'pm.sh', 'lib.sh') {
      Invoke-WebRequest -Uri "https://raw.githubusercontent.com/$Hub/$Ref/plugin/pm-hub/scripts/$f" -OutFile (Join-Path $scripts $f) -UseBasicParsing -Headers @{ 'User-Agent' = 'pm-hub-open' }
    }
    $gitArgs = @('-c', 'alias.pmhub=!sh', 'pmhub', ((Join-Path $scripts 'pm.sh') -replace '\\', '/'), 'connect', "https://github.com/$slug")
    if ($env:PMHUB_BRANCH) { $gitArgs += @('--branch', $env:PMHUB_BRANCH) }
    if ($env:PMHUB_FOLDER) { $gitArgs += @('--folder', ($env:PMHUB_FOLDER -replace '\\', '/')) }
    $dir = $null
    $ErrorActionPreference = 'Continue'
    Set-Location $HOME # never inside another repo: git would hand that repo to the script
    & $git @gitArgs 2>&1 | ForEach-Object {
      $line = "$_"
      if ($line -match '^PROJECT_DIR=(.+)$') { $dir = $Matches[1] }
      elseif ($line -notmatch '^REPO=' -and $line -ne '') { Say $line }
    }
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0 -or -not $dir) { Fail 'The project could not be opened (see above).' }
    $dir = $dir -replace '/', '\'
    Ok "Your copy: $dir"

    if ($env:PMHUB_NO_CLAUDE -eq '1') { Write-Host ''; return }

    # A project without PM Hub in its settings: add the plugin to Claude Code (safe to repeat).
    $settings = Join-Path $dir '.claude\settings.json'
    $switchedOn = (Test-Path $settings) -and ((Get-Content -Raw $settings) -match '"pm-hub@pm-reference-hub"\s*:\s*true')
    if (-not $switchedOn) {
      Step 'Adding PM Hub to Claude Code'
      $ErrorActionPreference = 'Continue'
      & $claude plugin marketplace add $Hub 2>&1 | Out-Null
      & $claude plugin marketplace update pm-reference-hub 2>&1 | Out-Null
      & $claude plugin install pm-hub@pm-reference-hub 2>&1 | Out-Null
      $added = ($LASTEXITCODE -eq 0)
      & $claude plugin update pm-hub@pm-reference-hub 2>&1 | Out-Null
      $ErrorActionPreference = 'Stop'
      if ($added) { Ok 'PM Hub is in Claude Code (/pm-status, /pm-push, "file this")' }
      else { Say 'Claude Code could not add PM Hub just now. Run PM Hub''s setup, then paste this line again.' }
    }

    # --- Open Claude Code there ---
    Step 'Opening Claude Code'
    Say 'The first time, Claude Code asks whether you trust this folder: choose Yes.'
    Say 'PM Hub then comes by itself. If /pm-status says unknown command, type /reload-plugins.'
    Say 'Then type /pm-status, or drop in a file and say "file this". /pm-push saves to GitHub.'
    Say "Prefer the Claude desktop app? Open its Code tab and choose this folder: $dir"
    Write-Host ''
    Set-Location $dir
    & $claude
  } catch {
    Write-Host ''
    Write-Host "PM Hub couldn't open the project: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host ''
  }
}
