param([int]$Port = 1455)
$ErrorActionPreference = 'Stop'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) {
    $eaNodePath = $nodeCommand.Source
} else {
    $eaNodePath = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    if (-not (Test-Path -LiteralPath $eaNodePath)) {
        throw 'Node.js 22 or newer is required. Install Node.js, then run node server.mjs from this folder.'
    }
}
$env:EA_PORT = [string]$Port
Push-Location -LiteralPath $PSScriptRoot
try { & $eaNodePath (Join-Path $PSScriptRoot 'server.mjs') }
finally { Pop-Location }
