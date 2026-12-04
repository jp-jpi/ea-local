$ErrorActionPreference = 'Stop'
$eaProjectPath = Split-Path -Parent $PSScriptRoot
$eaCachePath = Join-Path $eaProjectPath '.build-cache'
$env:ELECTRON_CACHE = Join-Path $eaCachePath 'electron'
$env:ELECTRON_BUILDER_CACHE = Join-Path $eaCachePath 'electron-builder'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
$eaPnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
if ($eaPnpmCommand) {
    $eaPnpmPath = $eaPnpmCommand.Source
} else {
    $eaPnpmPath = 'C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\bin\fallback\pnpm.cmd'
    if (-not (Test-Path -LiteralPath $eaPnpmPath)) { throw 'pnpm is required to build the desktop executable.' }
}
Push-Location -LiteralPath $eaProjectPath
try {
    & $eaPnpmPath install --store-dir (Join-Path $eaCachePath 'pnpm-store') --cache-dir (Join-Path $eaCachePath 'pnpm-cache')
    if ($LASTEXITCODE -ne 0) { throw 'Desktop dependency installation failed.' }
    node 'node_modules/electron/install.js'
    if ($LASTEXITCODE -ne 0) { throw 'Electron runtime download failed.' }
} finally { Pop-Location }
