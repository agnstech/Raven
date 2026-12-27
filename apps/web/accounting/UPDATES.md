# Managed Windows ZIP updates

Use Windows PowerShell 5.1 with a trusted copy of Update-Raven.ps1 outside the checkout and outside the install folder. This procedure works with an existing Raven workspace that has already been started and stopped. Keep Node 24.22 or newer installed.

## Prepare once

1. Verify a recent encrypted backup, keep the recovery passphrase separately and save work. Stop Raven, including any Windows service. Disable automatic service restarts during maintenance.
2. Use the same Windows account and environment as Raven. The updater reads RAVEN_DATA_DIR, then AARA_DATA_DIR, then %LOCALAPPDATA%\Aara. Port precedence is RAVEN_PORT, AARA_PORT, then 43771. Use an absolute data path. The updater requires an existing server.lock.sqlite, holds it open exclusively for reading and checks the loopback port. It never opens books.sqlite or runs a migration.
3. Choose a new empty, owner-controlled folder on a local fixed NTFS drive separate from the data tree. Avoid linked directories and paths containing percent or exclamation marks. Keep the original installation intact. Do not point this script at an existing unmanaged launcher.
4. Obtain the numeric release version, SHA-256 pin and compatibility identifier together from a trusted release authority independently of the local ZIP. Never generate the expected pin from the package awaiting installation. Protect the script, pins, scheduled task and managed folder from other writers. A hash alone cannot establish publisher identity.

## Install and update

Bootstrap with the current known-good ZIP so it becomes the rollback target. Replace the example version and compatibility values with trusted release metadata. Enter the independently verified 64-digit hex digest when prompted.

```powershell
$root = 'C:\RavenManaged'
New-Item -ItemType Directory -Path $root
$pin = Read-Host 'Trusted SHA-256'
& C:\RavenTools\Update-Raven.ps1 -InstallRoot $root -Package C:\Releases\Raven-1.0.0.zip -Version 1.0.0 -Compatibility books1 -Sha256 $pin
```

Use Start Raven.cmd in the managed folder for subsequent launches. Existing shortcuts and services remain unchanged. Keep the same data directory and port when launching. Never start a retained build directly against migrated books.

For automatic staging and activation, run the same command for a newer version from an owner-controlled scheduled task during downtime. Use powershell.exe with -NoProfile -NonInteractive -File and literal trusted arguments, including the new pin. Keep -AllowMigration out of unattended tasks. No task is registered by these scripts. No downloads, package discovery, app shutdown or app startup occur. Repeating the active version, pin and compatibility is a no-op. A busy app or failed check returns an error. Retry after addressing the cause.

Each successful run verifies a locked local ZIP, stages its contents in a fresh folder, checks required entry points and switches the managed launcher using a same-volume file replacement. The first three launcher lines record the format, active release and previous release. Each build retains its ZIP. Reserve space for both the expanded build and ZIP on every change. Older builds and launcher backups are retained. A failed activation may leave an unused build folder. The updater does not smoke-test package code.

## Roll back one release

Stop Raven and verify backups again. Run the following under the same account and environment.

```powershell
& C:\RavenTools\Update-Raven.ps1 -InstallRoot C:\RavenManaged -Rollback
```

Rollback rechecks the previous ZIP against the recorded pin and extracts it afresh. The formerly active build then becomes the previous one. Rollback switches software only. It does not undo edits, restore databases or reverse encryption changes.

Use matching compatibility identifiers only when the release authority confirms both builds can safely read and write the same books, access database and encryption settings. The updater relies on this declaration and cannot infer compatibility from a ZIP. If compatibility is unknown, stop. A changed identifier requires a manually reviewed update with -AllowMigration after testing recovery. Rollback across that boundary is blocked even before first launch. Use the release-specific recovery procedure with a verified pre-upgrade backup in a separate workspace if necessary. Preserve the newer data for reconciliation.

## Synthetic test

Run .\Test-RavenUpdate.ps1 beside the updater. It uses a temporary workspace, a loopback test port and generated ZIPs whose launchers only print fixture names. It does not use an installed Raven launcher or company data.
