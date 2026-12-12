import { renderHook, waitFor } from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import {
  parseICloudBackupStatus,
  serializeICloudBackupStatus,
} from '../iCloudBackupStatus';
import { useICloudBackup } from '../useICloudBackup';

function nativeModule(taskWaiting: boolean) {
  let waiting = taskWaiting;
  return {
    availability: jest.fn(async () => 'available'),
    accountState: jest.fn(async () => 'available'),
    readStatus: jest.fn(async () =>
      serializeICloudBackupStatus({
        ...jest.requireActual('../iCloudBackupStatus')
          .initialICloudBackupStatus,
        introAcknowledged: true,
      }),
    ),
    writeStatus: jest.fn(async (_text: string) => true),
    conditions: jest.fn(async () => ({
      network: 'wifi',
      constrained: false,
      lowPower: false,
      unlocked: true,
    })),
    pendingChanges: jest.fn(async () => true),
    scheduleBackgroundTask: jest.fn(async () => true),
    hasBackgroundTask: jest.fn(async () => waiting),
    finishBackgroundTask: jest.fn(async () => {
      waiting = false;
      return null;
    }),
    beginBackgroundWindow: jest.fn(async () => true),
    endBackgroundWindow: jest.fn(async () => true),
    postNotice: jest.fn(async () => 'posted'),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
}

// The hook's controller is shared for the app's life, and it reads the native
// module when it is first created, so this file mounts it once.
test('a daily task that launched the app before JavaScript listened runs', async () => {
  // A cold launch by the task posts its start event before any listener.
  const module = nativeModule(true);
  NativeModules.ICloudBackupModule = module;
  const view = await renderHook(() => useICloudBackup(true));
  await waitFor(() =>
    expect(module.finishBackgroundTask).toHaveBeenCalledTimes(1),
  );
  expect(module.hasBackgroundTask).toHaveBeenCalledTimes(1);
  // The automatic run was decided on and attempted. Jest cannot load the
  // runner with a dynamic import, so the run reports a failure here.
  expect(module.conditions).toHaveBeenCalledTimes(1);
  expect(
    parseICloudBackupStatus(module.writeStatus.mock.calls.at(-1)?.[0]),
  ).toMatchObject({ lastAutoAttemptAt: expect.any(Number) });
  expect(module.finishBackgroundTask).toHaveBeenCalledTimes(1);
  await view.unmount();
  delete NativeModules.ICloudBackupModule;
});
