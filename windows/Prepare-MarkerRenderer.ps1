#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ReportPath,
    [string]$OutputPath = 'marker-renderer-overlay',
    [string]$ExecutablePath
)

$ErrorActionPreference = 'Stop'

function Select-MarkerSource($Report, [string]$ExplicitExe) {
    if ($Report.schema -cne 'codex-marker-windows-compatibility/v1') { throw 'Unrecognized compatibility report.' }
    if ($Report.source -eq 'current-user-msix') {
        if ($ExplicitExe) { throw 'A Store package report selects its own installed desktop package.' }
        $registered = @(Get-AppxPackage -Name OpenAI.Codex | Where-Object {
            $_.PackageFamilyName -ceq 'OpenAI.Codex_2p2nqsd0c76g0' -and $_.PackageFullName -ceq $Report.package.fullName
        })
        if ($registered.Count -ne 1) { throw 'The matching registered package is unavailable. Collect a fresh report.' }
        $root = [string]$registered[0].InstallLocation
        $locations = @('app/resources/app.asar', 'app/resources/webview.asar', 'resources/app.asar', 'resources/webview.asar')
    } elseif ($Report.source -eq 'explicit-desktop-executable' -and $ExplicitExe) {
        $path = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ExplicitExe)
        if ([IO.Path]::GetFileName($path) -notin @('Codex.exe', 'ChatGPT.exe')) { throw 'Specify the desktop executable from the report.' }
        $root = [IO.Path]::GetDirectoryName($path)
        $locations = @('resources/app.asar', 'resources/webview.asar')
    } else { throw 'For a standalone report, supply the same desktop -ExecutablePath used for collection.' }

    $candidates = @(foreach ($artifact in $Report.artifacts) {
        if ($artifact.file -cnotin $locations -or $artifact.state -cne 'read' -or $artifact.sha256 -notmatch '^[A-Fa-f0-9]{64}$') { continue }
        foreach ($layout in $artifact.asar.rendererLayouts) {
            foreach ($comparison in $layout.comparisons) {
                if ($comparison.allTargetBytesMatch -is [bool] -and $comparison.allTargetBytesMatch -and
                    $comparison.referenceBuild -cin @('30866', '33106')) {
                    [pscustomobject]@{ Member = $artifact.file; Digest = $artifact.sha256; Build = [string]$comparison.referenceBuild }
                }
            }
        }
    })
    if ($candidates.Count -ne 1) { throw 'The report needs exactly one supported, byte-matched renderer. Share the JSON for version-specific review.' }
    $candidate = $candidates[0]
    return [pscustomobject]@{ Root = $root; Path = Get-PlainFile $root $candidate.Member
        Digest = $candidate.Digest; Build = $candidate.Build }
}

function Get-OverlayDestination([string]$OutputPath, [string]$InstallRoot) {
    $path = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
    $parent = [IO.Directory]::GetParent($path)
    if (!$parent -or !$parent.Exists) { throw 'Select a fresh output directory inside an existing directory.' }
    $root = [IO.Path]::GetFullPath($InstallRoot).TrimEnd([IO.Path]::DirectorySeparatorChar)
    for ($dir = $parent; $dir; $dir = $dir.Parent) {
        if ($dir.FullName.TrimEnd([IO.Path]::DirectorySeparatorChar) -eq $root) { throw 'Choose an output outside the desktop installation.' }
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Choose an output in a local directory without redirects.' }
    }
    if (Test-Path -LiteralPath $path) { throw 'The output already exists. Choose a new output directory.' }
    return $path
}

if ($MyInvocation.InvocationName -ne '.') {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Run this command on Windows.' }
    $requestedOutput = $OutputPath
    $requestedExe = $ExecutablePath
    . (Join-Path $PSScriptRoot 'Collect-MarkerCompatibility.ps1')
    $report = Get-Content -LiteralPath $ReportPath -Raw | ConvertFrom-Json
    $source = Select-MarkerSource $report $requestedExe
    $destination = Get-OverlayDestination $requestedOutput $source.Root
    $builder = Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts/renderer_overlay.py'
    $py = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($py) {
        & $py.Source -3 $builder --build $source.Build --archive $source.Path --archive-sha256 $source.Digest --output $destination
    } else {
        $python = Get-Command python.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
        & $python.Source $builder --build $source.Build --archive $source.Path --archive-sha256 $source.Digest --output $destination
    }
    if ($LASTEXITCODE -ne 0) { throw 'The renderer builder stopped. Review its diagnostic above.' }
}
