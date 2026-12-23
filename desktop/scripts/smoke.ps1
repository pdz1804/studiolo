<#
Smoke test of the built desktop app against real processes. It silently installs the NSIS
installer into a throwaway folder (with a space and a non-ASCII letter in the path), points the
app at a throwaway data directory, and checks:

  1. launch: the sidecar is the shell's child, /api/health answers through it, the session token
     works, the index page carries the CSP header and the SPA loads in WebView2; `studiolo doctor`
     finds the bundled data files (system agents and skills, page and file readers, time zones), the
     Librarian is listed and a chat opens
  2. double launch: a second launch starts no second backend
  3. shell close: the sidecar exits and cleaned up after itself (token file removed)
  4. forced kill of the shell: the sidecar dies with it (Job Object)
  5. backend crash: killing the sidecar makes the shell exit
  6. stale sidecar: a tampered file, and a wrong revision, are refused and nothing is started
  7. update: installing over the install removes files only the old version had, and it starts
  8. uninstall

Usage: pwsh desktop/scripts/smoke.ps1 [-Installer path\to\Studiolo_x_setup.exe]
Exit code 0 only if every assertion passed.
#>
[CmdletBinding()]
param([string]$Installer)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
if (-not $Installer) {
    $Installer = (Get-ChildItem "$Root\desktop\src-tauri\target\release\bundle\nsis\*-setup.exe" |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $Installer -or -not (Test-Path $Installer)) { throw "no installer found; run pnpm desktop:build" }

# The installer is per user, so a test install shares the uninstall entry, the shortcuts and the
# remembered install folder with a real one, and the test's own uninstall would remove them.
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Studiolo"
if (Test-Path $uninstallKey) {
    throw "Studiolo is installed for this user in $((Get-ItemProperty $uninstallKey).InstallLocation). Run the smoke test as a user without it."
}
$rememberedDirKey = "HKCU:\Software\studiolo\Studiolo"

$work = Join-Path ([IO.Path]::GetTempPath()) "studiolo smoke Ünï $(Get-Random)"
$installDir = Join-Path $work "app"
$dataDir = Join-Path $work "data"
New-Item -ItemType Directory -Force $work, $dataDir | Out-Null
$env:STUDIOLO_HOME = $dataDir
Remove-Item Env:STUDIOLO_SIDECAR_EXE -ErrorAction SilentlyContinue

$script:failures = 0
function Assert([bool]$Condition, [string]$Message) {
    if ($Condition) { Write-Host "PASS  $Message" } else { Write-Host "FAIL  $Message"; $script:failures++ }
}
function Wait-Until([scriptblock]$Test, [int]$Seconds, [int]$PollMs = 200) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (& $Test) { return $true }
        Start-Sleep -Milliseconds $PollMs
    }
    return $false
}
function Get-Sidecars([int]$ShellPid) {
    @(Get-CimInstance Win32_Process -Filter "Name='studiolo.exe' AND ParentProcessId=$ShellPid")
}
function Get-AllSidecars {
    # Sidecars are told apart by their flag, not by path: the temp path has a short 8.3 form.
    @(Get-CimInstance Win32_Process -Filter "Name='studiolo.exe'" | Where-Object { $_.CommandLine -match '--desktop' })
}
function Test-Alive([int]$ProcessId) { [bool](Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) }
function Start-Shell([string]$Exe) { Start-Process -FilePath $Exe -PassThru }
function Get-Port($Sidecar) { [int]([regex]::Match($Sidecar.CommandLine, '--port (\d+)').Groups[1].Value) }
function Invoke-Api([int]$Port, [string]$Path, [hashtable]$Headers = @{}, [string]$Method = "GET", [string]$Body = $null) {
    $args = @{ Uri = "http://127.0.0.1:$Port$Path"; Headers = $Headers; Method = $Method; UseBasicParsing = $true; TimeoutSec = 5 }
    if ($Body) { $args.Body = $Body; $args.ContentType = "application/json" }
    Invoke-WebRequest @args
}
function Stop-Leftovers {
    Get-AllSidecars | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-Process studiolo-desktop -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
function Read-ShellLog { $p = Join-Path $dataDir "logs\desktop-shell.log"; if (Test-Path $p) { Get-Content $p -Raw } else { "" } }
function Show-Logs([string]$Message) {
    Write-Host "INFO  $Message"
    Write-Host "INFO  shell log:"
    $shellLog = Read-ShellLog
    if ($shellLog) { Write-Host $shellLog.TrimEnd() } else { Write-Host "(missing or empty)" }
    $sidecarLog = Join-Path $dataDir "logs\desktop-sidecar.log"
    Write-Host "INFO  sidecar log (last 80 lines):"
    if (Test-Path $sidecarLog) { Get-Content $sidecarLog -Tail 80 | ForEach-Object { Write-Host $_ } } else { Write-Host "(missing)" }
}
function Start-RelauchedShell([string]$Label, [int]$SidecarSeconds = 90, [int]$HealthSeconds = 60) {
    $shell = Start-Shell $shellExe.FullName
    $script:sidecar = $null
    $settled = Wait-Until {
        $script:sidecar = (Get-Sidecars $shell.Id | Select-Object -First 1)
        $null -ne $script:sidecar -or -not (Test-Alive $shell.Id)
    } $SidecarSeconds
    $found = $settled -and $null -ne $script:sidecar
    Assert $found "${Label}: sidecar started as a child of the shell (${SidecarSeconds}s)"
    if (-not $found) {
        $why = if (Test-Alive $shell.Id) { "no sidecar appeared" } else { "the shell exited first" }
        Show-Logs "${Label}: $why within ${SidecarSeconds}s"
        Stop-Process -Id $shell.Id -Force -ErrorAction SilentlyContinue
        [void]$shell.WaitForExit(10000)
        return $null
    }
    $port = Get-Port $script:sidecar
    $ready = Wait-Until { try { (Invoke-Api $port "/api/health").StatusCode -eq 200 } catch { $false } } $HealthSeconds
    Assert $ready "${Label}: /api/health answers through the sidecar on port $port (${HealthSeconds}s)"
    if (-not $ready) {
        Show-Logs "${Label}: backend did not answer /api/health within ${HealthSeconds}s"
        $sidecarPid = $script:sidecar.ProcessId
        Stop-Process -Id $shell.Id -Force -ErrorAction SilentlyContinue
        [void]$shell.WaitForExit(10000)
        [void](Wait-Until { -not (Test-Alive $sidecarPid) } 10)
        return $null
    }
    @{ Shell = $shell; Sidecar = $script:sidecar; Port = $port }
}

try {
    # --- install -----------------------------------------------------------------------------
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $install = Start-Process -FilePath $Installer -ArgumentList "/S", "/D=$installDir" -PassThru -Wait
    Assert ($install.ExitCode -eq 0) ("silent install into a spaced, non-ASCII path ({0:n1}s)" -f $watch.Elapsed.TotalSeconds)
    $shellExe = Get-ChildItem $installDir -Filter *.exe | Where-Object { $_.Name -notmatch 'uninstall' } | Select-Object -First 1
    Assert ($null -ne $shellExe) "installed shell exe present: $($shellExe.Name)"
    $sidecarExe = Get-ChildItem $installDir -Recurse -Filter studiolo.exe | Select-Object -First 1
    Assert ($null -ne $sidecarExe) "bundled sidecar present"
    $sizeMb = [math]::Round((Get-ChildItem $installDir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
    Write-Host "INFO  installed size $sizeMb MB; installer $([math]::Round((Get-Item $Installer).Length / 1MB, 1)) MB"

    # --- 1. launch ---------------------------------------------------------------------------
    $watch.Restart()
    $shell = Start-Shell $shellExe.FullName
    $sidecar = $null
    $found = Wait-Until { $script:sidecar = (Get-Sidecars $shell.Id | Select-Object -First 1); $null -ne $script:sidecar } 30
    Assert $found "sidecar started as a child of the shell"
    $port = Get-Port $sidecar
    $ready = Wait-Until { try { (Invoke-Api $port "/api/health").StatusCode -eq 200 } catch { $false } } 60
    Assert $ready ("/api/health answers through the sidecar on port $port ({0:n1}s after launch)" -f $watch.Elapsed.TotalSeconds)
    $health = (Invoke-Api $port "/api/health").Content | ConvertFrom-Json
    Assert ($health.status -eq "ok" -and $health.version -match '^\d+\.\d+\.\d+') "health reports version $($health.version)"
    $tokenFile = Join-Path $dataDir "session.token"
    $tokenReady = Wait-Until { Test-Path $tokenFile } 10
    $token = if ($tokenReady) { (Get-Content $tokenFile -Raw).Trim() } else { "" }
    $authed = $false
    if ($token) {
        try {
            $authed = (Invoke-Api $port "/api/actions/library.tags.list" @{ Authorization = "Bearer $token" } "POST" "{}").StatusCode -eq 200
        } catch { $authed = $false }
    }
    Assert $authed "session token authenticates an API call"
    $unauth = try { (Invoke-Api $port "/api/actions/library.tags.list" @{} "POST" "{}").StatusCode } catch { [int]$_.Exception.Response.StatusCode }
    Assert ($unauth -eq 401) "the API refuses a call without the token (401)"
    # The SPA's live event stream authenticates with the session cookie. The stream never ends, so
    # curl stops it after 2 s; the status code is still reported.
    $eventsWithCookie = & curl.exe -s -o NUL -w "%{http_code}" --max-time 2 -H "Cookie: studiolo_session=$token" "http://127.0.0.1:$port/api/events"
    $eventsWithout = & curl.exe -s -o NUL -w "%{http_code}" --max-time 2 "http://127.0.0.1:$port/api/events"
    Assert ($eventsWithCookie -eq "200" -and $eventsWithout -eq "401") "/api/events opens with the session cookie (200) and not without it (401)"
    $index = Invoke-Api $port "/"
    Assert (($index.Headers["Content-Security-Policy"] -join " ") -match "script-src 'self'") "index page carries the restrictive CSP header"
    $spaLoaded = Wait-Until {
        $log = Join-Path $dataDir "logs\desktop-sidecar.log"
        (Test-Path $log) -and ((Get-Content $log -Raw) -match 'GET /assets/\S+\.js HTTP/1\.1" 200')
    } 30
    Assert $spaLoaded "WebView2 loaded the SPA bundle from the sidecar origin (asset request logged)"
    $webview = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'dev.studiolo.app' })
    Assert ($webview.Count -gt 0) "WebView2 host processes belong to the app"
    # Data files the features read at run time are only there if the build bundled them.
    $doctorOut = & $sidecarExe.FullName doctor 2>&1 | Out-String
    Assert ($LASTEXITCODE -eq 0) "studiolo doctor passes on the bundled sidecar"
    foreach ($check in "system agents", "system skills", "page reader", "file reader", "time zones") {
        Assert ($doctorOut -match "\[  ok\] ${check}:") "doctor: $check ok"
    }
    $agents = (Invoke-Api $port "/api/actions/agents.list" @{ Authorization = "Bearer $token" } "POST" "{}").Content | ConvertFrom-Json
    Assert (@($agents.agents | Where-Object { $_.tier -eq "system" -and $_.id -eq "librarian" }).Count -eq 1) "the system Librarian agent is listed"
    $thread = try { (Invoke-Api $port "/api/actions/chat.threads.create" @{ Authorization = "Bearer $token" } "POST" "{}").StatusCode } catch { [int]$_.Exception.Response.StatusCode }
    Assert ($thread -eq 200) "a new chat opens (chat.threads.create 200)"

    # --- 2. double launch --------------------------------------------------------------------
    $second = Start-Shell $shellExe.FullName
    $secondGone = Wait-Until { -not (Test-Alive $second.Id) } 20
    Assert $secondGone "second launch exits instead of opening another window"
    Assert ((Get-AllSidecars).Count -eq 1) "still exactly one backend after the double launch"
    Assert (Test-Alive $shell.Id) "the first shell is untouched"

    # --- 3. shell close ----------------------------------------------------------------------
    $sidecarPid = $sidecar.ProcessId
    $shell.Refresh()
    [void]$shell.CloseMainWindow()
    $shellGone = Wait-Until { -not (Test-Alive $shell.Id) } 20
    Assert $shellGone "closing the window exits the shell"
    $sidecarGone = Wait-Until { -not (Test-Alive $sidecarPid) } 10
    Assert $sidecarGone "sidecar PID $sidecarPid is gone after the shell closed"
    Assert (-not (Test-Path $tokenFile)) "sidecar shut down gracefully (session token removed)"

    # --- 4. forced kill of the shell ---------------------------------------------------------
    $run = Start-RelauchedShell "relaunch after shell close"
    if ($run) {
        $sidecarPid = $run.Sidecar.ProcessId
        Stop-Process -Id $run.Shell.Id -Force
        [void]$run.Shell.WaitForExit(10000)  # the next launch must not race the dying process's mutex
        $sidecarGone = Wait-Until { -not (Test-Alive $sidecarPid) } 10
        Assert $sidecarGone "after a forced kill of the shell, sidecar PID $sidecarPid dies too (Job Object)"
    }

    # --- 5. backend crash --------------------------------------------------------------------
    $run = Start-RelauchedShell "relaunch after forced kill"
    if ($run) {
        $shell = $run.Shell
        $sidecar = $run.Sidecar
        # Kill only once the window has loaded the SPA: that is after the shell finished starting and
        # began watching the server. A server that dies during startup is a startup error instead
        # (the shell stays up and shows it), which the stale-sidecar cases below cover.
        $spaLoaded = Wait-Until {
                $log = Join-Path $dataDir "logs\desktop-sidecar.log"
                (Test-Path $log) -and ((Get-Content $log -Raw) -match 'GET /assets/\S+\.js HTTP/1\.1" 200')
            } 30
        Assert $spaLoaded "the relaunched shell loaded the SPA before the crash check"
        if (-not $spaLoaded) { Show-Logs "relaunch after forced kill: the SPA did not load within 30s" }
        Stop-Process -Id $sidecar.ProcessId -Force
        $shellGone = Wait-Until { -not (Test-Alive $shell.Id) } 15
        Assert $shellGone "when the backend crashes the shell exits"
        if (-not $shellGone) { Stop-Process -Id $shell.Id -Force -ErrorAction SilentlyContinue; [void]$shell.WaitForExit(10000) }
        Assert ((Read-ShellLog) -match "exited unexpectedly") "the crash was logged"
    }

    # --- 6. stale sidecar --------------------------------------------------------------------
    foreach ($case in @(
            @{ Name = "tampered file"; Expect = "was changed"; Mutate = {
                    param($tree) Add-Content (Join-Path $tree "_internal\frontend_dist\index.html") "<!-- stale -->" } },
            @{ Name = "wrong revision"; Expect = "revision"; Mutate = {
                    param($tree)
                    $p = Join-Path $tree "sidecar-manifest.json"
                    (Get-Content $p -Raw) -replace '"revision":\s*"[^"]+"', '"revision": "000000000000"' | Set-Content $p -Encoding utf8NoBOM } })) {
        $copy = Join-Path $work ("stale " + ($case.Name -replace ' ', '-'))
        Copy-Item (Split-Path $sidecarExe.FullName) $copy -Recurse
        & $case.Mutate $copy
        Remove-Item (Join-Path $dataDir "logs\desktop-shell.log") -ErrorAction SilentlyContinue
        $env:STUDIOLO_SIDECAR_EXE = Join-Path $copy "studiolo.exe"
        $shell = Start-Shell $shellExe.FullName
        $logged = Wait-Until { (Read-ShellLog) -match $case.Expect } 30
        Start-Sleep -Seconds 2
        Assert $logged "stale sidecar ($($case.Name)) refused with a clear message"
        Assert ((Get-AllSidecars).Count -eq 0) "stale sidecar ($($case.Name)): no backend process was started"
        Assert (Test-Alive $shell.Id) "stale sidecar ($($case.Name)): the shell stays up showing the error"
        Stop-Process -Id $shell.Id -Force -ErrorAction SilentlyContinue
        [void]$shell.WaitForExit(10000)
        Remove-Item Env:STUDIOLO_SIDECAR_EXE
    }

    # --- 7. update over an existing install --------------------------------------------------
    # An update installs over the previous version. A file only that version had (an old hashed
    # asset) must not survive, or the manifest check refuses the folder and the app never starts.
    $leftover = Join-Path $sidecarExe.DirectoryName "_internal\frontend_dist\assets\from-the-previous-version.js"
    Set-Content $leftover "old"
    $update = Start-Process -FilePath $Installer -ArgumentList "/S", "/D=$installDir" -PassThru -Wait
    Assert ($update.ExitCode -eq 0) "installing over the existing install (an update) succeeds"
    Assert (-not (Test-Path $leftover)) "the update leaves no file from the previous version"
    $shell = Start-Shell $shellExe.FullName
    $sidecar = $null
    $found = Wait-Until { $script:sidecar = (Get-Sidecars $shell.Id | Select-Object -First 1); $null -ne $script:sidecar } 30
    $updatedUp = $found -and (Wait-Until { try { (Invoke-Api (Get-Port $sidecar) "/api/health").StatusCode -eq 200 } catch { $false } } 60)
    Assert $updatedUp "the app starts after the update"
    Stop-Process -Id $shell.Id -Force -ErrorAction SilentlyContinue
    [void]$shell.WaitForExit(10000)
    Stop-Leftovers

    # --- 8. uninstall ------------------------------------------------------------------------
    $uninstaller = Get-ChildItem $installDir -Filter "uninstall*.exe" | Select-Object -First 1
    if ($uninstaller) {
        Start-Process -FilePath $uninstaller.FullName -ArgumentList "/S" -Wait | Out-Null
        $removed = Wait-Until { -not (Test-Path $shellExe.FullName) } 30
        Assert $removed "uninstall removes the app"
    } else {
        Assert $false "uninstaller present"
    }
}
finally {
    Stop-Leftovers
    Remove-Item Env:STUDIOLO_HOME, Env:STUDIOLO_SIDECAR_EXE -ErrorAction SilentlyContinue
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    # A silent uninstall keeps the remembered install folder, and the next real install would reuse
    # the deleted throwaway folder.
    if ((Test-Path $rememberedDirKey) -and ((Get-Item $rememberedDirKey).GetValue("") -like "$work*")) {
        Remove-Item $rememberedDirKey -Force
    }
}

if ($script:failures -gt 0) { Write-Host "SMOKE FAILED: $($script:failures) assertion(s)"; exit 1 }
Write-Host "SMOKE PASSED"
