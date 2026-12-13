#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$OutputPath = 'codex-marker-windows.json',
    [string]$ExecutablePath
)

$ErrorActionPreference = 'Stop'

function Get-HexDigest([byte[]]$Bytes) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose() }
}

function Get-StreamDigest([string]$Path) {
    # Some Windows PowerShell sessions cannot load Get-FileHash. Use the same
    # .NET SHA256 implementation as the byte-array path and bound memory use.
    $stream = [IO.File]::OpenRead($Path)
    try {
        $algorithm = [Security.Cryptography.SHA256]::Create()
        try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
        finally { $algorithm.Dispose() }
    } finally { $stream.Dispose() }
}

# The WCF JSON reader preserves case-sensitive ASAR keys on Windows PowerShell 5.1 as well as PowerShell 7.
function Get-JsonMember($Element, [string]$Key) {
    if ($null -eq $Element) { return }
    foreach ($child in $Element.psbase.ChildNodes) {
        $name = $child.psbase.LocalName
        if ($child.psbase.NamespaceURI -eq 'item') { $name = $child.GetAttribute('item') }
        if ($name -ceq $Key) { return ,$child }
    }
}

function Get-AsarBytes($Archive, [string]$Member) {
    $node = $Archive.Header.DocumentElement
    foreach ($part in $Member.Split('/')) {
        $node = Get-JsonMember (Get-JsonMember $node 'files') $part
        if ($null -eq $node) { return }
    }
    $unpacked = Get-JsonMember $node 'unpacked'
    if (($unpacked -and $unpacked.InnerText -eq 'true') -or (Get-JsonMember $node 'link')) { return }
    $sizeNode = Get-JsonMember $node 'size'
    $offsetNode = Get-JsonMember $node 'offset'
    if (!$sizeNode -or !$offsetNode) { return }
    [long]$size = $sizeNode.InnerText
    [long]$offset = $offsetNode.InnerText
    if ($size -lt 0 -or $size -gt 64MB -or $offset -lt 0 -or
        $offset -gt ($Archive.Reader.BaseStream.Length - $Archive.Base - $size)) {
        throw 'Invalid or oversized ASAR entry'
    }
    [void]$Archive.Reader.BaseStream.Seek(($Archive.Base + $offset), [IO.SeekOrigin]::Begin)
    $bytes = $Archive.Reader.ReadBytes([int]$size)
    if ($bytes.Length -ne $size) { throw 'Truncated ASAR entry' }
    return ,$bytes
}

