<#
.SYNOPSIS
    Checks every JavaScript mod (node --check) and runs the Node smoke tests.
    -Deploy copies the checked mods into the game afterwards.
#>
param(
    [switch]$Deploy,
    [string]$GameDir = $env:PBZ_GAME_DIR,
    [string]$ModsDir
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js (node) must be on the PATH."
}

$modsRoot = Join-Path $PSScriptRoot "mods"
$checked = 0
foreach ($modDir in Get-ChildItem -LiteralPath $modsRoot -Directory) {
    if ($modDir.Name.StartsWith("_")) {
        continue
    }
    $metaPath = Join-Path $modDir.FullName "mod.json"
    if (-not (Test-Path -LiteralPath $metaPath)) {
        throw "Missing mod.json in $($modDir.FullName)"
    }
    $meta = Get-Content -LiteralPath $metaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($file in Get-ChildItem -LiteralPath $modDir.FullName -Recurse -Filter *.js) {
        node --check $file.FullName
        if ($LASTEXITCODE -ne 0) {
            throw "Syntax error in $($file.FullName)"
        }
        $checked++
    }
    Write-Host "$($meta.name) $($meta.version): syntax ok"
}

$sharedRoot = Join-Path $modsRoot "_shared"
if (Test-Path -LiteralPath $sharedRoot) {
    foreach ($file in Get-ChildItem -LiteralPath $sharedRoot -Recurse -Filter *.js) {
        node --check $file.FullName
        if ($LASTEXITCODE -ne 0) {
            throw "Syntax error in $($file.FullName)"
        }
        $checked++
    }
    Write-Host "_shared: syntax ok"
}

foreach ($test in Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot "tests") -Filter *.js) {
    node $test.FullName
    if ($LASTEXITCODE -ne 0) {
        throw "Test failed: $($test.Name)"
    }
}

Write-Host "All checks passed ($checked JavaScript file(s))."

if ($Deploy) {
    $deployArgs = @{}
    if ($GameDir) { $deployArgs.GameDir = $GameDir }
    if ($ModsDir) { $deployArgs.ModsDir = $ModsDir }
    & (Join-Path $PSScriptRoot "deploy.ps1") @deployArgs
}
