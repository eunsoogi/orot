import { runBackupProbe } from '../e2e/backupProbe';

const mockSteps: string[] = [];
let mockAcceptedClass = false;
const mockKey = 'a'.repeat(64);

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'unsupported',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-unlocked',
  },
  getGenericPassword: async () => ({ username: 'database', password: mockKey }),
  setGenericPassword: async (
    _name: string,
    password: string,
    options: { accessible: string },
  ) => {
    if (password !== mockKey || options.accessible !== 'device-unlocked')
      throw new Error('Unexpected recovery credential');
    mockAcceptedClass = true;
    mockSteps.push('restore protected class');
    return true;
  },
}));
jest.mock('../src/backup/nativeBackupMigration', () => ({
  migrateDatabaseKeyForBackup: async () => {
    mockSteps.push(
      mockAcceptedClass ? 'protected migration' : 'rejected migration',
    );
    if (!mockAcceptedClass) throw new Error('Unsupported accessibility');
    return 'migrated';
  },
  isDatabaseKeyBackupEligible: async () => mockAcceptedClass,
  prepareRecordingsForBackup: jest.fn(),
}));
jest.mock('../src/storage/e2eProbe', () => ({
  runStorageProbe: async (stage: string) => {
    if (!mockAcceptedClass)
      throw new Error('Storage opened before protected restoration');
    mockSteps.push('storage ' + stage);
  },
}));
jest.mock('../src/memory/agentMemoryProbe', () => ({
  runAgentMemoryProbe: async (stage: string) => {
    mockSteps.push('memory ' + stage);
  },
}));
jest.mock('../src/recording/nativeRecordingBridge', () => ({
  installSyntheticTranscriptionRecording: async () => ({
    id: 'synthetic-recording',
    fileProtection: 'complete',
    excludedFromBackup: false,
  }),
  removeSyntheticTranscriptionRecording: jest.fn(),
}));
jest.mock('../src/backup/recordingBackupPreparation', () => ({
  prepareRecordingBackup: async () => 'ready',
}));
jest.mock('../src/recording/recordingPersistence', () => ({
  saveRecordingSource: async () => ({
    id: 'synthetic-recording',
    sourceKind: 'audio_recording',
  }),
}));
jest.mock('../src/storage/secureDatabase', () =>
  require('../test-support/secureDatabaseMock').secureDatabaseMock(),
);
jest.mock('../e2e/backupProbeConfig', () => ({}));
jest.mock('../e2e/backupProbeSnapshot', () => ({}));
jest.mock('../e2e/backupProbeRecording', () => ({}));

test('the restarted Backup fixture rejects the weak class and restores the same key before storage opens', async () => {
  await expect(runBackupProbe('recover')).resolves.toMatchObject({
    keyMigration: 'migrated',
    keyPreserved: true,
    storageRelationsReopened: true,
    agentMemoryTombstonePreserved: true,
  });
  expect(mockSteps).toEqual([
    'rejected migration',
    'restore protected class',
    'protected migration',
    'storage restart',
    'memory tombstone-restart',
  ]);
});