function Get-RendererEvidence([string]$Path, $Profiles) {
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Path))
    try {
        $first = $reader.ReadUInt32()
        $block = $reader.ReadUInt32()
        $payload = $reader.ReadUInt32()
        $length = $reader.ReadUInt32()
        if ($first -ne 4 -or $length -eq 0 -or $length -gt 32MB -or $block -ne ($payload + 4) -or
            $payload -lt ($length + 4) -or $payload -gt ($length + 7) -or (8L + $block) -gt $reader.BaseStream.Length) {
            throw 'Unrecognized ASAR header'
        }
        if ($PSVersionTable.PSVersion.Major -le 5) { Add-Type -AssemblyName System.Runtime.Serialization }
        $raw = $reader.ReadBytes([int]$length)
        $xmlReader = [System.Runtime.Serialization.Json.JsonReaderWriterFactory]::CreateJsonReader(
            $raw, [Xml.XmlDictionaryReaderQuotas]::Max)
        $header = [Xml.XmlDocument]::new()
        $header.XmlResolver = $null
        try { $header.Load($xmlReader) } finally { $xmlReader.Close() }
        $archive = @{ Header = $header; Reader = $reader; Base = 8L + $block }
        if (!(Get-JsonMember $header.DocumentElement 'files')) { throw 'Missing ASAR file table' }
        $layouts = @()
        foreach ($prefix in @('webview/', '')) {
            $index = Get-AsarBytes $archive ($prefix + 'index.html')
            if ($null -eq $index) { continue }
            $hashes = @{ 'index.html' = Get-HexDigest $index }
            $scripts = @()
            $html = [Text.Encoding]::UTF8.GetString($index)
            foreach ($tag in [regex]::Matches($html, '(?i)<script\b[^>]*>')) {
                $src = [regex]::Match($tag.Value, '(?i)\bsrc\s*=\s*["''](?:/|\./)?(assets/[A-Za-z0-9_./-]+\.m?js)["'']')
                if (!$src.Success) { continue }
                $member = $src.Groups[1].Value
                if ($member -match '(^|/)\.\.?(/|$)' -or $hashes.ContainsKey($member)) { continue }
                $bytes = Get-AsarBytes $archive ($prefix + $member)
                $actual = if ($null -ne $bytes) { Get-HexDigest $bytes }
                $hashes[$member] = $actual
                $scripts += [ordered]@{ member = $prefix + $member; sha256 = $actual }
            }
            $comparisons = foreach ($profile in $Profiles) {
                $entries = @(
                    @{ member = 'index.html'; sha256 = $profile.index_sha256 }
                    @{ member = $profile.app_entry.Substring('webview/'.Length); sha256 = $profile.app_entry_sha256 }
                )
                foreach ($target in $profile.targets) {
                    $entries += @{ member = $target.path.Substring('webview/'.Length); sha256 = $target.sha256 }
                }
                $verified = 0
                $absent = @()
                $different = @()
                foreach ($entry in $entries) {
                    if (!$hashes.ContainsKey($entry.member)) {
                        $bytes = Get-AsarBytes $archive ($prefix + $entry.member)
                        $hashes[$entry.member] = if ($null -ne $bytes) { Get-HexDigest $bytes }
                    }
                    $actual = $hashes[$entry.member]
                    if ($null -eq $actual) { $absent += $entry.member }
                    elseif ($actual -cne $entry.sha256) { $different += $entry.member }
                    else { $verified++ }
                }
                [ordered]@{ referenceBuild = [string]$profile.build; matched = $verified; expected = $entries.Count
                    missingOrUnpacked = $absent; different = $different; allTargetBytesMatch = $verified -eq $entries.Count }
            }
            $layouts += [ordered]@{ indexMember = $prefix + 'index.html'; indexSha256 = $hashes['index.html']
                entryScripts = $scripts; comparisons = @($comparisons) }
        }
        return [ordered]@{ headerSha256 = Get-HexDigest $raw; rendererLayouts = $layouts }
    } finally { $reader.Close() }
}

function Get-PlainFile([string]$Root, [string]$Relative) {
    # Probe only fixed installation paths. Never follow an in-package redirect into a profile.
    $current = [IO.Path]::GetFullPath($Root)
    if ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected root' }
    foreach ($part in $Relative.Split('/')) {
        $current = [IO.Path]::Combine($current, $part)
        $attributes = [IO.File]::GetAttributes($current)
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected package path' }
    }
    if ($attributes -band [IO.FileAttributes]::Directory) { throw 'Expected a regular file' }
    return $current
}

function Get-Artifact([string]$Root, [string]$Relative, $Profiles) {
    $record = [ordered]@{ file = $Relative; state = 'unreadable' }
    try {
        $path = Get-PlainFile $Root $Relative
        $record.bytes = [IO.FileInfo]::new($path).Length
        $record.sha256 = Get-StreamDigest $path
        $record.state = 'read'
        if ($Relative.EndsWith('.asar')) {
            try { $record.asar = Get-RendererEvidence $path $Profiles }
            catch { $record.asarState = 'unsupported-or-unreadable-header-or-member' }
        } elseif ($Relative.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) {
            $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($path)
            $record.fileVersion = '{0}.{1}.{2}.{3}' -f $version.FileMajorPart, $version.FileMinorPart, $version.FileBuildPart, $version.FilePrivatePart
        }
    } catch [IO.FileNotFoundException] { $record.state = 'absent' }
      catch [IO.DirectoryNotFoundException] { $record.state = 'absent' }
      catch { $record.state = 'unreadable' }
    return $record
}

