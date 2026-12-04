$ErrorActionPreference = 'Stop'
$eaProjectPath = Split-Path -Parent $PSScriptRoot
$eaCachePath = Join-Path $eaProjectPath '.build-cache'
$env:ELECTRON_CACHE = Join-Path $eaCachePath 'electron'
$env:ELECTRON_BUILDER_CACHE = Join-Path $eaCachePath 'electron-builder'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
Push-Location -LiteralPath $eaProjectPath
try {
    $eaInstalledRuntime = Join-Path $eaProjectPath 'node_modules/electron/dist'
    if (-not (Test-Path -LiteralPath (Join-Path $eaInstalledRuntime 'electron.exe'))) { throw 'Install the pinned Electron runtime with scripts/install-desktop.ps1 first.' }
    node 'node_modules/electron-builder/cli.js' --win portable --x64 "--config.electronDist=$eaInstalledRuntime"
    if ($LASTEXITCODE -ne 0) { throw 'Windows executable packaging failed.' }
} finally { Pop-Location }
