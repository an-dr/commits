<#
.SYNOPSIS
Installs the standalone app to ~/.commits/app, or pushes a new version
folder there if it is already installed.

.DESCRIPTION
cargo xtask dist assembles -Source in the shape an install uses: commits.exe
at its root and a single version folder holding everything else, including
its own components/ (see xtask/README.md). A fresh install copies
that shape as-is into ~/.commits/app. It only copies files and never touches
the operating system: shortcuts, the application list, and "Open in Commits"
are the installed app's own "Register with system" menu entry (see
docs/desktop-integration.md). Running this script again once installed does not
touch the live install: it pushes -Source's version folder into its own new
version folder, exactly as if Update had been clicked in the app, so a
second run is how a from-source build gets "pushed" without waiting on a
hosted manifest. Only the current and previous version folders are kept,
plus any older one that is still running; the rest are deleted.

.PARAMETER Source
Directory holding a built app (commits.exe, commits-app.exe, ...).
Defaults to dist/app and, if that does not exist yet, builds it first.

.PARAMETER SkipBuild
Fail instead of building when -Source (or the default dist/app) is missing.

.PARAMETER InstallDir
Where a fresh install goes and where an existing install is detected.
Defaults to ~/.commits/app; overriding it is mainly for testing this script
itself without touching a real install.
#>
param(
    [string]$Source = (Join-Path (Split-Path -Parent $PSScriptRoot) "dist/app"),
    [switch]$SkipBuild,
    [string]$InstallDir = (Join-Path $HOME ".commits/app")
)

$ErrorActionPreference = "Stop"
$isWindowsPlatform = $env:OS -eq "Windows_NT"
$launcherName = if ($isWindowsPlatform) { "commits.exe" } else { "commits" }

# Mirrors Bones’ upgrade module runtime artifact filter (Rust): a build that
# was ever run directly out of a version folder accumulates WebView2's own
# per-exe browser profile, the bones state-slot directory, and log files
# right next to the real app -- none of that is part of the distributable
# app, and a WebView2 profile can hold files open if that exe is still
# running, aborting a blind recursive copy partway through.
function Test-RuntimeArtifact([string]$Name) {
    return $Name -like "*.WebView2" -or $Name -ieq "state" -or $Name -like "*.log"
}

function Copy-AppFiles([string]$From, [string]$To) {
    New-Item -ItemType Directory -Path $To -Force | Out-Null
    Get-ChildItem -LiteralPath $From -Force | Where-Object { -not (Test-RuntimeArtifact $_.Name) } | ForEach-Object {
        $target = Join-Path $To $_.Name
        if ($_.PSIsContainer) {
            Copy-AppFiles -From $_.FullName -To $target
        } else {
            Copy-Item -LiteralPath $_.FullName -Destination $target -Force
        }
    }
}

# The version folder cargo xtask dist assembled under $Source -- its own
# components/ travels with it, and $Source's commits.exe is already in the
# shape an install uses and can be copied as-is.
function Get-SourceVersionDir([string]$Source) {
    $versionDirs = @(Get-ChildItem -LiteralPath $Source -Directory -Force | Where-Object {
        $_.Name -match '^[0-9]+(\.[0-9]+)*(-[0-9a-f]+)?$'
    })
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $defaultSource = [IO.Path]::GetFullPath((Join-Path $repoRoot "dist/app"))
    if ([IO.Path]::GetFullPath($Source) -eq $defaultSource) {
        $metadataJson = cargo metadata --no-deps --format-version 1 --manifest-path (Join-Path $repoRoot "Cargo.toml")
        if ($LASTEXITCODE -ne 0) { throw "Could not read the current app version from Cargo" }
        $metadata = $metadataJson | ConvertFrom-Json
        $appVersion = ($metadata.packages | Where-Object { $_.name -eq "commits-app" }).version
        $versionDirs = @($versionDirs | Where-Object { $_.Name -eq $appVersion })
    }
    if ($versionDirs.Count -ne 1) {
        throw "$Source must contain exactly one version folder (found $($versionDirs.Count)); rebuild with 'npm run dist'."
    }
    return $versionDirs[0]
}

