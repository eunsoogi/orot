import {
  createICloudBackupController,
  type ICloudBackupSchedulingNative,
} from '../iCloudBackupController';
import type { ICloudBackupRunResult } from '../iCloudBackupRun';
import {
  parseICloudBackupStatus,
  serializeICloudBackupStatus,
  initialICloudBackupStatus,
  type ICloudBackupStatus,
} from '../iCloudBackupStatus';
import type { ICloudBackupAvailability } from '../iCloudBackupAvailability';

const NOW = 1_800_000_000_000;

function setup({
  stored = initialICloudBackupStatus,
  availability = 'available' as ICloudBackupAvailability,
  pending = true,
  conditions = {
    network: 'wifi',
    constrained: false,
    lowPower: false,
    unlocked: true,
  } as Record<string, unknown>,
  result = {
    status: 'committed',
    uploadedFiles: 1,
    reusedFiles: 0,
    skippedFiles: 0,
    maxFileBytes: 13_388_218_368,
    cleanup: 'done',
  } as ICloudBackupRunResult,
  native = true,
}: {
  stored?: ICloudBackupStatus;
  availability?: ICloudBackupAvailability;
  pending?: boolean;
  conditions?: Record<string, unknown>;
  result?: ICloudBackupRunResult;
  native?: boolean;
} = {}) {
  let file = serializeICloudBackupStatus(stored);
  const module: jest.Mocked<ICloudBackupSchedulingNative> = {
    readStatus: jest.fn(async () => file),
    writeStatus: jest.fn(async (text: string) => {
      file = text;
    }),
    conditions: jest.fn(async () => conditions),
    pendingChanges: jest.fn(async () => pending),
    scheduleBackgroundTask: jest.fn(async () => true),
    finishBackgroundTask: jest.fn(async (_success: boolean) => true),
    beginBackgroundWindow: jest.fn(async () => true),
    endBackgroundWindow: jest.fn(async () => true),
    postNotice: jest.fn(async (_title: string, _body: string) => 'posted'),
  };
  const run = jest.fn(async () => result);
  const controller = createICloudBackupController({
    native: native ? module : undefined,
    availability: async () => availability,
    accountState: async () => availability,
    run,
    notice: cause => ({ title: 'title', body: cause }),
    now: () => NOW,
  });
  return {
    controller,
    module,
    run,
    file: () => parseICloudBackupStatus(file),
  };
}

const flush = () => new Promise<void>(resolve => setImmediate(() => resolve()));

test('start reads the status, schedules the daily task and checks changes', async () => {
  const { controller, module } = setup();
  await controller.start();
  expect(module.scheduleBackgroundTask).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot()).toMatchObject({
    pending: true,
    running: false,
    unavailableInBuild: false,
  });
  expect(controller.getSnapshot().status?.pendingSince).toBe(NOW);
});

test('a build without the module or entitlement never runs', async () => {
  for (const options of [
    { availability: 'unavailableInBuild' as const },
    { native: false },
  ]) {
    const { controller, run } = setup(options);
    await controller.start();
    await controller.leave();
    await controller.backUpNow({ allowsCellularAccess: false });
    expect(controller.getSnapshot().unavailableInBuild).toBe(true);
    expect(run).not.toHaveBeenCalled();
  }
});

test('leaving the app backs up on Wi-Fi inside a background window', async () => {
  const { controller, module, run, file } = setup();
  await controller.start();
  await controller.leave();
  expect(run).toHaveBeenCalledWith({
    userInitiated: false,
    allowsCellularAccess: false,
  });
  expect(module.beginBackgroundWindow).toHaveBeenCalled();
  expect(module.endBackgroundWindow).toHaveBeenCalled();
  await flush();
  expect(file()).toMatchObject({
    lastSuccessAt: NOW,
    lastAutoAttemptAt: NOW,
    lastResult: 'committed',
  });
  expect(file().pendingSince).toBeUndefined();
});

test('overlapping triggers start one run and none waits on another', async () => {
  const { controller, run, module } = setup();
  await controller.start();
  let finish: (value: ICloudBackupRunResult) => void = () => undefined;
  run.mockImplementationOnce(
    () =>
      new Promise<ICloudBackupRunResult>(resolve => {
        finish = resolve;
      }),
  );
  // Leaving, the daily task and returning can all fire within moments.
  const triggers = Promise.all([
    controller.leave(),
    controller.dailyTask(),
    controller.foreground(),
  ]);
  await flush();
  expect(run).toHaveBeenCalledTimes(1);
  expect(await controller.backUpNow({ allowsCellularAccess: false })).toBe(
    undefined,
  );
  finish({
    status: 'committed',
    uploadedFiles: 1,
    reusedFiles: 0,
    skippedFiles: 0,
    maxFileBytes: 13_388_218_368,
    cleanup: 'done',
  });
  await triggers;
  expect(run).toHaveBeenCalledTimes(1);
  expect(module.finishBackgroundTask).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().running).toBe(false);
});

test('on cellular the automatic run waits for Wi-Fi', async () => {
  const { controller, run, file } = setup({
    conditions: {
      network: 'cellular',
      constrained: false,
      lowPower: false,
      unlocked: true,
    },
  });
  await controller.start();
  await controller.foreground();
  expect(run).not.toHaveBeenCalled();
  await flush();
  expect(file().waiting).toBe('waitingWifi');
});

test('the daily task finishes with its result and posts a due notice', async () => {
  const { controller, module } = setup({
    result: { status: 'failed', code: 'quotaExceeded' },
  });
  await controller.start();
  await controller.dailyTask();
  expect(module.finishBackgroundTask).toHaveBeenCalledWith(false);
  expect(module.postNotice).toHaveBeenCalledWith('title', 'quotaExceeded');
  expect(controller.getSnapshot().status?.notices.quotaExceeded).toBe(NOW);
});

test('no notice goes out while automatic backup is off', async () => {
  const { controller, module, run } = setup({
    stored: {
      ...initialICloudBackupStatus,
      autoBackup: false,
      lastErrorCode: 'quotaExceeded',
    },
  });
  await controller.start();
  await controller.leave();
  expect(run).not.toHaveBeenCalled();
  expect(module.postNotice).not.toHaveBeenCalled();
  expect(module.scheduleBackgroundTask).not.toHaveBeenCalled();
});

test('a manual backup passes the cellular choice and the account adoption', async () => {
  const { controller, run } = setup();
  await controller.start();
  await controller.backUpNow({
    allowsCellularAccess: true,
    adoptAccount: true,
  });
  expect(run).toHaveBeenCalledWith({
    userInitiated: true,
    allowsCellularAccess: true,
    adoptAccount: true,
  });
});

test('turning automatic backup off clears the wait; on schedules the task', async () => {
  const { controller, module, file } = setup({
    stored: { ...initialICloudBackupStatus, waiting: 'lowPower' },
  });
  await controller.start();
  module.scheduleBackgroundTask.mockClear();
  await controller.setAutoBackup(false);
  await flush();
  expect(file()).toMatchObject({ autoBackup: false });
  expect(file().waiting).toBeUndefined();
  await controller.setAutoBackup(true);
  expect(module.scheduleBackgroundTask).toHaveBeenCalledTimes(1);
  controller.acknowledgeIntro();
  await flush();
  expect(file().introAcknowledged).toBe(true);
});
