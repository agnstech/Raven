# Recover Raven books

Before upgrading a workspace with company data that lacks the current quotation, purchase order, streamed load, advance or portal reference schema, Raven writes a verified `backups/pre-upgrade-<timestamp>.sqlite` snapshot. If this fails, startup stops. Check free space and folder permissions before trying again. This separate snapshot is unencrypted. To roll back, restore it into a new folder using the plain SQLite instructions below. Older releases may reject newer backups or misstate balances involving returns or custom accounts.

Raven checks at startup and every minute while running. Once a company exists, the first successful snapshot of each local calendar day is kept as `backups/books-YYYY-MM-DD.sqlite` beside `books.sqlite`. Changes after that snapshot are excluded until the next backup. Failures appear in the server console and retry every minute. Existing snapshots are never overwritten or automatically deleted. Check free space and keep a protected copy on another device.

**Settings → Access & backups** shows the daily snapshot and its file time. Use **Recheck** to validate the file again. If a daily file fails validation, first download and verify a fresh encrypted copy of your live books. Preserve the suspect snapshot separately, move it out of the backups folder and choose **Check now**. If the backup still fails, check available disk space and write access.

The data folder is RAVEN_DATA_DIR when set, followed by the legacy AARA_DATA_DIR. Defaults are %LOCALAPPDATA%\Aara on Windows, ~/Library/Application Support/Aara on macOS and $XDG_DATA_HOME/Aara or ~/.local/share/Aara on Linux.

Backups contain all companies. The owner passphrase verifier and MCP keys live separately in `access.sqlite`. A new recovery folder starts with open local access. Enable the owner passphrase again and create fresh keys for trusted clients.

## Download an encrypted copy

In **Settings → Access & backups**, choose **Download encrypted backup** to save all companies in one `.raven` file. Browser chat history is excluded. Use a unique passphrase of 12 to 256 printable characters and enter it twice. Spaces at the ends count when unlocking the file but do not count toward the minimum length. Keep the exact passphrase separately. Raven does not save it and cannot reset it for a lost backup.

Only that download is encrypted. Your live database, daily snapshots, **Download unencrypted copy of all books** SQLite files and recovered books remain unencrypted. Use a trusted computer with protected storage. Export and recovery use temporary plaintext files. An interrupted process can leave them behind.

Use **Verify backup** in the same panel for files up to 64 MiB. Supply the file and its backup passphrase. Raven decrypts in memory, checks the database and shows company and audit counts. To inspect the books, restore a separate copy. For files over 64 MiB, use offline recovery.

## Restore a .raven download in Raven

1. Keep Raven running and sign in with an owner passphrase. If local access is open, set a passphrase in **Settings → Access & backups** first. Make sure the folder containing your workspace is private, writable and supports hard links. Allow space for two unencrypted copies of the database.
2. In **Settings → Access & backups → Restore backup**, select the file, enter its backup passphrase and choose **Restore to new folder**. Raven verifies the backup and restores every company to a new `Raven-restored-…` folder beside the current workspace. Your original books stay open and unchanged. Later edits in either copy remain separate.
3. Check the company and audit counts. Copy the **New workspace folder** path before closing the dialog. If confirmation is interrupted, check beside the current workspace for a new recovery folder before retrying. An empty folder alone does not confirm success.
4. Save your work and stop Raven. Note the previous `RAVEN_DATA_DIR` setting. In PowerShell, run this from the package folder and paste the full folder path when prompted. Check that it points to the recovered copy before launching.

   ```powershell
   $recovered = Read-Host 'New workspace folder'
   if (Test-Path -LiteralPath (Join-Path $recovered 'books.sqlite') -PathType Leaf) {
       $env:RAVEN_DATA_DIR = $recovered
       .\Start Raven.cmd
   } else {
       Write-Warning 'Check the recovered folder path. Raven did not start.'
   }
   ```

5. Set an owner passphrase before using service mode. Check company names, balances and recent transactions against your records. This PowerShell setting applies only to launches from that session. For future launches, set the same path in the launch environment. To switch back, stop Raven, restore the previous setting (or unset it if previously absent) and restart.

## Recover a .raven download offline

1. Stop Raven and keep the original books intact. Create a separate, empty private folder on a filesystem that supports hard links, such as NTFS. Allow space for two unencrypted copies of the database during recovery.
2. From the `server` directory in an interactive terminal with Node.js 24.22 or newer, run the following command with your own paths. The second path names a **new file** in the folder you just created.

   ```sh
   node recover.ts "/path/to/Raven-123.raven" "/path/to/recovered/books.sqlite"
   ```

3. Enter your passphrase when prompted. Nothing appears as you type. Press Enter to continue or Ctrl+C to cancel. Never put the passphrase in the command. Recovery works without the server or a network connection.
4. Wait for confirmation. Recovery authenticates the encrypted file, then checks SQLite integrity, foreign keys and Raven records before creating the output. A wrong passphrase or damaged backup produces no recovered file. Existing files and SQLite sidecars are never replaced.
5. Set `RAVEN_DATA_DIR` to the absolute path of the recovered **folder**. Start Raven and verify companies, balances and recent transactions. Keep this setting for future launches. To go back, stop Raven and restore the previous setting.

## Restore a plain SQLite backup into a new folder

1. Stop Raven and leave the original data folder intact. Choose a trusted standalone snapshot. Never copy a live database for restore.
2. From the server directory with Node 24.22 or newer, run the following command using your own paths. The destination must be new, its parent must exist and the filesystem must support hard links.

   ```sh
   node backup.ts restore "/path/to/backups/books-2026-01-01.sqlite" "/path/to/recovered"
   ```

3. Wait for the success message. The command checks SQLite integrity, foreign keys, expected tables, columns and JSON before publishing books.sqlite. Failure can leave an empty folder. Use a fresh destination for another attempt.
4. Set RAVEN_DATA_DIR to the absolute recovered folder path in the environment used to launch Raven. Start Raven and verify companies, balances and recent transactions. Keep that setting for future launches. To return to the original books, stop Raven and restore the previous environment setting.
