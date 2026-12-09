# iCloud backup and restore

> Current XCTest/XCUITest commands are in [development.md](development.md); the [requirement map](ios-validation.md) links the original scenarios to their maintained tests.

Orot keeps its own encrypted backup in the user's **CloudKit private database** (zone `OrotBackupZone`). Orot starts, schedules, and observes these backups itself, so the **Settings > 백업과 복구** screen reports the app's own last successful backup, waits, and errors. Files are encrypted on the iPhone before upload; iCloud stores only ciphertext and the metadata needed to find snapshots. This is a point-in-time backup, not live synchronization between devices.

Restore from this backup is not available in the app yet; it is planned for a later release. Until then, the backup is written and kept but cannot be read back from the app.

## What is backed up

Each backup is a **snapshot**: one consistent copy of the database plus references to the files it needs. Unchanged files are uploaded once and shared by later snapshots.

| Data                                                                                                                                                                                              | Source on the iPhone                                                                        | In the snapshot                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Health, symptom, medication, appointment, encounter, source, evidence, transcript, question, visit-brief, agent memory and workflow records, HealthKit imports and checkpoints, embedding vectors | Encrypted `orot-secure.db` (SQLCipher)                                                      | A database export taken by the app's JavaScript runtime while the database is open |
| Consultation recordings                                                                                                                                                                           | `Application Support/Recordings` (UUID-named `.m4a`, `.caf`)                                | Encrypted file blobs                                                               |
| Medical documents                                                                                                                                                                                 | `Application Support/MedicalDocuments` (UUID-named `.pdf`, `.txt`, `.jpg`, `.heic`, `.png`) | Encrypted file blobs                                                               |
| Meal photos and thumbnails                                                                                                                                                                        | `Application Support/MealPhotos` (UUID-named `.jpg`, `.thumb.jpg`)                          | Encrypted file blobs                                                               |

Not backed up: provider choice and OpenAI credentials (`ThisDeviceOnly` Keychain items; sign in again after a restore), live Calendar contents and OS permission grants (EventKit and HealthKit stay managed by iOS), temporary transcription and sharing files, and downloaded speech or embedding models in `Caches`.

A single file too large for one CloudKit save (more than about **12.5 GiB**, 399 parts of 32 MiB) is left out of every snapshot instead of failing each run. The backup still succeeds; the screen shows how many files were left out after that success, without a badge or notification.

### Retention

Per device, Orot keeps the newest three snapshots, the last snapshot of each of the last seven calendar days, and the last snapshot of each of the last four weeks. Older snapshots and blobs no longer referenced are removed after a new snapshot commits. Because of this, a record or photo deleted on the iPhone can remain in older snapshots for up to four weeks. Blobs younger than 24 hours are not removed, so another device's upload in progress is not broken.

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

Waits (`locked`, `network`, `waitingWifi`, `lowData`, `lowPower`) are shown as states that resolve by themselves. `retryLater` and `limitExceeded` are internal codes shown like `network`. A deleted backup zone (`zoneMissing`) shows as the `zoneReset` state with a back-up-now action.

The settings row shows a needs-attention badge (icon and text) for errors that need the user and when changes have been waiting for more than 72 hours. Local notifications are sent for `quotaExceeded`, `icloudSignedOut`, `deviceStorage`, `keyUnavailable`, and for changes not backed up after 72 hours. Each cause repeats at most every 7 days, and at most one notice is sent per day. No notices are sent while automatic backup is off.

## Device backup

Orot still keeps its files eligible for Apple's iOS device backup: permanent recordings keep complete file protection with `isExcludedFromBackup` set to `false`, and the database key keeps the `kSecAttrAccessibleWhenUnlocked` class. So Orot's data is also included in an iCloud or computer device backup when the user has one, but Orot does not depend on it; the app's own backup above is the supported path. Meal photos and medical documents are covered by the app's backup as well.

### Database key and partial restore at startup

