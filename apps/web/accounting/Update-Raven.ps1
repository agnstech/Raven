#requires -Version 5.1
[CmdletBinding(DefaultParameterSetName='Update')]
param(
    [Parameter(Mandatory)][string]$InstallRoot,
    [Parameter(Mandatory,ParameterSetName='Update')][string]$Package,
    [Parameter(Mandatory,ParameterSetName='Update')][ValidatePattern('^[0-9a-fA-F]{64}\z')][string]$Sha256,
    [Parameter(Mandatory,ParameterSetName='Update')][version]$Version,
    [Parameter(Mandatory,ParameterSetName='Update')][ValidatePattern('^[a-zA-Z0-9_-]{1,40}\z')][string]$Compatibility,
    [Parameter(ParameterSetName='Update')][switch]$AllowMigration,
    [Parameter(Mandatory,ParameterSetName='Rollback')][switch]$Rollback
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression

function Get-RavenLocalPath([string]$Path) {
    if ($Path -notmatch '^[a-z]:[\\/]' -or $Path.Substring(2).Contains(':')) { throw 'Use an absolute local path.' }
    $item = Get-Item -LiteralPath $Path -Force
    $full = $item.FullName
    if ([IO.DriveInfo]::new($full.Substring(0,3)).DriveType -ne 'Fixed') { throw 'Use a local fixed drive.' }
    while ($item) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked paths are unsupported.' }
        if ($item -is [IO.DirectoryInfo]) { $item = $item.Parent } else { $item = $item.Directory }
    }
    return $full
}

