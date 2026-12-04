param(
    [string]$ProjectRoot = 'C:\ayob\Projects\GHALAM-AI'
)

$ErrorActionPreference = 'Stop'
$expectedBranch = 'work/ghalam-ai-completion-20261031'
$expectedHead = '5aa2f9615a055b2f1af7974d7af9b4d30b64954a'
$manifestPath = Join-Path $PSScriptRoot 'PHASE-33-MANIFEST.json'

function Stop-Safely([string]$Message) {
    throw "PHASE 33 NOT APPLIED: $Message"
}

try {
    if (-not (Test-Path -LiteralPath $ProjectRoot -PathType Container)) {
        Stop-Safely "Project folder not found: $ProjectRoot"
    }
    $root = (Resolve-Path -LiteralPath $ProjectRoot).Path
    if (-not (Test-Path -LiteralPath (Join-Path $root 'package.json') -PathType Leaf)) {
        Stop-Safely 'package.json not found at the project root.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $root 'core\tenant\tenant-context.ts') -PathType Leaf)) {
        Stop-Safely 'Expected tenant-context.ts is missing; this patch does not match the checkout.'
    }
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        Stop-Safely 'Patch manifest is missing.'
    }

    $branch = (& git -C $root rev-parse --abbrev-ref HEAD 2>$null).Trim()
    if ($LASTEXITCODE -ne 0) { Stop-Safely 'Git branch could not be read.' }
    $head = (& git -C $root rev-parse HEAD 2>$null).Trim()
    if ($LASTEXITCODE -ne 0) { Stop-Safely 'Git HEAD could not be read.' }
    if ($branch -ne $expectedBranch) { Stop-Safely "Branch mismatch. Expected '$expectedBranch', found '$branch'." }
    if ($head -ne $expectedHead) { Stop-Safely "HEAD mismatch. Expected '$expectedHead', found '$head'." }

    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $items = @($manifest.files)
    if ($items.Count -lt 1) { Stop-Safely 'Manifest contains no files.' }

    $validated = @()
    foreach ($item in $items) {
        $relative = [string]$item.path
        if ([string]::IsNullOrWhiteSpace($relative) -or $relative.StartsWith('..') -or [IO.Path]::IsPathRooted($relative)) {
            Stop-Safely "Unsafe manifest path: $relative"
        }
        $source = Join-Path $PSScriptRoot $relative
        $destination = Join-Path $root $relative
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { Stop-Safely "Patch source missing: $relative" }
        if (Test-Path -LiteralPath $destination) { Stop-Safely "Destination already exists; no file was overwritten: $relative" }
        $actualHash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne ([string]$item.sha256).ToLowerInvariant()) { Stop-Safely "Patch source hash mismatch: $relative" }
        $validated += [pscustomobject]@{ Relative = $relative; Source = $source; Destination = $destination; Hash = $actualHash }
    }

    $stagedBefore = @(& git -C $root diff --cached --name-only)
    if ($LASTEXITCODE -ne 0) { Stop-Safely 'Could not read staged paths.' }

    foreach ($item in $validated) {
        $parent = Split-Path -Parent $item.Destination
        if (-not (Test-Path -LiteralPath $parent)) {
            New-Item -ItemType Directory -Path $parent -Force | Out-Null
        }
        Copy-Item -LiteralPath $item.Source -Destination $item.Destination -ErrorAction Stop
        $copiedHash = (Get-FileHash -LiteralPath $item.Destination -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($copiedHash -ne $item.Hash) { Stop-Safely "Copied file hash mismatch: $($item.Relative)" }
    }

    $branchAfter = (& git -C $root rev-parse --abbrev-ref HEAD 2>$null).Trim()
    $headAfter = (& git -C $root rev-parse HEAD 2>$null).Trim()
    $stagedAfter = @(& git -C $root diff --cached --name-only)
    if ($branchAfter -ne $expectedBranch -or $headAfter -ne $expectedHead) {
        Stop-Safely 'Branch or HEAD changed unexpectedly during copy. No Git operation was performed by this script.'
    }
    if (($stagedBefore -join "`n") -ne ($stagedAfter -join "`n")) {
        Stop-Safely 'Staged paths changed unexpectedly; inspect Git status before proceeding.'
    }

    Write-Host 'PHASE 33 FILES COPIED AND HASH-VERIFIED' -ForegroundColor Green
    Write-Host "FILES=$($validated.Count)"
    Write-Host "BRANCH=$branchAfter"
    Write-Host "HEAD=$headAfter"
    Write-Host 'GIT STAGING=UNCHANGED'
    Write-Host 'NO EXISTING FILE WAS OVERWRITTEN'
    Write-Host ''
    Write-Host 'NEXT VALIDATION COMMANDS (run from project root):' -ForegroundColor Cyan
    Write-Host 'npm run build'
    Write-Host 'npx tsx core/intelligence/central-intelligence-test.ts'
}
catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    throw
}
