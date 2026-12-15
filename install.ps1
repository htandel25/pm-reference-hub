# PM Hub installer for Windows.
#
# Paste this into PowerShell (no admin needed):
#   irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 | iex
#
# It installs what's missing (Node.js and Git, which includes Git Credential Manager for the
# GitHub sign-in) with winget for your user only, or, if that isn't possible, as private copies
# inside PM Hub's own folder. It then downloads PM Hub to %LOCALAPPDATA%\PMHub, builds it, checks
# your Claude sign-in, adds "PM Hub" to the Start menu and desktop, and opens it.
# Run it again any time to update. Your chats and settings (in %APPDATA%\pm-hub) are kept.
#
# Options (set before running, e.g.  $env:PMHUB_REF = 'main'):
#   PMHUB_REF           branch to install (default: main once PM Hub is on main, else the preview branch)
#   PMHUB_DIR           install folder (default: %LOCALAPPDATA%\PMHub)
#   PMHUB_PORTABLE      1 = always use private copies of Node.js and Git (never winget or system ones)
#   PMHUB_NO_START      1 = don't open PM Hub at the end
#   PMHUB_NO_SHORTCUTS  1 = don't create Start menu / desktop shortcuts

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # Invoke-WebRequest is very slow with the progress bar on
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $Repo = 'htandel25/pm-reference-hub'
  $PreviewRef = 'htandel25/pm-chat-app'
  $Root = if ($env:PMHUB_DIR) { $env:PMHUB_DIR } else { Join-Path $env:LOCALAPPDATA 'PMHub' }
  $Tools = Join-Path $Root 'tools'
  $Portable = $env:PMHUB_PORTABLE -eq '1'
  $Arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
  $UserAgent = @{ 'User-Agent' = 'pm-hub-installer' }
  $script:ExtraPath = @()

  function Say($msg) { Write-Host "  $msg" }
  function Step($msg) { Write-Host ''; Write-Host "==> $msg" -ForegroundColor Cyan }
  function Ok($msg) { Write-Host "  OK  $msg" -ForegroundColor Green }
  function Fail($msg) { throw [System.Exception]::new($msg) }

  function Refresh-Path {
    # Pick up anything winget just installed (it updates the registry, not this window).
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $links = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'
    $env:Path = (@($script:ExtraPath) + @($machine, $user, $links) | Where-Object { $_ }) -join ';'
  }

  function Add-ToolPath($dir) {
    $script:ExtraPath = @($dir) + @($script:ExtraPath | Where-Object { $_ -ne $dir })
    $env:Path = "$dir;$env:Path"
  }

  function Find-Exe($name) {
    $c = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
  }

  function Node-Ok($exe) {
    if (-not $exe -or -not (Test-Path $exe)) { return $false }
    try { $v = ((& $exe --version) -join '') -replace '^v', '' } catch { return $false }
    $p = $v.Split('.')
    try { return ([int]$p[0] -gt 20) -or ([int]$p[0] -eq 20 -and [int]$p[1] -ge 11) } catch { return $false }
  }

  function Winget-Install($id, $label) {
    if ($Portable) { return $false }
    if (-not (Find-Exe 'winget')) { Say "winget isn't available, so PM Hub will use its own copy of $label."; return $false }
    Say "Installing $label with winget (for your user only)..."
    & winget install --id $id -e --scope user --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Host
    Refresh-Path
    return $true
  }

  # A release download link: from GitHub's API, or, when the API refuses (it allows 60 calls an hour
  # per network, which shared office connections run out of), from the release page.
  function Latest-Asset($repo, $pattern) {
    try {
      $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $UserAgent
      $asset = $rel.assets | Where-Object { $_.name -match $pattern } | Select-Object -First 1
      if ($asset) { return $asset.browser_download_url }
    } catch { }
    try {
      $r = Invoke-WebRequest -Uri "https://github.com/$repo/releases/latest" -UseBasicParsing -MaximumRedirection 5 -Headers $UserAgent
      $tag = ($r.BaseResponse.ResponseUri.AbsoluteUri -replace '.*/tag/', '')
      $page = (Invoke-WebRequest -Uri "https://github.com/$repo/releases/expanded_assets/$tag" -UseBasicParsing -Headers $UserAgent).Content
      foreach ($m in [regex]::Matches($page, 'href="(/[^"]*/releases/download/[^"]*)"')) {
        $link = $m.Groups[1].Value
        if (($link -split '/')[-1] -match $pattern) { return "https://github.com$link" }
      }
    } catch { }
    Fail "Couldn't find a download for $repo matching $pattern."
  }

  function Download($url, $file) {
    Say "Downloading $(Split-Path $url -Leaf)..."
    Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing -Headers $UserAgent
  }

  function Remove-Tree($path) {
    if (Test-Path $path) { cmd /c "rd /s /q `"$path`"" | Out-Null }
    if (Test-Path $path) { Remove-Item -Recurse -Force $path }
  }

  function Expand-Single($zip, $dest) {
    # Unzip into $dest, flattening a single top-level folder.
    $tmp = "$dest.unzip"
    Remove-Tree $tmp
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    $inner = @(Get-ChildItem $tmp)
    $src = if ($inner.Count -eq 1 -and $inner[0].PSIsContainer) { $inner[0].FullName } else { $tmp }
    Remove-Tree $dest
    Move-Item $src $dest
    Remove-Tree $tmp
  }

  function Stop-PmHub($appDir) {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
      Where-Object { ($_.CommandLine -and $_.CommandLine -like "*$appDir\dist\server\main.js*") -or ($_.ExecutablePath -and $_.ExecutablePath -like "$appDir\*") } |
      ForEach-Object { Say "Stopping the running PM Hub (process $($_.ProcessId))..."; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }

  try {
    Write-Host ''
    Write-Host 'PM Hub installer' -ForegroundColor White
    Say "Installing to $Root"
    New-Item -ItemType Directory -Force -Path $Root, $Tools | Out-Null
    $tmpDir = Join-Path $Root 'download'
    New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
    if (-not $Portable) { Refresh-Path }

    # --- Node.js ------------------------------------------------------
    Step 'Checking Node.js'
    $privateNode = Join-Path $Tools 'node\node.exe'
    $node = $null
    if (Node-Ok $privateNode) { $node = $privateNode }
    elseif (-not $Portable -and (Node-Ok (Find-Exe 'node'))) { $node = Find-Exe 'node' }
    elseif ((Winget-Install 'OpenJS.NodeJS.LTS' 'Node.js') -and (Node-Ok (Find-Exe 'node'))) { $node = Find-Exe 'node' }
    if (-not (Node-Ok $node)) {
      Say 'Getting a private copy of Node.js for PM Hub (no admin needed)...'
      $idx = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json'
      $lts = $idx | Where-Object { $_.lts } | Select-Object -First 1
      $zip = Join-Path $tmpDir 'node.zip'
      Download "https://nodejs.org/dist/$($lts.version)/node-$($lts.version)-win-$Arch.zip" $zip
      Expand-Single $zip (Join-Path $Tools 'node')
      $node = $privateNode
    }
    if (-not (Node-Ok $node)) { Fail "Node.js couldn't be set up. Install it from https://nodejs.org (LTS), then run this again." }
    Add-ToolPath (Split-Path $node)
    $npm = Join-Path (Split-Path $node) 'npm.cmd'
    if (-not (Test-Path $npm)) { $npm = Find-Exe 'npm.cmd' }
    Ok "Node.js $((& $node --version) -join '')"

    # --- Git ----------------------------------------------------------
    Step 'Checking Git'
    $privateGit = Join-Path $Tools 'git\cmd\git.exe'
    $git = $null
    if (Test-Path $privateGit) { $git = $privateGit }
    elseif (-not $Portable -and (Find-Exe 'git')) { $git = Find-Exe 'git' }
    elseif ((Winget-Install 'Git.Git' 'Git') -and (Find-Exe 'git')) { $git = Find-Exe 'git' }
    if (-not $git) {
      Say 'Getting a private copy of Git for PM Hub (no admin needed)...'
      $pattern = if ($Arch -eq 'arm64') { '^PortableGit-.*-arm64\.7z\.exe$' } else { '^PortableGit-.*-64-bit\.7z\.exe$' }
      $exe = Join-Path $tmpDir 'PortableGit.7z.exe'
      Download (Latest-Asset 'git-for-windows/git' $pattern) $exe
      $gitDir = Join-Path $Tools 'git'
      Remove-Tree $gitDir
      Start-Process -FilePath $exe -ArgumentList "-o`"$gitDir`"", '-y' -Wait -WindowStyle Hidden
      $git = $privateGit
    }
    if (-not (Test-Path $git)) { Fail "Git couldn't be set up. Install it from https://git-scm.com, then run this again." }
    Add-ToolPath (Split-Path $git)
    Ok ((& $git --version) -join '')

    # --- Git Credential Manager (signs PM Hub in to GitHub; it comes with Git for Windows) ---
    Step 'Checking GitHub sign-in (Git Credential Manager)'
    $privateGcm = Join-Path $Tools 'gcm\git-credential-manager.exe'
    if (Test-Path $privateGcm) { Add-ToolPath (Split-Path $privateGcm) }
    $gcm = ''
    try { $gcm = ((& $git credential-manager --version) -join '').Trim() } catch { $gcm = '' }
    if (-not $gcm) {
      Say 'Getting a private copy of Git Credential Manager for PM Hub (no admin needed)...'
      $pattern = if ($Arch -eq 'arm64') { '^gcm-win-arm64-[\d.]+\.zip$' } else { '^gcm-win-x64-[\d.]+\.zip$' }
      $zip = Join-Path $tmpDir 'gcm.zip'
      Download (Latest-Asset 'git-ecosystem/git-credential-manager' $pattern) $zip
      Expand-Single $zip (Join-Path $Tools 'gcm')
      Add-ToolPath (Split-Path $privateGcm)
      try { $gcm = ((& $git credential-manager --version) -join '').Trim() } catch { $gcm = '' }
    }
    if (-not $gcm) { Fail "Git Credential Manager couldn't be set up, so PM Hub couldn't sign you in to GitHub. Install Git from https://git-scm.com (it includes it), then run this again." }
    Ok "Git Credential Manager $($gcm -replace '\+.*$', '')"

    # --- PM Hub -------------------------------------------------------
    Step 'Downloading PM Hub'
    $ref = $env:PMHUB_REF
    if (-not $ref) {
      try {
        Invoke-WebRequest -Uri "https://raw.githubusercontent.com/$Repo/main/app/package.json" -UseBasicParsing -Method Head | Out-Null
        $ref = 'main'
      } catch { $ref = $PreviewRef }
    }
    Say "Version: $ref"
    $zip = Join-Path $tmpDir 'pm-hub.zip'
    Download "https://codeload.github.com/$Repo/zip/refs/heads/$ref" $zip
    $src = Join-Path $tmpDir 'source'
    Expand-Single $zip $src
    $stage = Join-Path $Root 'app.new'
    Remove-Tree $stage
    Move-Item (Join-Path $src 'app') $stage
    Remove-Tree $src

    Step 'Building PM Hub (this takes a few minutes the first time)'
    Push-Location $stage
    try {
      & $npm ci --no-audit --no-fund --loglevel=error
      if ($LASTEXITCODE -ne 0) { Fail "Installing PM Hub's packages failed (npm ci). Check your internet connection and run this again." }
      & $npm run build --silent
      if ($LASTEXITCODE -ne 0) { Fail 'Building PM Hub failed (npm run build).' }
    } finally { Pop-Location }
    Ok 'Built'

    Step 'Installing'
    # Stop a running PM Hub from this folder so its files can be replaced.
    $appDir = Join-Path $Root 'app'
    Stop-PmHub $appDir
    Start-Sleep -Milliseconds 500
    Remove-Tree $appDir
    Move-Item $stage $appDir
    Copy-Item (Join-Path $appDir 'assets\icon.ico') (Join-Path $Root 'PM Hub.ico') -Force
    Remove-Tree $tmpDir

    # --- Claude (PM Hub uses your Claude subscription through the Claude Code sign-in) ---
    Step 'Checking your Claude sign-in'
    # Only a check: if you're not signed in, PM Hub shows a "Sign in to Claude" button when it opens.
    $claudeExe = Get-ChildItem (Join-Path $appDir 'node_modules\@anthropic-ai') -Recurse -Filter 'claude.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    $st = $null
    if ($claudeExe) { try { $st = (& $claudeExe.FullName auth status) -join "`n" | ConvertFrom-Json } catch { $st = $null } }
    if ($st -and $st.loggedIn) { Ok 'Signed in to Claude' }
    else { Write-Host '  !   Not signed in to Claude yet. PM Hub shows a "Sign in to Claude" button when it opens.' -ForegroundColor Yellow }

    # --- PM Hub's commands in Claude Code (/pm-connect, /pm-status, /pm-push) ---
    # Only when the claude command is installed; never stops the install. Safe to repeat.
    if (Get-Command claude -ErrorAction SilentlyContinue) {
      Step 'Adding PM Hub to Claude Code'
      $market = if ($ref -eq 'main') { $Repo } else { "https://github.com/$Repo.git#$ref" }
      $added = $false
      try {
        $ErrorActionPreference = 'Continue'
        & claude plugin marketplace add $market 2>&1 | Out-Null
        & claude plugin marketplace update pm-reference-hub 2>&1 | Out-Null
        & claude plugin install pm-hub@pm-reference-hub 2>&1 | Out-Null
        $added = ($LASTEXITCODE -eq 0)
        & claude plugin update pm-hub@pm-reference-hub 2>&1 | Out-Null
      } catch { $added = $false } finally { $ErrorActionPreference = 'Stop' }
      if ($added) { Ok 'Claude Code now has /pm-connect, /pm-status and /pm-push (start a new Claude Code chat to use them)' }
      else { Say 'Skipped: Claude Code could not add the PM Hub commands. The PM Hub app works without them.' }
    }

    # Launcher: starts PM Hub without a console window and opens it in the browser
    # (or just opens it if it's already running).
    $toolPath = ($script:ExtraPath -join ';')
    $log = Join-Path $Root 'pmhub.log'
    $vbs = Join-Path $Root 'PM Hub.vbs'
    $q = '""'
    @(
      "' Starts PM Hub. Created by install.ps1; run that again to update."
      'Set sh = CreateObject("WScript.Shell")'
      'Set env = sh.Environment("Process")'
      "env(`"PATH`") = `"$toolPath;`" & env(`"PATH`")"
      "sh.CurrentDirectory = `"$appDir`""
      "sh.Run `"$q$node$q $q$appDir\dist\server\main.js$q --open --log $q$log$q`", 0, False"
    ) | Set-Content -Path $vbs -Encoding Unicode

    # Uninstaller (keeps chats and settings in %APPDATA%\pm-hub)
    $uninstallText = @'
# Removes PM Hub. Your chats, settings and project copies in %APPDATA%\pm-hub are kept.
$root = '__ROOT__'
Get-CimInstance Win32_Process | Where-Object {
  ($_.CommandLine -and $_.CommandLine -like "*$root\app\dist\server\main.js*") -or ($_.ExecutablePath -and $_.ExecutablePath -like "$root\*")
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
foreach ($dir in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))) {
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $dir 'PM Hub.lnk')
}
Set-Location $env:TEMP
Start-Sleep -Milliseconds 500
cmd /c "rd /s /q `"$root`""
Write-Host 'PM Hub removed. Your chats and settings are still in %APPDATA%\pm-hub.'
'@
    $uninstallText.Replace('__ROOT__', $Root.Replace("'", "''")) | Set-Content -Path (Join-Path $Root 'uninstall.ps1') -Encoding UTF8

    if ($env:PMHUB_NO_SHORTCUTS -ne '1') {
      $shell = New-Object -ComObject WScript.Shell
      foreach ($dir in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))) {
        $lnk = $shell.CreateShortcut((Join-Path $dir 'PM Hub.lnk'))
        $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
        $lnk.Arguments = "`"$vbs`""
        $lnk.WorkingDirectory = $Root
        $lnk.IconLocation = (Join-Path $Root 'PM Hub.ico')
        $lnk.Description = 'PM Hub: file project references into pm/ with Claude'
        $lnk.Save()
      }
      Ok 'Added "PM Hub" to the Start menu and your desktop'
    }

    if ($env:PMHUB_NO_START -ne '1') {
      Step 'Opening PM Hub'
      Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList "`"$vbs`""
      $up = $false
      for ($i = 0; $i -lt 40 -and -not $up; $i++) {
        Start-Sleep -Milliseconds 750
        foreach ($port in 4823..4827) {
          try { if ((Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2).app -eq 'pm-hub') { $up = $true; break } } catch {}
        }
      }
      if ($up) { Ok 'PM Hub is open in your browser.' }
      else { Say "PM Hub is starting; if your browser doesn't open, use the PM Hub shortcut. Log: $log" }
    }

    Write-Host ''
    Write-Host 'Done. Open PM Hub any time from the Start menu or the desktop shortcut.' -ForegroundColor Green
    Write-Host 'To update later, paste the same install line again.' -ForegroundColor Green
    Write-Host ''
  } catch {
    Write-Host ''
    Write-Host "PM Hub couldn't be installed: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Fix the problem above and paste the install line again. A PM Hub you already had keeps working.' -ForegroundColor Red
    Write-Host 'If you have Claude Code, you can paste the PM Hub install prompt into it and it will sort this out.' -ForegroundColor Yellow
    Write-Host ''
  }
}
