<#
Build the desktop sidecar: frontend -> PyInstaller one-folder -> backend/packaging/out/studiolo.
Refuses to build when the backend version and the desktop app version differ, so a shell can
never ship next to a sidecar of another version.
#>
[CmdletBinding()]
param([switch]$SkipFrontend, [string]$CertificateThumbprint, [string]$TimestampUrl = "http://timestamp.digicert.com")

$ErrorActionPreference = "Stop"
$PyInstallerVersion = "6.16.0"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path

function Invoke-Checked([scriptblock]$Command, [string]$What) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)" }
}

function Get-SignTool {
    $command = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $kits = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin"
    if (Test-Path $kits) {
        $found = Get-ChildItem $kits -Directory | Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName "x64\signtool.exe" } |
            Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($found) { return $found }
    }
    throw "signtool.exe not found; install the Windows SDK"
}

$backendVersion = (Select-String -Path "$Root\backend\src\studiolo\__init__.py" `
    -Pattern '__version__\s*=\s*"([^"]+)"').Matches[0].Groups[1].Value
$appVersion = (Get-Content "$Root\desktop\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json).version
if ($backendVersion -ne $appVersion) {
    throw "version mismatch: backend $backendVersion vs desktop $appVersion; bump both together"
}

if (-not $SkipFrontend) {
    Invoke-Checked { pnpm --dir "$Root\frontend" build } "frontend build"
}

$out = "$Root\backend\packaging\out"
$work = "$Root\backend\packaging\work"
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
Invoke-Checked {
    uv run --project "$Root\backend" --with "pyinstaller==$PyInstallerVersion" pyinstaller `
        --noconfirm --clean --distpath $out --workpath $work "$Root\backend\packaging\studiolo.spec"
} "pyinstaller"

$tree = (Resolve-Path "$out\studiolo").Path

# Sign the sidecar before hashing it so Tauri's bundler leaves the files alone and the manifest
# still matches the installed tree.
if ($CertificateThumbprint) {
    $signtool = Get-SignTool
    $binaries = Get-ChildItem $tree -Recurse -File |
        Where-Object { $_.Extension -in ".exe", ".dll" } | Sort-Object FullName
    foreach ($binary in $binaries) {
        Invoke-Checked {
            & $signtool sign /sha1 $CertificateThumbprint /fd sha256 /tr $TimestampUrl /td sha256 /q $binary.FullName
        } "signtool $($binary.Name)"
    }
}

# Pin the build: the shell refuses a sidecar whose version, revision, protocol or any file differs.
$protocol = [int](Select-String -Path "$Root\desktop\src-tauri\src\release.rs" `
    -Pattern 'PROTOCOL:\s*u32\s*=\s*(\d+)').Matches[0].Groups[1].Value
$revision = (git -C $Root rev-parse --short=12 HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or -not $revision) { throw "cannot read the git revision; the sidecar must be pinned to one" }
$files = [ordered]@{}
Get-ChildItem $tree -Recurse -File | Sort-Object FullName | ForEach-Object {
    $rel = $_.FullName.Substring($tree.Length + 1).Replace("\", "/")
    $files[$rel] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
}
[ordered]@{ version = $backendVersion; revision = $revision; protocol = $protocol; files = $files } |
    ConvertTo-Json -Depth 4 | Set-Content "$tree\sidecar-manifest.json" -Encoding utf8NoBOM

$exe = "$out\studiolo\studiolo.exe"
if (-not (Test-Path $exe)) { throw "sidecar missing: $exe" }
$sizeMb = [math]::Round((Get-ChildItem "$out\studiolo" -Recurse | Measure-Object Length -Sum).Sum / 1MB, 1)
Write-Host "sidecar $backendVersion ($revision, protocol $protocol) built: $exe ($sizeMb MB)"
