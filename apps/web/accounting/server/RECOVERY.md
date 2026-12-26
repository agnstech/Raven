# Recover Raven books

Raven checks at startup and every minute while running. Once a company exists, the first successful snapshot of each local calendar day is kept as `backups/books-YYYY-MM-DD.sqlite` beside `books.sqlite`. Changes after that snapshot are excluded until the next backup. Failures appear in the server console and retry every minute. Existing snapshots are never overwritten or automatically deleted. Check free space and keep a protected copy on another device.

The data folder is RAVEN_DATA_DIR when set, followed by the legacy AARA_DATA_DIR. Defaults are %LOCALAPPDATA%\Aara on Windows, ~/Library/Application Support/Aara on macOS and $XDG_DATA_HOME/Aara or ~/.local/share/Aara on Linux.

## Restore into a new folder

1. Stop Raven and leave the original data folder intact. Choose a trusted standalone snapshot. Never copy a live database for restore.
2. From the server directory with Node 24.2 or newer, run the following command using your own paths. The destination must be new, its parent must exist and the filesystem must support hard links.

   ```sh
   node backup.ts restore "/path/to/backups/books-2026-01-01.sqlite" "/path/to/recovered"
   ```

3. Wait for the success message. The command checks SQLite integrity, foreign keys, expected tables, columns and JSON before publishing books.sqlite. Failure can leave an empty folder. Use a fresh destination for another attempt.
4. Set RAVEN_DATA_DIR to the absolute recovered folder path in the environment used to launch Raven. Start Raven and verify companies, balances and recent transactions. Keep that setting for future launches. To return to the original books, stop Raven and restore the previous environment setting.
