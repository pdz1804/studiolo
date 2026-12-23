# Helper functions for smoke.ps1. Kept in a dot-sourceable file so the wait and
# failure branches can be tested with stubs without launching the app.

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
function Start-RelaunchedShell([string]$Label, [int]$SidecarSeconds = 90, [int]$HealthSeconds = 60, [int]$ShutdownSeconds = 10) {
    # The sidecar log is truncated when a sidecar starts, so remove the previous one to avoid
    # printing stale lines or matching an old SPA request when this launch never starts a sidecar.
    Remove-Item (Join-Path $dataDir "logs\desktop-sidecar.log") -ErrorAction SilentlyContinue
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
        Stop-Leftovers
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
        if (-not (Wait-Until { -not (Test-Alive $sidecarPid) } $ShutdownSeconds)) {
            Stop-Process -Id $sidecarPid -Force -ErrorAction SilentlyContinue
        }
        Stop-Leftovers
        return $null
    }
    @{ Shell = $shell; Sidecar = $script:sidecar; Port = $port }
}
function Complete-Smoke {
    if ($script:failures -gt 0) { Write-Host "SMOKE FAILED: $($script:failures) assertion(s)"; return 1 }
    Write-Host "SMOKE PASSED"
    return 0
}
