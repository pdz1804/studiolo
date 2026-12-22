<#
Build the Windows installer: sidecar (PyInstaller one-folder + manifest) -> Tauri NSIS bundle.
Output: desktop/src-tauri/target/release/bundle/nsis/*-setup.exe

Both halves are built from one checkout. The revision passed to cargo is the same commit
backend/packaging/build.ps1 records in the sidecar manifest, so the shell accepts only its own sidecar.

-Release adds the updater overlay (tauri.release.conf.json): it needs the owner's updater key in
TAURI_SIGNING_PRIVATE_KEY(_PASSWORD) and a real public key in the overlay. See docs/desktop.md.

-CertificateThumbprint (or STUDIOLO_CERT_THUMBPRINT) signs the sidecar files with that Authenticode
certificate before their manifest is written, and Tauri signs the installer with the same one.
#>
[CmdletBinding()]
param(
    [switch]$SkipSidecar,
    [switch]$SkipFrontend,
    [switch]$Release,
    [string]$CertificateThumbprint = $env:STUDIOLO_CERT_THUMBPRINT
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Desktop = "$Root\desktop"

function Invoke-Checked([scriptblock]$Command, [string]$What) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)" }
}

$conf = (Get-Content "$Desktop\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json).version
$cargo = (Select-String -Path "$Desktop\src-tauri\Cargo.toml" -Pattern '^version\s*=\s*"([^"]+)"').Matches[0].Groups[1].Value
$package = (Get-Content "$Desktop\package.json" -Raw | ConvertFrom-Json).version
if (($conf -ne $cargo) -or ($conf -ne $package)) {
    throw "desktop versions differ (tauri.conf $conf, Cargo.toml $cargo, package.json $package)"
}

$revision = (git -C $Root rev-parse --short=12 HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or -not $revision) { throw "cannot read the git revision" }
$env:STUDIOLO_REVISION = $revision

if ($Release) {
    # The overlay ships with placeholders; a release must carry the owner's real key and endpoint.
    $overlay = Get-Content "$Desktop\src-tauri\tauri.release.conf.json" -Raw
    if ($overlay -match "OWNER") {
        throw "tauri.release.conf.json still has OWNER placeholders (updater pubkey / endpoint); see docs/desktop.md"
    }
}

if (-not $SkipSidecar) {
    $sidecarArgs = @{}
    if ($SkipFrontend) { $sidecarArgs.SkipFrontend = $true }
    if ($CertificateThumbprint) { $sidecarArgs.CertificateThumbprint = $CertificateThumbprint }
    & "$Root\backend\packaging\build.ps1" @sidecarArgs
}
if (-not (Test-Path "$Root\backend\packaging\out\studiolo\sidecar-manifest.json")) {
    throw "sidecar not built; run without -SkipSidecar"
}

Invoke-Checked { pnpm --dir $Desktop install --frozen-lockfile --ignore-workspace } "desktop install"
$tauriArgs = @("build")
if ($Release) { $tauriArgs += @("--config", "src-tauri/tauri.release.conf.json", "--features", "updater") }
Invoke-Checked { pnpm --dir $Desktop exec tauri @tauriArgs } "tauri build"

$installer = Get-ChildItem "$Desktop\src-tauri\target\release\bundle\nsis\*-setup.exe" |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw "installer not produced" }
Write-Host ("installer: {0} ({1} MB, revision {2})" -f $installer.FullName, [math]::Round($installer.Length / 1MB, 1), $revision)