function Get-MarkerReport([string]$ExplicitExe, $Profiles) {
    $report = [ordered]@{ schema = 'codex-marker-windows-compatibility/v1'; osVersion = [Environment]::OSVersion.Version.ToString()
        package = $null; source = 'current-user-msix'; artifacts = @(); findings = @() }
    if ($ExplicitExe) {
        $absolute = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ExplicitExe)
        $leaf = [IO.Path]::GetFileName($absolute)
        if (@('ChatGPT.exe', 'Codex.exe') -notcontains $leaf) { throw 'Select the installed desktop ChatGPT.exe or Codex.exe.' }
        $root = [IO.Path]::GetDirectoryName($absolute)
        $report.source = 'explicit-desktop-executable'
        $relativePaths = @($leaf)
        $resourcePrefixes = @('resources/')
    } else {
        try {
            $packages = @(Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Where-Object {
                $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0'
            })
        } catch {
            $report.findings += 'package-query-unavailable'
            return $report
        }
        if ($packages.Count -ne 1) {
            $report.findings += if ($packages.Count -gt 1) { 'ambiguous-package' } else { 'package-not-found' }
            return $report
        }
        $package = $packages[0]
        $root = [string]$package.InstallLocation
        $report.package = [ordered]@{ name = [string]$package.Name; family = [string]$package.PackageFamilyName
            fullName = [string]$package.PackageFullName; version = [string]$package.Version; architecture = [string]$package.Architecture
            signatureKind = [string]$package.SignatureKind; registrationStatus = [string]$package.Status }
        if (!$root) { $report.findings += 'installation-location-unavailable'; return $report }
        $relativePaths = @('AppxManifest.xml', 'AppxBlockMap.xml', 'AppxSignature.p7x',
            'app/ChatGPT.exe', 'app/Codex.exe', 'ChatGPT.exe', 'Codex.exe')
        $resourcePrefixes = @('app/resources/', 'resources/')
    }
    foreach ($prefix in $resourcePrefixes) {
        $relativePaths += @('app.asar', 'webview.asar', 'codex.exe') | ForEach-Object { $prefix + $_ }
    }
    foreach ($relative in $relativePaths) { $report.artifacts += Get-Artifact $root $relative $Profiles }
    $read = @($report.artifacts | Where-Object { $_.state -eq 'read' })
    if (!($read | Where-Object { $_.file -match '^(app/)?(ChatGPT|Codex)\.exe$' })) { $report.findings += 'desktop-executable-unavailable' }
    if (!($read | Where-Object { $_.file.EndsWith('/app.asar') })) { $report.findings += 'app-archive-unavailable' }
    $layouts = @($read | ForEach-Object { if ($_.asar) { $_.asar.rendererLayouts } })
    if (!$layouts.Count) { $report.findings += 'renderer-index-unavailable' }
    elseif (!($layouts | ForEach-Object { $_.comparisons } | Where-Object { $_.allTargetBytesMatch })) {
        $report.findings += 'renderer-requires-version-specific-review'
    }
    if (!$ExplicitExe) {
        try {
            $after = @(Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Where-Object {
                $_.PackageFullName -ceq $package.PackageFullName -and $_.InstallLocation -ceq $root
            })
            if ($after.Count -ne 1) { $report.findings += 'package-changed-during-read' }
        } catch { $report.findings += 'package-recheck-unavailable' }
    }
    $report.findings += 'windows-native-acceptance-pending'
    return $report
}

if ($MyInvocation.InvocationName -ne '.') {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Run this collector on Windows.' }
    $pinDir = Join-Path (Split-Path $PSScriptRoot -Parent) 'compatibility'
    $profiles = @(Get-ChildItem -LiteralPath $pinDir -Filter 'build-*.json' -File |
        ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw | ConvertFrom-Json } |
        Where-Object { $_.app_entry -like 'webview/*' -and $_.targets.Count -gt 0 })
    if (!$profiles.Count) { throw 'Keep the compatibility folder from the download beside the windows folder.' }
    $report = Get-MarkerReport $ExecutablePath $profiles
    $destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
    $json = $report | ConvertTo-Json -Depth 12
    $file = [IO.File]::Open($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        $bytes = [Text.UTF8Encoding]::new($false).GetBytes($json + [Environment]::NewLine)
        $file.Write($bytes, 0, $bytes.Length)
    } finally { $file.Dispose() }
    Write-Output ('Wrote ' + $destination)
}
