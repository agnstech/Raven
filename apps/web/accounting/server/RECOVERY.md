# Recover Raven books

Before upgrading a workspace with company data that lacks the current quotation, purchase order, streamed load, advance or portal reference schema, Raven writes a verified `backups/pre-upgrade-<timestamp>` snapshot. It uses the automatic backup setting in effect before the upgrade. If this fails, startup stops. Check free space, folder permissions and Windows account access before trying again. To roll back, restore the snapshot into a new folder using the instructions for its file extension. Older releases may reject newer backups or misstate balances involving returns or custom accounts.

Raven checks at startup and every minute while running. Once a company exists, the first successful snapshot of each local calendar day is kept in the `backups` folder beside `books.sqlite`. The default is `books-YYYY-MM-DD.sqlite`. With automatic encryption enabled, look for `books-YYYY-MM-DD-<identifier>.raven`. Changes after that snapshot are excluded until the next backup. Failures appear in the server console and retry every minute. Existing snapshots are never overwritten or automatically deleted. Check free space and keep a protected copy on another device.

**Settings → Access & backups** shows the daily snapshot and its file time. Use **Recheck** to validate the file again. If a daily file fails validation, first download and verify a fresh encrypted copy of your live books. Preserve the suspect snapshot separately, move it out of the backups folder and choose **Check now**. If the backup still fails, check available disk space and write access.

The data folder is RAVEN_DATA_DIR when set, followed by the legacy AARA_DATA_DIR. Defaults are %LOCALAPPDATA%\Aara on Windows, ~/Library/Application Support/Aara on macOS and $XDG_DATA_HOME/Aara or ~/.local/share/Aara on Linux.

Backups contain all companies. The owner passphrase verifier and MCP keys live separately in `access.sqlite`. A new recovery folder starts with open local access. Enable the owner passphrase again and create fresh keys for trusted clients.

## Encrypt automatic backups on Windows

1. Sign in as the owner in **Settings → Access & backups**. Set an owner passphrase first if local access is open. Choose **Turn on encryption** and enter a separate backup passphrase twice. Save the exact passphrase outside this PC.
2. Check for **Encrypted daily backup verified**. Raven makes and verifies a new copy before it switches the setting. **Change backup passphrase** makes another copy, even on the same day. Each older file still needs the passphrase used to create it. Prior plain files remain plain.
3. Use **Verify backup** or the offline recovery tool with the backup passphrase on the destination PC. You do not need the original Windows account for recovery. The restored books start with open local access and plain automatic backups. Configure both protections again.
4. **Turn off encryption** returns automatic copies to plain SQLite. This is required before removing the owner passphrase. Current and earlier encrypted files remain encrypted.

For unattended backups, Raven stores the backup passphrase in `access.sqlite` protected with [Windows DPAPI for the current user](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata). Software running under that account can also use DPAPI. Keep the workspace files together. Do not delete or replace `access.sqlite`, which holds the owner and automatic backup settings. Use the same Windows user profile for the desktop and service, with Windows PowerShell available. If the protected passphrase cannot be read, daily backups fail and an upgrade needing a snapshot stops. Return to the original account or, if Raven can open, sign in as owner and set a new backup passphrase. Keep the original passphrase for earlier files.

## Encrypt the live books on Windows

1. Use the current Windows package with its bundled SQLite driver. Keep a verified backup on a separate device. Enable automatic backup encryption first. Allow free disk space for at least two more database copies and memory for several copies of the database during verification. A Windows test with a 190 MiB database used about 1.2 GiB of peak process memory across conversion and recovery.
2. As owner, select **Settings → Access & backups → Encrypt live books**. Choose a separate live passphrase and store it outside the workspace. You need it for offline recovery. The owner, backup and live passphrases serve different purposes.
3. Save work in all sessions, close the tabs and stop Raven with Ctrl+C in its console. Start the current build again under the same Windows account. Refreshing the browser alone will not apply a change.
4. Confirm **Live books encrypted**. The server uses [SQLite3 Multiple Ciphers](https://utelle.github.io/SQLite3MultipleCiphers/docs/ciphers/cipher_sqlcipher/) in SQLCipher mode and DPAPI to unlock the books automatically. Use Raven to open the file. Keep the bundled driver and avoid older builds. Plain database downloads are blocked. You can still export reports and download encrypted backups.
5. To return to plain SQLite, choose **Decrypt live books** and restart. After that, you can disable automatic backup encryption. You can cancel either scheduled change before shutdown.

Raven takes a verified `backups/pre-conversion-<id>.raven` snapshot under the current automatic backup passphrase before conversion. It checks records, audit history and database integrity before replacing the file. Earlier plain files and recoverable disk remnants may still exist. Browser storage, access settings, exports and recovered copies are outside live encryption. Restrict the Windows account and protect the disk. Programs running as that user can also use DPAPI.

### If a change fails at startup

Keep the workspace together, including any SQLite journals. Check disk space, account access and folder permissions. Retry with the same build. To cancel before replacement, stop Raven and run this in an interactive terminal from the extracted package. Enter your **owner** passphrase when prompted.

```powershell
node accounting/server/recover.ts --cancel-live-change "C:\private\raven-data"
```

After replacement, restart Raven to complete verification. Cancellation is refused at this stage. An interrupted decryption may leave a plain temporary copy in a `.live-*` folder. Protect it along with the workspace.

### Recover encrypted live books on another PC

Stop the original server. Preserve the entire folder and work from a copy, including any journal files. Use the current Windows package on a trusted PC. Choose a new file in a separate private directory with space for two plain copies. Enter the **live books** passphrase at the hidden prompt.

```powershell
node accounting/server/recover.ts --live "C:\private\raven-data" "C:\private\recovered\books.sqlite"
```

The new file is unencrypted. Open the recovered directory locally with `RAVEN_DATA_DIR`, verify totals and audit history, then set access and encryption again. If you lose the live passphrase and access to the original Windows profile, recover a verified `.raven` backup using its own passphrase.

## Download an encrypted copy

In **Settings → Access & backups**, choose **Download encrypted backup** to save all companies in one `.raven` file. Browser chat history is excluded. Use a unique passphrase of 12 to 256 printable characters and enter it twice. Spaces at the ends count when unlocking the file but do not count toward the minimum length. Keep the exact passphrase separately. Raven does not save it and cannot reset it for a lost backup.

This one-time download has its own protection. Plain SQLite downloads and recovered books are unencrypted. Use a trusted computer with protected storage. Plain exports and recovery use temporary plaintext files. An interrupted process can leave them behind.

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
       & '.\Start Raven.cmd'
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
