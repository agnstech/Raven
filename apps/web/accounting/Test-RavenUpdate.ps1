#requires -Version 5.1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$work = Join-Path ([IO.Path]::GetTempPath()) ('raven-update-' + [guid]::NewGuid().ToString('N'))
$oldData = $env:RAVEN_DATA_DIR
$oldPort = $env:RAVEN_PORT
$tool = "$PSScriptRoot\Update-Raven.ps1"
function New-Fixture([string]$Name, [string]$Extra) {
    $path = "$work\$Name.zip"
    $stream = [IO.File]::Open($path,'CreateNew','Write')
    try {
        $zip = [IO.Compression.ZipArchive]::new($stream,'Create')
        try {
            foreach ($file in 'Start Raven.cmd','accounting/Start Raven.cmd','accounting/server/start.ts',
                             'accounting/server/ledger.ts','package.json','dist/accounting/index.html',$Extra) {
                $writer = [IO.StreamWriter]::new($zip.CreateEntry($file).Open())
                try { $writer.Write("@echo $Name") } finally { $writer.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
    return @{ InstallRoot=$root; Package=$path; Sha256=(Get-FileHash -LiteralPath $path).Hash; Compatibility='books1' }
}
function Confirm-Rejection([scriptblock]$Action, [string]$Reason) {
    $before = if (Test-Path -LiteralPath $launcher) { [IO.File]::ReadAllText($launcher) }
    try { & $Action; throw 'Unexpected success' }
    catch { if ($_.Exception.Message -notmatch $Reason) { throw } }
    if ($before -and $before -cne [IO.File]::ReadAllText($launcher)) { throw 'Launcher changed on failure' }
}
$root = "$work\Raven App"
$launcher = "$root\Start Raven.cmd"
[void](New-Item -Path $work -ItemType Directory)
try {
    $env:RAVEN_DATA_DIR = "$work\books"
    [void](New-Item -Path $root,$env:RAVEN_DATA_DIR -ItemType Directory)
    $lock = "$work\books\server.lock.sqlite"
    [IO.File]::WriteAllText($lock,'lock')
    [IO.File]::WriteAllText("$work\books\books.sqlite",'unchanged')
    $socket = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    $socket.Start()
    try {
        $env:RAVEN_PORT = $socket.LocalEndpoint.Port
        $one = New-Fixture one 'licenses/test.txt'
        Confirm-Rejection { & $tool @one -Version 1.0 } 'port is busy'
    } finally { $socket.Stop() }
    $held = [IO.File]::OpenRead($lock)
    try { Confirm-Rejection { & $tool @one -Version 1.0 } 'lock unavailable' }
    finally { $held.Dispose() }
    $bad = New-Fixture bad 'accounting/../../escape.txt'
    Confirm-Rejection { & $tool @bad -Version 1.0 } 'Unsafe ZIP'
    $bad.Sha256 = '0'*64
    Confirm-Rejection { & $tool @bad -Version 1.0 } 'mismatch'
    & $tool @one -Version 1.0
    & $tool @one -Version 1.0
    $two = New-Fixture two 'licenses/test.txt'
    & $tool @two -Version 2.0
    if ((& $launcher) -ne 'two') { throw 'Wrong build' }
    $oldBuild = ([IO.File]::ReadAllLines($launcher)[2] -split ' ')[-1]
    $archive = "$root\$oldBuild\release.zip"
    [IO.File]::AppendAllText($archive, 'corrupted')
    Confirm-Rejection { & $tool -InstallRoot $root -Rollback } 'mismatch'
    [IO.File]::Copy($one.Package, $archive, $true)
    & $tool -InstallRoot $root -Rollback
    if ((& $launcher) -ne 'one') { throw 'Wrong rollback' }
    $two.Compatibility = 'books2'
    Confirm-Rejection { & $tool @two -Version 2.0 } 'Migration requires'
    & $tool @two -Version 2.0 -AllowMigration
    Confirm-Rejection { & $tool -InstallRoot $root -Rollback } 'Rollback blocked'
    if ([IO.File]::ReadAllText("$work\books\books.sqlite") -ne 'unchanged') { throw 'Data changed' }
    if (Test-Path -LiteralPath "$root\escape.txt") { throw 'ZIP escaped' }
    'Raven update tests passed.'
} finally {
    $env:RAVEN_DATA_DIR = $oldData
    $env:RAVEN_PORT = $oldPort
    if ((Split-Path -Parent $work) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
        (Split-Path -Leaf $work) -match '^raven-update-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
