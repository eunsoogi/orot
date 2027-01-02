import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { resetGenericPassword } from '../../storage/deviceKeychain';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { deferred } from '../../../test-support/deferred';
import { restoreICloudBackup } from '../../backup/iCloudBackupRestore';
import { runICloudBackup } from '../../backup/iCloudBackupRun';
import { setup as restoreFixture } from '../../backup/testSupport/iCloudBackupRestoreTestSupport';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { nativeRecordingBridge } from '../../recording/nativeRecordingBridge';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import {
  flush,
  setup as duplexVoice,
} from '../../voiceConversation/testSupport/duplexVoiceSessionFixture';
import { realtimeVoiceSessionFixture } from '../../voiceConversation/testSupport/realtimeVoiceSessionFixture';
import { createVoiceSession } from '../../voiceConversation/voiceSession';
import { admitLocalDataClear } from '../admitLocalDataClear';
import {
  duringLocalActivity,
  type LocalDataClearRefusal,
} from '../localDataClearActivity';
import {
  clearedFiles,
  everyRow,
  withSeededLocalData,
} from '../testSupport/localDataClearFixture';

jest.mock('../../storage/officialDatabaseClient', () =>
  require('../../../test-support/opSqliteMock').opSqliteMock(
    'synthetic-library',
  ),
);
jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').resettableKeychainMock(),
);

const installRecorder = mockNativeModulePerTest('RecordingModule');
const recorder = (status: string, id: string | null = null) => {
  const native = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getState: jest.fn(async () => ({ id, status, durationMs: 1200 })),
    startRecording: jest.fn(),
    pauseRecording: jest.fn(),
    resumeRecording: jest.fn(),
    stopRecording: jest.fn(),
    removeLocalDataFiles: jest.fn(async () => []),
  };
  installRecorder(native);
  return native;
};

async function expectRefused(reason: LocalDataClearRefusal) {
  await withSeededLocalData(async ({ database }) => {
    const before = await everyRow(database);
    const files = clearedFiles();
    const notified = jest.fn();
    const stop = subscribeLocalDataClear(notified);
    jest.mocked(resetGenericPassword).mockClear();
    await expect(
      removeAllLocalDataWithMemory({ removeFiles: files.remove }),
    ).rejects.toMatchObject({ reason });
    stop();
    expect(notified).not.toHaveBeenCalled();
    // The last-seen date is the only thing a clear removes before the records.
    expect(resetGenericPassword).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
    expect(await everyRow(database)).toEqual(before);
  });
}

test.each(['recording', 'paused', 'preparing', 'stopping', 'interrupted'])(
  'is refused while the recorder is %s and never touches it',
  async status => {
    const native = recorder(status, 'synthetic-take');
    await expectRefused('recording');
    for (const control of [
      native.startRecording,
      native.pauseRecording,
      native.resumeRecording,
      native.stopRecording,
      native.removeLocalDataFiles,
    ])
      expect(control).not.toHaveBeenCalled();
  },
);

test('is refused while a recording is still starting', async () => {
  const native = recorder('idle');
  const started = deferred<never>();
  native.startRecording.mockReturnValue(started.promise);
  const starting = nativeRecordingBridge.start(true);
  await expectRefused('recording');
  started.resolve(undefined as never);
  await starting;
});

const identity = { sessionId: 1, providerId: 'synthetic', turnId: 'turn' };
const voiceTurns = () => {
  const native = {
    start: jest.fn(() => new Promise<string>(() => {})),
    finishCapture: jest.fn(),
    speak: jest.fn(),
    stop: jest.fn(async () => {}),
    onInterrupted: () => () => {},
    onListening: () => () => {},
  };
  const session = createVoiceSession(
    {
      native,
      authorize: async () => true,
      isCurrent: () => true,
      photoPending: () => false,
      submit: jest.fn(),
      cancel: async () => {},
      language: 'ko-KR',
    },
    () => {},
  );
  return { native, session, start: () => session.start(identity) };
};

test.each([
  ['turns', voiceTurns],
  [
    'duplex',
    () => {
      const { native, session } = duplexVoice();
      return { native, session, start: () => session.start(identity) };
    },
  ],
  [
    'realtime',
    () => {
      const { native, session } = realtimeVoiceSessionFixture();
      return { native, session, start: () => session.start() };
    },
  ],
])(
  'is refused during a voice call (%s), does not end it and is allowed after it',
  async (_, open) => {
    recorder('idle');
    const { native, session, start } = open();
    await expect(admitLocalDataClear()).resolves.toEqual([]);
    start();
    await expectRefused('voice');
    expect(native.stop).not.toHaveBeenCalled();
    session.stop();
    await flush();
    await expect(admitLocalDataClear()).resolves.toEqual([]);
    session.dispose();
  },
);

test('is refused during a backup and allowed after it', async () => {
  recorder('idle');
  const prepared = deferred<{ status: 'unchanged' }>();
  const native = {
    prepareBackup: jest.fn(() => prepared.promise),
    runBackup: jest.fn(),
    discardBackup: jest.fn(async () => null),
  };
  const backingUp = runICloudBackup(
    { userInitiated: true, allowsCellularAccess: false },
    {
      native,
      database: async () => async () => undefined,
      openSnapshot: jest.fn(),
    } as never,
  );
  await expectRefused('backup');
  prepared.resolve({ status: 'unchanged' });
  await backingUp;
  await expect(admitLocalDataClear()).resolves.toEqual([]);
});

test('is refused during a restore and allowed after it', async () => {
  recorder('idle');
  const { native, dependencies } = restoreFixture();
  const stop = deferred();
  native.prepareRestore.mockImplementation(async () => {
    await stop.promise;
    throw new Error('Synthetic stop.');
  });
  const restoring = restoreICloudBackup(
    'synthetic-snapshot',
    { allowsCellularAccess: false },
    dependencies,
  ).catch(() => 'stopped');
  await expectRefused('backup');
  stop.resolve();
  await expect(restoring).resolves.toBe('stopped');
  await expect(admitLocalDataClear()).resolves.toEqual([]);
});

test('a recording, backup or restore cannot begin until the clear ends', async () => {
  const native = recorder('completed', 'synthetic-unsaved-take');
  await withSeededLocalData(async () => {
    const removing = deferred();
    const finish = deferred();
    const clearing = removeAllLocalDataWithMemory({
      removeFiles: async () => {
        removing.resolve();
        await finish.promise;
        return [];
      },
    });
    await removing.promise;
    const work = jest.fn(async () => 'done');
    await expect(duringLocalActivity('backup', work)).rejects.toThrow();
    await expect(nativeRecordingBridge.start(true)).rejects.toThrow();
    expect(work).not.toHaveBeenCalled();
    expect(native.startRecording).not.toHaveBeenCalled();
    finish.resolve();
    await clearing;
    await expect(duringLocalActivity('backup', work)).resolves.toBe('done');
  });
});
