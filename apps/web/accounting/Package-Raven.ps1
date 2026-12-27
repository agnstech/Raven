#requires -Version 5.1
# After vp run build:accounting, run .\Package-Raven.ps1 -OutputPath C:\Releases\Raven.zip
param([Parameter(Mandatory)][string]$OutputPath, [string]$BuildPath)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$outputFile = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
if ([IO.Path]::GetExtension($outputFile) -ne '.zip' -or (Test-Path -LiteralPath $outputFile)) {
    throw 'Choose a new .zip file in an existing folder.'
}

$web = Split-Path -Parent $PSScriptRoot
$dist = if ($BuildPath) { (Get-Item -LiteralPath $BuildPath -Force).FullName } else { Join-Path $web 'dist\accounting' }
$files = [ordered]@{}
function Add-PackageFile([string]$Name, [string]$Path) {
    $file = Get-Item -LiteralPath $Path -Force
    if ($file.PSIsContainer -or !$file.Length -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected a nonempty regular file for $Name"
    }
    $files.Add($Name, [IO.File]::ReadAllBytes($file.FullName))
}

foreach ($folder in @($PSScriptRoot, "$PSScriptRoot\server", "$PSScriptRoot\server\gst", "$PSScriptRoot\assistant",
                      (Split-Path -Parent $dist), $dist, "$dist\.vite", "$dist\assets")) {
    if ((Get-Item -LiteralPath $folder -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Refusing linked directory $folder"
    }
}

$index = Get-Item -LiteralPath "$dist\index.html"
foreach ($source in Get-ChildItem -LiteralPath $PSScriptRoot -File) {
    if ($source.Name -match '\.(tsx?|css|html)$' -and $source.Name -notmatch '\.test\.tsx?$' -and
        $source.LastWriteTimeUtc -gt $index.LastWriteTimeUtc) {
        throw "$($source.Name) is newer than the build. Run vp run build:accounting first."
    }
}

$runtime = @(
    'README.md', 'Start Raven.cmd', 'books.ts', 'agent.ts', 'chat.ts', 'costing.ts', 'draft.ts',
    'idleLock.ts', 'dayBook.ts', 'purchaseCapture.ts', 'voucherResult.ts', 'changes.ts', 'members.ts',
    'server/memberAccess.test.ts', 'server/memberLedger.test.ts', 'server/memberHttp.test.ts',
    'recurring.ts', 'server/recurring.test.ts', 'server/gstLookup.ts', 'server/gstLookup.test.ts',
    'ewayAddress.ts','server/gst/gstinApi.ts','server/gst/service.ts','server/gstinApi.test.ts',
    'server/capture.ts', 'server/capture.test.ts', 'server/idleLock.test.ts',
    'server/openingImport.test.ts', 'gstin.ts', 'portal.ts', 'server/portal.test.ts', 'yearEnd.ts', 'server/yearEnd.test.ts', 'financialStatements.ts', 'gst.ts', 'inventory.ts', 'notes.ts', 'quotations.ts',
    'reconciliation.ts', 'vouchers.ts', 'purchaseOrders.ts', 'allocation.ts', 'ravenGuide.ts',
    'server/advances.ts', 'advances.ts', 'server/advances.test.ts',
    'server/workspace.ts', 'server/booksJson.ts', 'bookPages.ts', 'ownerSessions.ts', 'server/purchaseOrders.ts', 'server/purchaseOrders.test.ts',
    'inventoryReconciliation.ts', 'server/inventoryReconciliation.test.ts', 'server/changes.test.ts',
    'server/workspace.test.ts', 'server/allocation.test.ts',
    'assistant/adapter.mjs', 'assistant/adapter.test.mjs', 'assistant/README.md', 'assistant/SKILL.md',
    'server/access.ts', 'server/backup.ts', 'server/backupMirror.ts', 'server/http.ts', 'server/inventory.ts',
    'irnRequest.ts', 'server/irnRequest.test.ts',
    'fulfillment.ts', 'server/fulfillment.ts', 'server/fulfillment.test.ts', 'server/warehouses.test.ts',
    'server/fiscalNumbering.test.ts', 'server/approval.test.ts', 'Update-Raven.ps1','UPDATES.md',
    'migration.ts', 'contactImport.ts', 'server/migration.test.ts', 'monthClose.ts',
    'server/gst/receipt.ts', 'ewayChange.ts', 'portalReview.ts', 'ewayTransport.ts',
    'server/liveBooks.ts', 'server/liveBooks.test.ts', 'server/booksDatabase.ts',
    'server/backupCipher.ts', 'server/windowsProtection.ts', 'server/dailyProtection.test.ts',
    'server/ledger.ts', 'server/notes.ts', 'server/protectedBackup.ts', 'server/providers.ts',
    'server/reconciliation.ts', 'server/recover.ts', 'server/RECOVERY.md', 'server/start.ts',
    'server/style.ts', 'server/vouchers.ts', 'server/backup.test.ts', 'server/costing.test.ts',
    'server/inventory.test.ts', 'server/ledger.test.ts', 'server/notes.test.ts',
    'server/protectedBackup.test.ts', 'server/providers.test.ts', 'server/quotations.test.ts',
    'server/reconciliation.test.ts', 'server/vouchers.test.ts'
)
foreach ($name in $runtime) {
    Add-PackageFile "accounting/$name" "$PSScriptRoot\$name"
}
$driver = 'accounting/node_modules/better-sqlite3-multiple-ciphers'
foreach ($relative in (& "$PSScriptRoot\Install-RavenSqlite.ps1")) {
    $path = $relative.Replace('\', '/')
    Add-PackageFile "$driver/$path" "$web/$driver/$path"
}
Add-PackageFile 'licenses/T3.txt' "$web\..\..\LICENSE"
Add-PackageFile 'licenses/Inter.txt' "$web\node_modules\@fontsource-variable\inter\LICENSE"
Add-PackageFile 'licenses/bundle.md' "$dist\.vite\license.md"
$pdf = Join-Path $web 'node_modules\pdfjs-dist'
foreach ($file in @('LICENSE','cmaps/LICENSE','standard_fonts/LICENSE_FOXIT','standard_fonts/LICENSE_LIBERATION',
                    'wasm/LICENSE_JBIG2','wasm/LICENSE_OPENJPEG','wasm/LICENSE_PDFJS_JBIG2','wasm/LICENSE_PDFJS_OPENJPEG')) {
    Add-PackageFile ("licenses/pdfjs/" + $file) (Join-Path $pdf $file)
}

# Follow Vite's relative chunk and font references. Ignore unreferenced files from older builds.
function Add-WebAsset([string]$Name) {
    $entry = "dist/accounting/$Name"
    if ($files.Contains($entry)) { return }
    Add-PackageFile $entry "$dist\$Name"
    if ($Name.EndsWith('.woff2')) { return }
    $content = [Text.Encoding]::UTF8.GetString($files[$entry])
    $pattern = '["''`(](?:\./(?:assets/)?|(?=imageCompression\.worker-))([a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{8}\.(?:js|css|woff2))["''`)]'
    foreach ($ref in [regex]::Matches($content, $pattern)) {
        Add-WebAsset "assets/$($ref.Groups[1].Value)"
    }
}
Add-WebAsset 'index.html'
foreach ($chunk in 'Assistant', 'ComposerImageThumbnail', 'markdownPipeline', 'imageCompression.worker') {
    if (!($files.Keys -like "dist/accounting/assets/$chunk-*.js")) {
        throw "Missing Chat asset $chunk. Check the build before packaging Raven."
    }
}
# Font maps, standard fonts and decoders are loaded by name inside the PDF worker.
foreach ($file in Get-ChildItem -LiteralPath "$dist\assets" -File) {
    if ($file.Name -cmatch '^(pdf\.worker\.min\.mjs|[\w-]+\.(bcmap|pfb|ttf)|(?:jbig2|openjpeg)_nowasm_fallback\.js)$') {
        Add-PackageFile ("dist/accounting/assets/" + $file.Name) $file.FullName
    }
}
foreach ($asset in @('pdf.worker.min.mjs','LiberationSans-Regular.ttf','Adobe-CNS1-UCS2.bcmap',
                     'openjpeg_nowasm_fallback.js','jbig2_nowasm_fallback.js')) {
    if (!$files.Contains("dist/accounting/assets/$asset")) { throw "Missing PDF asset $asset" }
}
foreach ($type in 'js', 'css') {
    if (!($files.Keys -like "dist/accounting/assets/index-*.$type")) {
        throw "Missing Raven $type entry. Run vp run build:accounting first."
    }
}

$files['package.json'] = [Text.Encoding]::UTF8.GetBytes('{"type":"module","private":true}' + "`r`n")
$files['Start Raven.cmd'] = [Text.Encoding]::UTF8.GetBytes(
    '@echo off' + "`r`n" + 'call "%~dp0accounting\Start Raven.cmd"' + "`r`n`r`n")
$files['Read me.txt'] = [Text.Encoding]::UTF8.GetBytes(
    'Extract this folder first. Use Node 24.22 or newer. Double-click Start Raven.cmd on Windows. ' +
    'Keep the bundled accounting\node_modules folder for live encryption. See accounting\server\RECOVERY.md for offline recovery. ' +
    'Keep the console open while working. Instructions and limits are in accounting\README.md. ' +
    'This package contains no company records. Your private books stay in %LOCALAPPDATA%\Aara ' +
    'unless RAVEN_DATA_DIR or AARA_DATA_DIR is set.' + "`r`n`r`n")

$stream = [IO.File]::Open($outputFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
    $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in $files.Keys) {
            $entry = $zip.CreateEntry($name).Open()
            try { $entry.Write($files[$name], 0, $files[$name].Length) }
            finally { $entry.Dispose() }
        }
    } finally { $zip.Dispose() }
} catch {
    $stream.Dispose()
    [IO.File]::Delete($outputFile)
    throw
} finally { $stream.Dispose() }
Get-Item -LiteralPath $outputFile
