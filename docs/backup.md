# iCloud backup and restore

> Current XCTest/XCUITest commands are in [development.md](development.md); the [requirement map](ios-validation.md) links the original scenarios to their maintained tests.

Orot keeps its own encrypted backup in the user's **CloudKit private database** (zone `OrotBackupZone`). Orot starts, schedules, and observes these backups itself, so the **Settings > 백업과 복구** screen reports the app's own last successful backup, waits, and errors. Files are encrypted on the iPhone before upload; iCloud stores only ciphertext and the metadata needed to find snapshots. This is a point-in-time backup, not live synchronization between devices.

The app restores this backup only where it has no database: on a first run (a new iPhone or a reinstall) and from the stored-records screen when the database file is missing. Restoring a different point in time over existing records, choosing among several backups, and a recovery code are planned for a later release.

## What is backed up

Each backup is a **snapshot**: one consistent copy of the database plus references to the files it needs. Unchanged files are uploaded once and shared by later snapshots.

| Data                                                                                                                                                                                              | Source on the iPhone                                                                        | In the snapshot                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Health, symptom, medication, appointment, encounter, source, evidence, transcript, question, visit-brief, agent memory and workflow records, HealthKit imports and checkpoints, embedding vectors | Encrypted `orot-secure.db` (SQLCipher)                                                      | A database export taken by the app's JavaScript runtime while the database is open |
| Consultation recordings                                                                                                                                                                           | `Application Support/Recordings` (UUID-named `.m4a`, `.caf`)                                | Encrypted file blobs                                                               |
| Medical documents                                                                                                                                                                                 | `Application Support/MedicalDocuments` (UUID-named `.pdf`, `.txt`, `.jpg`, `.heic`, `.png`) | Encrypted file blobs                                                               |
| Meal photos and thumbnails                                                                                                                                                                        | `Application Support/MealPhotos` (UUID-named `.jpg`, `.thumb.jpg`)                          | Encrypted file blobs                                                               |

