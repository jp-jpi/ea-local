param([string]$BuildDirectory)
$ErrorActionPreference = 'Stop'
$eaProjectPath = Split-Path -Parent $PSScriptRoot
$eaVersion = (Get-Content -LiteralPath (Join-Path $eaProjectPath 'package.json') -Raw | ConvertFrom-Json).version
if (-not $BuildDirectory) { $BuildDirectory = Join-Path $eaProjectPath "release/build-$eaVersion/win-unpacked" }
$eaSourcePath = (Resolve-Path -LiteralPath $BuildDirectory).Path
$eaExeName = 'Executive Assistant.exe'
if (-not (Test-Path -LiteralPath (Join-Path $eaSourcePath $eaExeName)) -or -not (Test-Path -LiteralPath (Join-Path $eaSourcePath 'resources/app.asar'))) { throw 'Build the Executive Assistant desktop folder before installing it.' }
$eaAppsRoot = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Apps'
$eaInstallPath = [IO.Path]::GetFullPath((Join-Path $eaAppsRoot 'Executive Assistant'))
if (-not $eaInstallPath.StartsWith([IO.Path]::GetFullPath($eaAppsRoot) + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'The install location must stay within the user Apps folder.' }
foreach ($eaPath in @($eaAppsRoot, $eaInstallPath)) {
    if (Test-Path -LiteralPath $eaPath) {
        if ((Get-Item -LiteralPath $eaPath -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'The install location must be a regular directory, not a junction or link.' }
    }
}
$eaMarkerPath = Join-Path $eaInstallPath '.ea-install.json'
if (Test-Path -LiteralPath $eaInstallPath) {
    if (Test-Path -LiteralPath $eaMarkerPath) {
        $eaExisting = Get-Content -LiteralPath $eaMarkerPath -Raw | ConvertFrom-Json
        if ($eaExisting.product -ne 'Executive Assistant') { throw 'The target folder belongs to another application.' }
    } elseif (Get-ChildItem -LiteralPath $eaInstallPath -Force | Select-Object -First 1) { throw 'The target folder already contains unrelated files. Installation has stopped.' }
}
$eaInstalledExe = Join-Path $eaInstallPath $eaExeName
foreach ($eaProcess in [Diagnostics.Process]::GetProcessesByName('Executive Assistant')) {
    try { $eaProcessPath = $eaProcess.MainModule.FileName } catch { continue }
    if ([string]::Equals($eaProcessPath, $eaInstalledExe, [StringComparison]::OrdinalIgnoreCase)) { throw 'Save your project and close Executive Assistant before installing an update.' }
}
[IO.Directory]::CreateDirectory($eaInstallPath) | Out-Null
@{ product = 'Executive Assistant'; version = $eaVersion; state = 'installing' } | ConvertTo-Json | Set-Content -LiteralPath $eaMarkerPath -Encoding utf8
Get-ChildItem -LiteralPath $eaSourcePath -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $eaInstallPath -Recurse -Force }
$eaShell = New-Object -ComObject WScript.Shell
$eaShortcuts = @()
foreach ($eaShortcutFolder in @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))) {
    if (-not $eaShortcutFolder) { continue }
    [IO.Directory]::CreateDirectory($eaShortcutFolder) | Out-Null
    $eaShortcutPath = Join-Path $eaShortcutFolder 'Executive Assistant.lnk'
    if (Test-Path -LiteralPath $eaShortcutPath) {
        $eaOldLink = $eaShell.CreateShortcut($eaShortcutPath)
        if (-not [string]::Equals($eaOldLink.TargetPath, $eaInstalledExe, [StringComparison]::OrdinalIgnoreCase)) { throw "A different shortcut already uses this name: $eaShortcutPath" }
    }
    $eaLink = $eaShell.CreateShortcut($eaShortcutPath)
    $eaLink.TargetPath = $eaInstalledExe
    $eaLink.WorkingDirectory = $eaInstallPath
    $eaLink.Description = 'Executive Assistant - local projects, task registers and Gantt views'
    $eaLink.IconLocation = "$eaInstalledExe,0"
    $eaLink.Save()
    $eaShortcuts += $eaShortcutPath
}
@{ product = 'Executive Assistant'; version = $eaVersion; state = 'ready'; executable = $eaInstalledExe; installedAt = [DateTime]::UtcNow.ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $eaMarkerPath -Encoding utf8
[pscustomobject]@{ Version = $eaVersion; Application = $eaInstalledExe; Shortcuts = $eaShortcuts }
