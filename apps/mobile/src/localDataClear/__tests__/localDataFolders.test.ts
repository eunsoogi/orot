export {};

declare const __dirname: string;
const fs = require('node:fs') as {
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };

const native = join(__dirname, '../../../ios/OrotMobile');
const read = (file: string) => fs.readFileSync(join(native, file), 'utf8');

/** Every native file that finds a folder of the app, and the folders it uses.
 * A clear removes `cleared` ones; `kept` says what else is there and why. */
const folderOwners: Record<
  string,
  { cleared?: readonly string[]; kept?: string }
> = {
  'ConversationStoredPhotoModule.swift': {
    cleared: ['ConversationSentPhotos'],
  },
  'MealPhotoExportFiles.swift': { cleared: ['OrotMealPhotoExports'] },
  'MealPhotoFileStore.swift': { cleared: ['MealPhotos'] },
  'MedicalDocumentFileStore.swift': { cleared: ['MedicalDocuments'] },
  'RecordingCaptureFiles.swift': { cleared: ['RecordingCaptures'] },
  'RecordingDeletionPaths.swift': { cleared: ['RecordingDeletionStaging'] },
  'RecordingExportFiles.swift': { cleared: ['OrotRecordingExports'] },
  'RecordingFileStore.swift': { cleared: ['Recordings'] },
  'SpeechTranscriptionAudioStore.swift': { cleared: ['SpeechTranscription'] },
  'ICloudBackupRestorer.swift': {
    cleared: ['ICloudBackup/Restore', 'PreservedBeforeRestore'],
  },
  'ICloudBackupRunner.swift': {
    cleared: ['Staging'],
    kept: 'The ledger loses its file list; the database is rewritten.',
  },
  'ColdOverviewTrace.swift': {
    kept: 'Stage names and milliseconds of the latest 20 starts, no record.',
  },
  'ICloudBackupScheduling.swift': { kept: 'Times and counts of backups.' },
  'LocalE5ModelAssetStore.swift': { kept: 'The downloaded search model.' },
  'LocalE5URLSessionDownloader.swift': { kept: 'The model being downloaded.' },
  'LocalDataFiles.swift': { kept: 'The removal itself.' },
  'RecordingModule+LocalDataFiles.swift': { kept: 'Calls the removal.' },
  'ProtectedExportFolder.swift': { kept: 'Used by the export stores above.' },
  'ProtectedFileDirectory.swift': {
    kept: 'Used by the photo and document stores.',
  },
  // Test and measurement helpers that never run for a person.
  'AppointmentReminderDiagnosticTrace.swift': { kept: 'Test runs only.' },
  'BackupMigrationProbeSupport.swift': { kept: 'Test runs only.' },
  'FirstDisplayFilm.swift': { kept: 'Test runs only.' },
  'HealthScrollCapture.swift': { kept: 'Test runs only.' },
  'MedicalDocumentPickerTestFixtures.swift': { kept: 'Test runs only.' },
  'NativeCacheFixtureSetup.mm': { kept: 'Test runs only.' },
  'OwnedDietDayPhotoFixture.swift': {
    kept: 'Simulator test runs only; synthetic transport receipt in Caches.',
  },
  'RecordingMeteringProbeFile.swift': { kept: 'Test runs only.' },
  'SelectedEncounterDeviceFixture.swift': { kept: 'Test runs only.' },
  'TestFixtureCommand.swift': { kept: 'Test runs only.' },
  'TestFixtureState.swift': { kept: 'Test runs only.' },
};

const findsFolder =
  /\b(?:applicationSupportDirectory|cachesDirectory|documentDirectory|libraryDirectory|temporaryDirectory|NSTemporaryDirectory|NS(?:ApplicationSupport|Caches|Document|Library)Directory|NSHomeDirectory|ProtectedFileDirectory\(|ProtectedExportFolder\()/u;

test('every native folder of the app is cleared or says why it stays', () => {
  const found = fs
    .readdirSync(native)
    .filter(file => /\.(?:swift|mm?)$/u.test(file))
    .filter(file => findsFolder.test(read(file)));
  // A new store fails here until its folder is added to one of the two lists.
  expect(found.filter(file => !folderOwners[file])).toEqual([]);
  expect(
    Object.entries(folderOwners).flatMap(([file, { cleared = [] }]) =>
      cleared.filter(name => !read(file).includes(`"${name}"`)),
    ),
  ).toEqual([]);

  const list = read('LocalDataFiles.swift').match(
    /static let all[^\n]*\n([\s\S]*?)\n {4}\]/u,
  )![1]!;
  const removed = [...list.matchAll(/\(\.\w+, "([^"]+)"\)/gu)].map(
    match => match[1]!,
  );
  expect(
    removed.map(name => name.replace('ICloudBackup/Staging', 'Staging')).sort(),
  ).toEqual(
    Object.values(folderOwners)
      .flatMap(({ cleared = [] }) => cleared)
      .sort(),
  );
});
