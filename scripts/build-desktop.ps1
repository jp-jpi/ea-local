param([switch]$FolderOnly)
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
    $eaVersion = (Get-Content -LiteralPath (Join-Path $eaProjectPath 'package.json') -Raw | ConvertFrom-Json).version
    $eaOutputPath = Join-Path $eaProjectPath "release/build-$eaVersion"
    $eaTargetArgs = if ($FolderOnly) { @('--dir', '--win', '--x64') } else { @('--win', 'portable', '--x64') }
    node 'node_modules/electron-builder/cli.js' @eaTargetArgs "--config.electronDist=$eaInstalledRuntime" "--config.directories.output=$eaOutputPath"
    if ($LASTEXITCODE -ne 0) { throw 'Windows executable packaging failed.' }
} finally { Pop-Location }
