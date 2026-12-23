# Stub tests for smoke-helpers.ps1. No real process is started or stopped.
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "smoke-helpers.ps1")

$dataDir = Join-Path ([IO.Path]::GetTempPath()) "studiolo-smoke-test"
$shellExe = [pscustomobject]@{ FullName = "stub-shell.exe" }
$script:testFailures = 0
function Check([bool]$Condition, [string]$Message) {
    if ($Condition) { Write-Host "PASS  $Message" } else { Write-Host "FAIL  $Message"; $script:testFailures++ }
}
function New-FakeShell([int]$Id) {
    $shell = [pscustomobject]@{ Id = $Id }
    $shell | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($Milliseconds) return $true }
    $shell
}
function Reset-Stub {
    $script:failures = 0
    $script:fakeShellId = 4242
    $script:sidecarPid = 5555
    $script:shellAlive = $true
    $script:sidecarAlive = $false
    $script:spawnSidecar = $false
    $script:healthOk = $true
    $script:killed = @()
    $script:leftoversStopped = $false
    $script:logCalls = @()
}
function Show-Logs([string]$Message) { $script:logCalls += $Message }
function Stop-Leftovers { $script:leftoversStopped = $true }
function Start-Shell([string]$Exe) { $script:shellAlive = $true; New-FakeShell $script:fakeShellId }
function Get-Sidecars([int]$ShellPid) {
    if (-not $script:spawnSidecar) { return @() }
    [pscustomobject]@{ ProcessId = $script:sidecarPid; CommandLine = "--desktop --port 4567" }
}
function Test-Alive([int]$ProcessId) {
    if ($ProcessId -eq $script:sidecarPid) { return $script:sidecarAlive }
    if ($ProcessId -eq $script:fakeShellId) { return $script:shellAlive }
    return $false
}
function Invoke-Api([int]$Port, [string]$Path, [hashtable]$Headers = @{}, [string]$Method = "GET", [string]$Body = $null) {
    if (-not $script:healthOk) { throw "health never answers" }
    [pscustomobject]@{ StatusCode = 200 }
}
function Stop-Process {
    [CmdletBinding()]
    param([int]$Id, [switch]$Force)
    $script:killed += $Id
    if ($Id -eq $script:fakeShellId) { $script:shellAlive = $false }
    if ($Id -eq $script:sidecarPid) { $script:sidecarAlive = $false }
}

Reset-Stub
$script:spawnSidecar = $true
$script:sidecarAlive = $true
$run = Start-RelaunchedShell "healthy relaunch" -SidecarSeconds 1 -HealthSeconds 1
Check ($null -ne $run) "healthy relaunch returns the shell, sidecar and port"
Check ($run.Port -eq 4567) "healthy relaunch reports the sidecar port"
Check ($script:failures -eq 0) "healthy relaunch counts no failures"

Reset-Stub
$run = Start-RelaunchedShell "no sidecar" -SidecarSeconds 0 -HealthSeconds 0
Check ($null -eq $run) "no sidecar: helper returns null"
Check ($script:failures -eq 1) "no sidecar: failure is counted"
Check (-not $script:shellAlive) "no sidecar: leftover shell is stopped"
Check ($script:leftoversStopped) "no sidecar: leftovers are cleared before the next check"
Check ([bool]($script:logCalls -match "no sidecar")) "no sidecar: logs are printed"
Check ((Complete-Smoke) -eq 1) "no sidecar: smoke exits non-zero"

Reset-Stub
$script:spawnSidecar = $true
$script:sidecarAlive = $true
$script:healthOk = $false
$run = Start-RelaunchedShell "unhealthy relaunch" -SidecarSeconds 1 -HealthSeconds 1 -ShutdownSeconds 0
Check ($null -eq $run) "health failure: helper returns null"
Check ($script:failures -eq 1) "health failure: failure is counted"
Check (-not $script:shellAlive) "health failure: shell is stopped"
Check (-not $script:sidecarAlive) "health failure: surviving sidecar is force-stopped"
Check ($script:killed -contains $script:sidecarPid) "health failure: force-stop targets the sidecar"
Check ($script:leftoversStopped) "health failure: leftovers are cleared before the next check"
Check ([bool]($script:logCalls -match "unhealthy relaunch")) "health failure: logs are printed"
Check ((Complete-Smoke) -eq 1) "health failure: smoke exits non-zero"

if ($script:testFailures -gt 0) { Write-Host "SMOKE HELPER TESTS FAILED: $($script:testFailures) assertion(s)"; exit 1 }
Write-Host "SMOKE HELPER TESTS PASSED"