Before opening the database, the app migrates the database key's Keychain accessibility from `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` to `kSecAttrAccessibleWhenUnlocked`. The update preserves the exact key bytes and keeps the key unavailable while locked; the app reads the item back and verifies its value format and accessibility. If the migration fails, the app retries it on the next launch without rotating the SQLCipher key. A separate device-only initialization marker permits retrying an interrupted first database creation with the same key; that marker cannot authorize creating a replacement for a missing restored database. See Apple's [unlocked-only Keychain class](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlocked) and [`ThisDeviceOnly` class](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly).

If the main database is absent but a WAL, shared-memory, or journal sidecar remains, Orot treats the files as a partial restore. It does not generate a key or open the sidecar as a fresh database. If a key exists but the database is absent, Orot also stops unless the device-only marker confirms that first-run creation was interrupted; in that case it retries with the same key. Missing data never triggers key rotation or empty-database replacement. iOS keeps Keychain items when an app is deleted, so reinstalling Orot on the same device reaches the same stop. Startup then shows a stored-records screen. Only for this missing-file case, and only after explicit confirmation, Start fresh returns the marker to `pending` so the first-run path creates an empty database with the same key. A database or sidecar that reappears before confirmation is never replaced. If a database is present without its key, the app stops before opening it instead of showing an empty database.

## Local checks

Unit tests cover the status file, automatic-run policy, notice rules, screen states, and the controller with a mocked native module. Native engine tests in `scripts/tests` cover records, operation results, retention, and size limits with a fake CloudKit remote. The `backup` profile runs `BackupPersistenceUITests` on an explicitly owned Simulator for the startup key and partial-restore guards. None of these contact iCloud; they are not evidence that a real backup reached CloudKit.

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

Use a dedicated test iPhone and a test Apple Account with synthetic data only. Do not use a personal account or real health data without explicit authorization.

1. Record the iPhone model, iOS version, and Orot build. Create synthetic fixtures: one recording with its source and transcript, one medical document, and one meal photo.
2. Open **설정 > 백업과 복구** on Wi-Fi, confirm automatic backup is on, and tap **지금 백업**. Record the time shown as the last successful backup and the counts on the screen.
3. V1: in **iPhone 설정 > [이름] > iCloud**, check whether 오롯 appears under the apps using iCloud and record its listed size. Mark `Unobservable` if it is not listed.
4. V4: leave the iPhone on power and Wi-Fi overnight without opening Orot after making one change. Record whether the last successful backup time moved and when.
5. V6: for each condition you can create safely (full test-account storage, signed out of iCloud, airplane mode during upload), record the state and action shown on the screen and any notice received.
6. V3, V5, V7: record what you observe, or `Not run`.

### Run record template

Mark a check `Pending`, `Not run`, or `Unobservable` when evidence is not available; do not infer a pass from local tests.

| Run details                                      | Record |
| ------------------------------------------------ | ------ |
| Run ID                                           |        |
| iPhone model / iOS / Orot build                  |        |
| Network used (Wi-Fi / cellular)                  |        |
| Last successful backup shown (time and timezone) |        |
| Counts shown (records, files, files left out)    |        |

| Check                     | Expected observation                                              | Outcome / redacted evidence reference |
| ------------------------- | ----------------------------------------------------------------- | ------------------------------------- |
| V1 iCloud storage listing | 오롯 appears with a nonzero size after the first backup           |                                       |
| V2 Upload                 | Manual backup reaches the success state and the time updates      |                                       |
| V3 Lock during upload     | Upload finishes after locking once staging is done                |                                       |
| V4 Daily task             | The last successful backup time moves without opening the app     |                                       |
| V5 Key sync               | The backup key is readable on a second device on the same account |                                       |
| V6 Error mapping          | Each created condition shows its documented state and action      |                                       |
| V7 Notices                | Notices follow the cause, 7-day, and one-per-day limits           |                                       |

Keep this record free of Apple Account identifiers, real health data, audio, and credentials. Save only redacted screenshots.
