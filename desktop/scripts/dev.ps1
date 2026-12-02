<#
Run the shell against an already built sidecar (backend/packaging/build.ps1), with hot Rust rebuilds.
#>
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$sidecar = "$Root\backend\packaging\out\studiolo\studiolo.exe"
if (-not (Test-Path $sidecar)) { throw "build the sidecar first: pwsh backend/packaging/build.ps1" }
$env:STUDIOLO_REVISION = (git -C $Root rev-parse --short=12 HEAD).Trim()
$env:STUDIOLO_SIDECAR_EXE = $sidecar
pnpm --dir "$Root\desktop" exec tauri dev
exit $LASTEXITCODE
