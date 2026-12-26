#requires -Version 5.1
# Keep native code out of the browser build and the repository. No package lifecycle scripts run.
$ErrorActionPreference = 'Stop'
$name = 'better-sqlite3-multiple-ciphers'
$version = '13.2.0'
$expected = 'e85mBgBIA79uJqct6E/QwqPEVVLihiEpV2dEH5J9b1L1hyZQOegR1XBfa68l0fbvqk2oCpmPQOz6R44x+BOOLg=='
$target = Join-Path $PSScriptRoot "node_modules\$name"
$stage = Join-Path ([IO.Path]::GetTempPath()) ("raven-driver-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    & npm.cmd pack "$name@$version" --ignore-scripts --prefer-offline --silent --pack-destination $stage | Out-Null
    if ($LASTEXITCODE) { throw "Could not fetch $name@$version" }
    $archive = Join-Path $stage "$name-$version.tgz"
    $sha = [Security.Cryptography.SHA512]::Create()
    try {
        $hash = [Convert]::ToBase64String($sha.ComputeHash([IO.File]::ReadAllBytes($archive)))
        if ($hash -cne $expected) { throw 'Unexpected SQLite driver archive. Installation stopped.' }
    } finally { $sha.Dispose() }
    & tar.exe -xf $archive -C $stage package/package.json package/LICENSE package/lib package/prebuilds/win32-x64.node package/prebuilds/win32-arm64.node
    if ($LASTEXITCODE) { throw 'Unable to extract the SQLite driver.' }
    $source = Join-Path $stage 'package'
    foreach ($file in Get-ChildItem -LiteralPath $source -File -Recurse) {
        $relative = $file.FullName.Substring($source.Length + 1)
        $filePath = Join-Path $target $relative
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($filePath)) | Out-Null
        if (!(Test-Path -LiteralPath $filePath) -or (Get-FileHash -LiteralPath $filePath).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
            Copy-Item -LiteralPath $file.FullName -Destination $filePath -Force
        }
        $relative
    }
} finally {
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
        [IO.Path]::GetFileName($stage) -match '^raven-driver-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