function Expand-RavenRelease([string]$Source, [string]$Expected, [string]$Stage) {
    $stream = [IO.File]::Open($Source, 'Open', 'Read', 'Read')
    try {
        $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
        if ($hash -ne $Expected) { throw 'Package SHA-256 mismatch.' }
        $stream.Position = 0
        $saved = [IO.File]::Open("$Stage\release.zip", 'CreateNew', 'Write', 'None')
        try { $stream.CopyTo($saved); $saved.Flush($true) } finally { $saved.Dispose() }
        $stream.Position = 0
        $zip = [IO.Compression.ZipArchive]::new($stream, 'Read', $true)
        try {
            $total = 0L
            if ($zip.Entries.Count -gt 5000) { throw 'Too many entries.' }
            foreach ($entry in $zip.Entries) {
                $name = $entry.FullName
                if ($name -notmatch '^(?:(?:accounting|licenses|dist/accounting)/.+|Start Raven\.cmd|Read me\.txt|package\.json)\z') {
                    throw "Unexpected ZIP entry: $name"
                }
                foreach ($part in $name.Split('/')) {
                    if ($part -notmatch '^[A-Za-z0-9_.@ -]+\z' -or $part -match '[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)') {
                        throw "Unsafe ZIP entry: $name"
                    }
                }
                $total += $entry.Length
                if (!$entry.Length -or $total -gt 512MB) { throw 'Invalid package size.' }
                $path = [IO.Path]::Combine($Stage, $name)
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
                $out = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
                try {
                    $reader = $entry.Open()
                    try { $reader.CopyTo($out) } finally { $reader.Dispose() }
                    if ($out.Length -ne $entry.Length) { throw 'Incomplete ZIP entry.' }
                } finally { $out.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
    foreach ($file in 'Start Raven.cmd','accounting\Start Raven.cmd','accounting\server\start.ts',
                       'accounting\server\ledger.ts','package.json','dist\accounting\index.html') {
        if (![IO.File]::Exists("$Stage\$file")) { throw "Missing $file" }
    }
}

$data = if ($env:RAVEN_DATA_DIR) { $env:RAVEN_DATA_DIR } elseif ($env:AARA_DATA_DIR) { $env:AARA_DATA_DIR } else { "$env:LOCALAPPDATA\Aara" }
$root = (Get-RavenLocalPath $InstallRoot).TrimEnd('\')
$data = (Get-RavenLocalPath $data).TrimEnd('\')
if ($root.Length -lt 4 -or $root.Contains('%') -or $root.Contains('!') -or
    ($root+'\').StartsWith($data+'\', [StringComparison]::OrdinalIgnoreCase) -or
    ($data+'\').StartsWith($root+'\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Use a dedicated install folder separate from the data folder.'
}
$lock = Get-RavenLocalPath "$data\server.lock.sqlite"
try { $guard = [IO.File]::Open($lock, 'Open', 'Read', 'None') }
catch { throw 'Stop Raven and its service before updating. Workspace lock unavailable.' }
try {
    $port = if ($env:RAVEN_PORT) { $env:RAVEN_PORT } elseif ($env:AARA_PORT) { $env:AARA_PORT } else { 43771 }
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, [int]$port)
    $listener.ExclusiveAddressUse = $true
    try { $listener.Start() } catch { throw 'Raven port is busy. Stop the app first.' }
    finally { $listener.Stop() }

    $launcher = "$root\Start Raven.cmd"
    $current = $null
    $previous = $null
    if ([IO.File]::Exists($launcher)) {
        $lines = [IO.File]::ReadAllLines((Get-RavenLocalPath $launcher))
        if ($lines.Count -ne 5 -or $lines[0] -cne '@rem Raven managed 1') { throw 'Unmanaged launcher.' }
        foreach ($i in 1,2) {
            if ($i -eq 2 -and $lines[$i] -ceq '@rem none') { continue }
            if ($lines[$i] -cnotmatch '^@rem ([0-9.]+) ([A-Za-z0-9_-]+) ([A-F0-9]{64}) (build-[a-f0-9]{32})$') {
                throw 'Invalid release record.'
            }
            $record = @{ Version=[version]$Matches[1]; Format=$Matches[2]; Hash=$Matches[3]; Folder=$Matches[4]; Line=$lines[$i] }
            if ($i -eq 1) { $current = $record } else { $previous = $record }
        }
    } elseif (@(Get-ChildItem -LiteralPath $root -Force).Count) { throw 'Choose an empty install folder.' }
    if ($Rollback) {
        if (!$previous) { throw 'No prior managed build.' }
        if ($previous.Format -cne $current.Format) { throw 'Rollback blocked by data migration.' }
        $Package = "$root\$($previous.Folder)\release.zip"
        $Sha256 = $previous.Hash
        $Version = $previous.Version
        $Compatibility = $previous.Format
    } elseif ($current) {
        if ($Version -eq $current.Version -and $Sha256 -eq $current.Hash -and $Compatibility -ceq $current.Format) {
            return "Already installed: $Version"
        }
        if ($Version -le $current.Version) { throw 'Expected a newer version.' }
        if ($Compatibility -cne $current.Format -and !$AllowMigration) { throw 'Migration requires explicit approval.' }
    }
    $source = Get-RavenLocalPath $Package
    if ([IO.Path]::GetExtension($source) -ne '.zip') { throw 'Choose a ZIP package.' }
    $id = [guid]::NewGuid().ToString('N')
    $stage = "$root\pending-$id"
    $folder = "build-$id"
    $temp = "$root\launcher-$id.tmp"
    [void](New-Item -ItemType Directory -Path $stage)
    try {
        Expand-RavenRelease $source $Sha256 $stage
        $prior = if ($current) { $current.Line } else { '@rem none' }
        $lines = @('@rem Raven managed 1', "@rem $Version $Compatibility $($Sha256.ToUpperInvariant()) $folder",
                   $prior, '@echo off', ('"%~dp0' + $folder + '\Start Raven.cmd"'))
        [IO.File]::WriteAllLines($temp, [string[]]$lines, [Text.Encoding]::ASCII)
        [IO.Directory]::Move($stage, "$root\$folder")
        if ($current) { [IO.File]::Replace($temp, $launcher, "$root\prior-$id.cmd.bak") }
        else { [IO.File]::Move($temp, $launcher) }
        "Activated Raven $Version ($Compatibility) in $folder"
    } finally {
        if ([IO.Directory]::Exists($stage) -and [IO.Path]::GetDirectoryName($stage) -eq $root -and
            [IO.Path]::GetFileName($stage) -match '^pending-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $stage -Force -Recurse
        }
        if ([IO.File]::Exists($temp)) { Remove-Item -LiteralPath $temp -Force }
    }
} finally { $guard.Dispose() }