# Pushes $Source's version folder (components/ and all) into $InstallDir,
# disambiguating a version-string collision (typically a dev build that
# never bumps its version) with a fresh Bones-compatible instance, and pruning anything
# beyond the current and previous version -- mirroring
# Bones’ upgrade module copy/extract operations (Rust) exactly.
function Install-VersionFolder([string]$Source, [string]$InstallDir) {
    $sourceVersionDir = Get-SourceVersionDir -Source $Source
    $versionDir = Join-Path $InstallDir $sourceVersionDir.Name
    if (Test-Path -LiteralPath $versionDir) {
        do {
            $instance = [Guid]::NewGuid().ToString("N")
            $versionDir = Join-Path $InstallDir "$($sourceVersionDir.Name)~$instance"
        } while (Test-Path -LiteralPath $versionDir)
    }
    Copy-AppFiles -From $sourceVersionDir.FullName -To $versionDir

    Remove-OldVersions -InstallDir $InstallDir
    return $versionDir
}

# Keeps only the two most recently installed version folders under
# $InstallDir (the current version and one fallback) and any older one a
# process is running from, deleting the rest -- the same retention Bones’
# upgrade module (Rust) applies after every extract/copy. Matched by name so
# commits.exe, updater/, and state/ are never mistaken for a version folder.
function Remove-OldVersions([string]$InstallDir) {
    # Windows refuses to delete a running exe but not the files beside it, so
    # a running version has to be skipped before anything in it is deleted.
    $runningPaths = @(Get-Process | ForEach-Object { $_.Path } | Where-Object { $_ })
    Get-ChildItem -LiteralPath $InstallDir -Directory -Force |
        Where-Object { $_.Name -match '^[0-9]+(\.[0-9]+)*([-~][0-9a-f]+)?$' } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -Skip 2 |
        ForEach-Object {
            $installRoot = [IO.Path]::GetFullPath($InstallDir).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
            $candidate = [IO.Path]::GetFullPath($_.FullName)
            if (-not $candidate.StartsWith($installRoot, [StringComparison]::OrdinalIgnoreCase) -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Refusing to prune a version outside $installRoot or a linked directory"
            }
            $candidatePrefix = $candidate + [IO.Path]::DirectorySeparatorChar
            if ($runningPaths | Where-Object { $_.StartsWith($candidatePrefix, [StringComparison]::OrdinalIgnoreCase) }) {
                Write-Host "Kept $candidate because it is still running."
                return
            }
            Remove-Item -LiteralPath $candidate -Recurse -Force
        }
}

if (-not (Test-Path -LiteralPath $Source -PathType Container)) {
    if ($SkipBuild) {
        throw "No built app at $Source."
    }
    Write-Host "No built app at $Source; building it first."
    Push-Location (Split-Path -Parent $PSScriptRoot)
    try {
        cargo xtask dist
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally { Pop-Location }
}
if (-not (Test-Path -LiteralPath (Join-Path $Source $launcherName))) {
    throw "$Source does not contain $launcherName. Run 'npm run dist' (or drop -SkipBuild) and try again."
}

$installDir = $InstallDir

if (Test-Path -LiteralPath (Join-Path $installDir $launcherName)) {
    # Already installed: never overwrite a possibly-running install
    # directly. Push this build as a new version folder, exactly like a
    # downloaded update -- the launcher picks it up as current the next
    # time it starts, simply because it is the newest version folder there.
    $versionDir = Install-VersionFolder -Source $Source -InstallDir $installDir
    Write-Host "$installDir is already installed; pushed this build to $versionDir."
    Write-Host "It applies the next time commits.exe (the launcher) starts."
    exit 0
}

New-Item -ItemType Directory -Path $installDir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $Source $launcherName) -Destination (Join-Path $installDir $launcherName) -Force
Install-VersionFolder -Source $Source -InstallDir $installDir | Out-Null
Write-Host "Installed to $installDir"
Write-Host "Launch $(Join-Path $installDir $launcherName) to start Commits, then use Register with system in its menu for shortcuts and folder integration."
