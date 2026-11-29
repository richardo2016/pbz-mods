<#
.SYNOPSIS
    Copies mods/<id>/ into the game's ProjectPBZ\PBZModLoader\mods\<id>.
.DESCRIPTION
    The game folder comes from -GameDir, -ModsDir, or the PBZ_GAME_DIR
    environment variable. Files already in the game folder that are no longer
    in the source are left in place; remove them by hand when needed.
#>
param(
    [string]$GameDir = $env:PBZ_GAME_DIR,
    [string]$ModsDir
)

$ErrorActionPreference = "Stop"

if (-not $ModsDir) {
    if (-not $GameDir) {
        throw "Set PBZ_GAME_DIR or pass -GameDir <folder that contains ProjectPBZ>."
    }
    $ModsDir = Join-Path $GameDir "ProjectPBZ\PBZModLoader\mods"
}
if (-not (Test-Path -LiteralPath $ModsDir)) {
    throw "Mods folder not found: $ModsDir (is PBZModLoader installed?)"
}

foreach ($modDir in Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot "mods") -Directory) {
    if ($modDir.Name.StartsWith("_")) {
        continue
    }
    $meta = Get-Content -LiteralPath (Join-Path $modDir.FullName "mod.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $target = Join-Path $ModsDir $meta.folder
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    Copy-Item -Path (Join-Path $modDir.FullName "*") -Destination $target -Recurse -Force
    Write-Host "Deployed $($meta.name) -> $target"
}

$sharedRoot = Join-Path $PSScriptRoot "mods\_shared"
if (Test-Path -LiteralPath $sharedRoot) {
    $target = Join-Path $ModsDir "_shared"
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    Copy-Item -Path (Join-Path $sharedRoot "*") -Destination $target -Recurse -Force
    Write-Host "Deployed _shared -> $target"
}