Not backed up: provider choice and OpenAI credentials (`ThisDeviceOnly` Keychain items; sign in again after a restore), the date records were last seen on this iPhone (see [Date records were last seen](#date-records-were-last-seen)), live Calendar contents and OS permission grants (EventKit and HealthKit stay managed by iOS), temporary transcription and sharing files, and downloaded speech or embedding models in `Caches`.

A single file too large for one CloudKit save (more than about **12.5 GiB**, 399 parts of 32 MiB) is left out of every snapshot instead of failing each run. The backup still succeeds; the screen shows how many files were left out after that success, without a badge or notification.

### Retention

Per installation, Orot keeps the union of the newest three snapshots, the last snapshot of each of the seven calendar days including today, and the last snapshot of each of the four calendar weeks including this week. Days and weeks use the local time zone, and weeks start on Monday. After a new snapshot commits, Orot attempts to remove expired snapshots of that installation and blobs no longer referenced. A record or photo deleted on the iPhone can remain in older snapshots for more than four weeks, or indefinitely: the newest three snapshots are kept regardless of age, cleanup may fail, and one installation does not expire another installation's snapshots. No cleanup starts without a new successful backup. Blobs younger than 24 hours are not removed, so another device's upload in progress is not broken.

## Encryption and keys

Backup files are encrypted with a backup key that lives in **iCloud Keychain** as a synchronizable item, so a reinstall or a new iPhone signed in to the same Apple Account can open earlier backups. Synchronizable items cannot use a `ThisDeviceOnly` class, so the key uses `WhenUnlocked`: it is readable only while the iPhone is unlocked. Staging and encryption therefore run only while unlocked; only the upload of already encrypted files may continue after the iPhone locks. The app never updates or deletes this item, because Apple applies those changes to every synced copy. Without iCloud Keychain, opening the backup on a new iPhone will need the recovery code planned for a later release.

The SQLCipher database key is separate and is not uploaded.

## When backups run

Automatic backup is on by default and can be turned off in **백업과 복구**. A backup runs only when there are changes not yet in a snapshot.

| Trigger              | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaving the app      | The app moves to the background; at most once every 30 minutes                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Returning to the app | The app becomes active again                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Daily task           | A `BGProcessingTask` (`<bundle id>.icloud-backup`) that iOS runs when it chooses, usually overnight while charging. It only wakes the app's runtime; the JavaScript side exports the database and runs the backup. A launch by the task posts its start event before JavaScript listens, so once the database is open the app asks native code (`hasBackgroundTask`) for a task still waiting and runs it then. A task whose app never opens the database stays open until iOS expires it and ends as failed. |
| **지금 백업**        | The user taps the button on the screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Automatic runs use **Wi-Fi only** and wait, in this order, for: the iPhone to be unlocked, a network, Wi-Fi instead of cellular, Low Data Mode off, and Low Power Mode off. The screen shows which wait applies. **지금 백업** on cellular asks first and then backs up over cellular.

When the iCloud account changes, automatic backups stop until the user chooses on the screen to back up to the new account.

## Status and notices

The app stores its backup status in `Application Support/ICloudBackup/status.json`: whether automatic backup is on, the last success and its counts (including files left out for size), the last error code, when unbacked changes began, and when each notice was last shown. The file holds no health data or file names.

The screen shows one state with an icon and text, never color alone, plus the actions for that state. Error states:

| Code                           | Meaning                                                           | Action on the screen        |
| ------------------------------ | ----------------------------------------------------------------- | --------------------------- |
| `icloudSignedOut`              | No Apple Account signed in to iCloud                              | Open Settings               |
| `icloudRestricted`             | iCloud is restricted (for example by Screen Time or a profile)    | None; explained in text     |
| `icloudTemporarilyUnavailable` | iCloud is temporarily unavailable                                 | None; retried automatically |
| `network`                      | The network failed during the backup                              | None; retried automatically |
| `quotaExceeded`                | iCloud storage is full                                            | Open Settings, Retry        |
| `deviceStorage`                | Not enough free space on the iPhone to stage                      | Retry                       |
| `keyUnavailable`               | The backup key could not be read from iCloud Keychain             | Retry                       |
| `accountChanged`               | The iCloud account changed                                        | Back up to this account     |
| `failed`                       | Any other failure; the screen shows a plain message, not the code | Retry                       |

Waits (`locked`, `network`, `waitingWifi`, `lowData`, `lowPower`) are shown as states that resolve by themselves. `retryLater` and `limitExceeded` are internal codes shown like `network`. A deleted backup zone (`zoneMissing`) shows as the `zoneReset` state with a back-up-now action. Only writing a backup creates the zone. The first-run lookup, account checks and restores only read, so after the user removes Orot's data in iCloud settings a lookup finds no backup and does not bring the zone back (host-tested with an account double; real CloudKit behavior not yet verified).

The settings row shows a needs-attention badge (icon and text) for errors that need the user and when changes have been waiting for more than 72 hours. Local notifications are sent for `quotaExceeded`, `icloudSignedOut`, `deviceStorage`, `keyUnavailable`, and for changes not backed up after 72 hours. Each cause repeats at most every 7 days, and at most one notice is sent per day. No notices are sent while automatic backup is off.

## Device backup

The database, recordings and meal photos are eligible for Apple's iOS device backup: permanent recordings keep complete file protection with `isExcludedFromBackup` set to `false`. Original medical documents and photos sent in a conversation are excluded from every device backup on purpose. Medical documents are covered by the app's own backup above; conversation photos are in no backup. Orot does not depend on the device backup; the app's own backup is the supported path in a build that has it.

The database key uses the `kSecAttrAccessibleWhenUnlocked` class, so whether the records open on **another** iPhone depends on the kind of backup. The answers come from Apple's documentation and the code. None is verified on a device (M1 to M3 in [Real-account verification](#real-account-verification)):

| Device backup                    | Records open on another iPhone                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iCloud                           | No. [The key can be restored only to the iPhone it came from](https://support.apple.com/guide/security/security-of-icloud-backup-sec2c21e7f49/web). Not verified on a device. |
| Computer, encrypted              | Expected yes. [The key migrates with an encrypted backup](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlocked). Not verified on a device.       |
| Computer, not encrypted          | No. [The key migrates only if a backup password is set](https://support.apple.com/en-gb/guide/security/sec6483d5760/web). Not verified on a device.                           |
| Direct iPhone-to-iPhone transfer | Not known. Apple's documentation does not say what happens to the key.                                                                                                        |

To move to a new iPhone, use an encrypted computer backup, or Orot's own iCloud backup in a build that has it:

1. On the old iPhone, open Orot while it is unlocked and check that the records are shown. This start also moves an older device-only key to the class that can migrate.
2. Keep separate copies of imported medical documents and of photos sent in a conversation.
3. Connect the old iPhone to a Mac or PC, turn on [**Encrypt local backup**](https://support.apple.com/en-us/108353) (`로컬 백업 암호화`), keep the password, and back up.
4. Restore that backup to the new iPhone. It replaces what is on the new iPhone.
5. Keep the old iPhone until the records open on the new one.

In a build without Orot's own backup, **백업과 복구** always shows this advice. When a database arrives without its key, the stored-records screen shows it too, and suggests an iCloud device restore only for a backup made on the same iPhone while its records opened.

### Database key and partial restore at startup

Before opening the database, the app migrates the database key's Keychain accessibility from `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` to `kSecAttrAccessibleWhenUnlocked`. The update preserves the exact key bytes and keeps the key unavailable while locked; the app reads the item back and verifies its value format and accessibility. If the migration fails, the app retries it on the next launch without rotating the SQLCipher key. A separate device-only initialization marker permits retrying an interrupted first database creation with the same key; that marker cannot authorize creating a replacement for a missing restored database unless the person confirms Start fresh, described below. See Apple's [unlocked-only Keychain class](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlocked) and [`ThisDeviceOnly` class](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly).

If the main database is absent but a WAL, shared-memory, or journal sidecar remains, Orot treats the files as a partial restore. It does not generate a key or open the sidecar as a fresh database. If a key exists but the database is absent, Orot also stops unless the device-only marker confirms that first-run creation was interrupted; in that case it retries with the same key. Missing data never triggers key rotation or empty-database replacement. iOS keeps Keychain items when an app is deleted, so reinstalling Orot on the same device reaches the same stop. Startup then shows a stored-records screen. For this missing-file case, and only after explicit confirmation, Start fresh returns the marker to `pending` so the first-run path creates an empty database with the same key. A database or sidecar that reappears before confirmation is never replaced. If a database is present without its key, the app stops before opening it instead of showing an empty database.

**Starting fresh without the key.** The stored-records screen also offers Start fresh, after one confirmation, when the database is present without its key and when only the `ready` marker is left. Nothing is deleted:

1. The app reads the key again. If it is there, nothing is moved and the existing records open. If the Keychain cannot be read, for example while the iPhone is locked, the attempt fails and nothing changes: an unreadable key is not a missing key. Native code repeats this check directly before the first move.
2. The marker is set to `pending`. If the move then fails, the marker gets its earlier value back. When no database is left, the marker is set only after step 3, because it alone keeps the next start from opening an empty database beside the old files.
3. The database and its sidecars are moved to `Application Support/PreservedBeforeRestore/<time>/database`. `MealPhotos`, `MedicalDocuments`, `ConversationSentPhotos` and `Recordings` are moved to the same `<time>` folder, because an empty database names none of their files: the app would remove the photos and documents, and the recordings would stay unseen and be copied into every new backup. `RecordingCaptures` and `RecordingDeletionStaging` stay where they are. A take in `RecordingCaptures` is not removed, and one that was already stopped is offered for saving again. A recording in `RecordingDeletionStaging` is one the person had already chosen to delete, and the next time the recording list opens, that deletion is finished.
4. The first-run path creates a new key and an empty database.

Until everything is moved, the folder is named `<time>.moving`. Its rename finishes the move. When the app ends earlier, the next check of the database file puts everything back before anything else looks for it, so a start finds either the earlier state or the finished one. Nothing is ever placed over an existing file: if another database is in place by then, everything already moved stays kept; otherwise the database goes back with its sidecars, and only a file whose name is in use again stays kept. When a kept folder already has the name, the new one gets a number. The kept folder is excluded from iPhone backups and from Orot's own backup, is shown nowhere, and cannot be opened by the app. **모든 데이터 지우기** removes it, and so does deleting the app.

If only sidecars are left without the main database, Start fresh is not offered.

### Date records were last seen

When stored records cannot be opened, the stored-records screen can say on which day this iPhone last had them, so the user can judge whether a backup is older than the loss. The date is a Keychain item of its own (`com.orot.mobile.stored-records-seen-date.v1`).

- **Content:** only a `YYYY-MM-DD` date in the iPhone's local calendar. It holds no time of day, record kind, count, health data, or account identifier.
- **Written:** at most once a day, after a read the app already makes for At a Glance or for the recent list in Records returned at least one stored record. Opening the database, reading the key, and finishing a backup or restore never write it. After a restore, the next such read does.
- **Not backed up:** the item is device-only (`WhenUnlockedThisDeviceOnly`) and not synchronized. It is not part of Orot's backup, logs, diagnostics, or analytics.
- **Removed:** before the app deletes all local data, and after a confirmed Start fresh on the stored-records screen is permitted. A cancelled or failed Start fresh keeps it.
- **Shown:** only when it is a valid date that is not in the future. Otherwise the screen leaves the sentence out. iOS currently keeps Keychain items after the app or its container is removed, but does not document this as a guarantee, so a missing date does not mean that no records existed.

The date is for display only. It never decides startup, database creation, key handling, restore availability, or Start fresh, and a failure to read, write, or remove it changes nothing else.

## Deleting all data on this iPhone

**설정 > 모든 데이터 지우기** deletes nothing from iCloud itself. Its screen says that the iCloud backups are not deleted right away. It removes the restore and staging folders, `PreservedBeforeRestore` with any database, photos, documents and recordings kept by a restore or by Start fresh, and the file list in the ledger, and it is refused while a backup or a restore runs. Every later successful backup, automatic or started by hand, attempts the usual retention cleanup for its installation. Earlier backups can remain indefinitely if no further backup succeeds, if they remain among the newest three, or if cleanup fails. Other installations retain their own snapshots. Restore offers the newest available backup across installations; individual earlier backups are not selectable in the app. A new backup containing the empty local state may become the newest, but does not guarantee removal of earlier backups or their data (#4565).

## Restore

**First run.** Before the app creates an empty database, it checks the database file. Only when there is no file and no sign that one existed on this iPhone (no stored key and no `ready` marker, or the first-run marker is still `pending`) does it look for this account's backups. No backup, no iCloud account, or a restricted account starts fresh without asking. A failed lookup offers **다시 확인** first and **새로 시작** after one confirmation. When a backup is found, the app shows the newest one with its device name, time, and size and offers **이 백업으로 복원** or **복원하지 않고 새로 시작**.

**Missing database.** When the database file is missing but its key or `ready` marker remains, the stored-records screen offers **가장 최근 백업으로 복원** above Apple's device-restore guidance. It is not offered when the database is present without its key, because a restore never replaces an existing database.

**What a restore does.**

1. It stops if a database file exists.
2. It settles the device database key: an existing key is used as is and never replaced; on a fresh install a new key is created together with the `pending` first-run marker, as for any first run. Synced backup keys are only read.
3. It checks that the backup key reached this iPhone. Without it the first-run screen waits for iCloud Keychain and continues on its own; the stored-records screen says what to check.
4. On cellular it asks before downloading, with the size. Before any payload, the snapshot's schema version is checked from its record and then from its manifest, together with the manifest version; a backup this app cannot read is refused without downloading the database or files. The snapshot is then downloaded into `Application Support/ICloudBackup/Restore/<token>`, which is excluded from device backups, after a free-space check.
5. The database snapshot is re-encrypted under the device key into a new file in that folder with `sqlcipher_export`. The transfer consents of the backup are removed from that file and the automatic menu analysis is turned off; the privacy policy acknowledgment stays (#4886). The file is then opened again read-only to run the cipher and integrity checks and compare the schema version. A backup from a newer schema is refused.
6. Native code places files first, then the database. A device file with the same content stays; a different one is moved to `Application Support/PreservedBeforeRestore/<time>` instead of being overwritten; files of unknown sets or names are skipped. Leftover database sidecars are moved there too. The database is moved into place with an exclusive rename, so a database that appeared meanwhile is never replaced.
7. The next open finishes the usual first-run steps (file protection and the `ready` marker).

A failure before step 6 removes the restore folder and leaves the iPhone unchanged. A failure during step 6, including a database that appears just before the rename, undoes every move newest first (restored files back to the restore folder, moved-aside files back to their places, never overwriting), so the iPhone is unchanged then too. If a move cannot be undone, the restore fails with `stoppedPartway`, and the screen says that some backup files are already in place, that replaced device files are kept in `PreservedBeforeRestore`, and that the records are not restored yet; a retry treats identical files as unchanged and finishes. A process kill during step 6 has no undo record, so the next try continues the same way. Failures name their cause: no network, signed out of iCloud, restricted, missing backup key, iPhone storage, newer app version, or a damaged backup.

### Version compatibility

The restore compares the schema version in the snapshot record and in the manifest with the app's current schema version before the payload is downloaded, and the database `user_version` again after the import. A manifest whose version is newer than this app knows is refused at the same point, before its layout is read. Either way the restore fails with `newerSchema`, and the screen asks the user to update Orot first. A manifest or file that fails envelope authentication, is cut short, or does not match its digest fails with `damaged`, with its own message; neither shows the generic retry message. Rows written by a newer app under the same schema version, such as a new optional field in a JSON column, are not detected here; reading them is left to the readers themselves (#3327).

## Local checks

Unit tests cover the status file, automatic-run policy, notice rules, screen states, and the controller with a mocked native module. Native engine tests in `scripts/tests` cover records, operation results, retention, size limits, and restore placement with a fake CloudKit remote. Unit tests cover the restore order, the first-run decision, and the restore screens with mocked native and database drivers. The `backup` profile runs `BackupPersistenceUITests` on an explicitly owned Simulator for the startup key and partial-restore guards. None of these contact iCloud; they are not evidence that a real backup reached CloudKit.

## Real-account verification

These items are not yet verified with a real Apple Account and physical iPhone:

| ID  | Item                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------- |
| V1  | **iPhone 설정 > [이름] > iCloud > iCloud에 저장됨** lists 오롯 after the first backup                                 |
| V2  | Uploads complete with the expected record and asset sizes in the private database                                     |
| V3  | Upload continues after the iPhone locks once staging finished                                                         |
| V4  | How often iOS actually runs the daily `BGProcessingTask`                                                              |
| V5  | The backup key syncs through iCloud Keychain to a second device on the same account                                   |
| V6  | Real CloudKit error codes for full storage, signed-out account, restriction, and network loss map to the states above |
| V7  | Notifications arrive with the expected limits and wording                                                             |
| R1  | A reinstall and a new iPhone on the same account offer the newest backup on first run and restore it                  |
| R2  | The restored records, recordings, medical documents, and meal photos open; the database opens on the next launch      |
| R3  | With iCloud Keychain off, the first run waits for the key; turning it on continues the restore                        |
| R4  | Signed out of iCloud, first run starts fresh without asking; the stored-records restore names the cause               |
| R5  | A restore cut off by airplane mode or by closing the app leaves the iPhone unchanged and can be retried               |
| R6  | Files already on the iPhone are kept or moved aside, never overwritten                                                |
| M1  | A computer backup with a password, restored to a second iPhone, opens the records                                     |
| M2  | What a direct iPhone-to-iPhone transfer does with the database and its key                                            |
| M3  | An iCloud device backup restored to a second iPhone shows the key-missing screen                                      |

Nobody is assigned to M1 to M3. Until one is recorded, the device backup answers above stay "not verified".

Use a dedicated test iPhone and a test Apple Account with synthetic data only. Do not use a personal account or real health data without explicit authorization.

1. Record the iPhone model, iOS version, and Orot build. Create synthetic fixtures: one recording with its source and transcript, one medical document, and one meal photo.
2. Open **설정 > 백업과 복구** on Wi-Fi, confirm automatic backup is on, and tap **지금 백업**. Record the time shown as the last successful backup and the counts on the screen.
3. V1: in **iPhone 설정 > [이름] > iCloud**, check whether 오롯 appears under the apps using iCloud and record its listed size. Mark `Unobservable` if it is not listed.
4. V4: leave the iPhone on power and Wi-Fi overnight without opening Orot after making one change. Record whether the last successful backup time moved and when.
5. V6: for each condition you can create safely (full test-account storage, signed out of iCloud, airplane mode during upload), record the state and action shown on the screen and any notice received.
6. V3, V5, V7: record what you observe, or `Not run`.
7. R1 to R6: on a second test iPhone (or after deleting and reinstalling Orot), with the same test account, record the screens shown and whether the synthetic fixtures open after the restore.

### Run record template

Mark a check `Pending`, `Not run`, or `Unobservable` when evidence is not available; do not infer a pass from local tests.

| Run details                                      | Record |
| ------------------------------------------------ | ------ |
| Run ID                                           |        |
| iPhone model / iOS / Orot build                  |        |
| Network used (Wi-Fi / cellular)                  |        |
| Last successful backup shown (time and timezone) |        |
| Counts shown (records, files, files left out)    |        |

| Check                      | Expected observation                                              | Outcome / redacted evidence reference |
| -------------------------- | ----------------------------------------------------------------- | ------------------------------------- |
| V1 iCloud storage listing  | 오롯 appears with a nonzero size after the first backup           |                                       |
| V2 Upload                  | Manual backup reaches the success state and the time updates      |                                       |
| V3 Lock during upload      | Upload finishes after locking once staging is done                |                                       |
| V4 Daily task              | The last successful backup time moves without opening the app     |                                       |
| V5 Key sync                | The backup key is readable on a second device on the same account |                                       |
| V6 Error mapping           | Each created condition shows its documented state and action      |                                       |
| V7 Notices                 | Notices follow the cause, 7-day, and one-per-day limits           |                                       |
| R1 Restore offer           | First run offers the newest backup and restores it                |                                       |
| R2 Restored data           | Fixtures open after the restore and after relaunch                |                                       |
| R3 Key wait                | The restore continues once the backup key arrives                 |                                       |
| R4 Signed out              | First run starts fresh; stored-records restore names the cause    |                                       |
| R5 Interrupted restore     | The iPhone is unchanged and a retry succeeds                      |                                       |
| R6 Existing files          | Device files are kept or moved aside, never overwritten           |                                       |
| M1 Encrypted computer move | The records open on the second iPhone                             |                                       |
| M2 Direct transfer         | Record what is shown; no expected result is known                 |                                       |
| M3 iCloud device move      | The key-missing screen is shown and no database is created        |                                       |

Keep this record free of Apple Account identifiers, real health data, audio, and credentials. Do not take screenshots or recordings.
