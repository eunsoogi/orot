import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { resetGenericPassword } from 'react-native-keychain';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { deferred } from '../../../test-support/deferred';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { nativeRecordingBridge } from '../../recording/nativeRecordingBridge';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import {
  duringLocalActivity,
  trackLocalActivity,
  type LocalDataClearRefusal,
} from '../localDataClearActivity';
import {
  clearedFiles,
  everyRow,
  withSeededLocalData,
} from '../testSupport/localDataClearFixture';

jest.mock('react-native-keychain', () =>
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

test.each(['voice', 'backup'] as const)(
  'is refused during %s and allowed after it',
  async reason => {
    recorder('idle');
    const stop = trackLocalActivity(reason, () => true);
    await expectRefused(reason);
    stop();
    await withSeededLocalData(() =>
      expect(
        removeAllLocalDataWithMemory({ removeFiles: clearedFiles().remove }),
      ).resolves.toEqual({ files: 'removed' }),
    );
  },
);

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
