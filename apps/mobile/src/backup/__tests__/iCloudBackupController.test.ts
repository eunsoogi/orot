import { initialICloudBackupStatus } from '../iCloudBackupStatus';
import {
  committedRun,
  flush,
  heldRun,
  NOW,
  setup,
} from '../iCloudBackupControllerTestSupport';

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
  const held = heldRun();
  run.mockImplementationOnce(() => held.promise);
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
  held.settle(committedRun);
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

test('a daily task that started before anyone listened runs once', async () => {
  const { controller, module, run } = setup();
  await controller.start();
  // Native code holds the task until the app finishes it.
  let waiting = true;
  module.hasBackgroundTask.mockImplementation(async () => waiting);
  module.finishBackgroundTask.mockImplementation(async () => {
    waiting = false;
    return true;
  });
  // A warm launch also delivers the start event to the new listener.
  await Promise.all([controller.resumeDailyTask(), controller.dailyTask()]);
  await controller.resumeDailyTask();
  expect(run).toHaveBeenCalledTimes(1);
  expect(module.finishBackgroundTask).toHaveBeenCalledTimes(1);
  expect(module.finishBackgroundTask).toHaveBeenCalledWith(true);
});

test('without a waiting daily task nothing runs or finishes', async () => {
  const { controller, module, run } = setup();
  await controller.start();
  await controller.resumeDailyTask();
  expect(run).not.toHaveBeenCalled();
  expect(module.finishBackgroundTask).not.toHaveBeenCalled();
});

/** Holds the next conditions read so a decision stays in progress. */
function holdConditions(module: ReturnType<typeof setup>['module']) {
  let answer: (value: unknown) => void = () => undefined;
  module.conditions.mockImplementationOnce(
    () => new Promise(resolve => (answer = resolve)),
  );
  return (network: string) =>
    answer({ network, constrained: false, lowPower: false, unlocked: true });
}

test('a manual backup during an automatic decision gets that run', async () => {
  const { controller, module, run } = setup();
  await controller.start();
  const answer = holdConditions(module);
  const returning = controller.foreground();
  await flush();
  const manual = controller.backUpNow({ allowsCellularAccess: false });
  answer('wifi');
  expect(await manual).toEqual(committedRun);
  await returning;
  expect(run).toHaveBeenCalledTimes(1);
});

test('a manual backup runs once an automatic decision only waits', async () => {
  const { controller, module, run, file } = setup();
  await controller.start();
  const answer = holdConditions(module);
  const returning = controller.foreground();
  await flush();
  const manual = controller.backUpNow({ allowsCellularAccess: true });
  answer('cellular');
  await Promise.all([manual, returning]);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith({
    userInitiated: true,
    allowsCellularAccess: true,
  });
  await flush();
  expect(file().lastAutoAttemptAt).toBeUndefined();
});

test('automatic triggers leave a running manual backup alone', async () => {
  const { controller, run } = setup();
  await controller.start();
  const held = heldRun();
  run.mockImplementationOnce(() => held.promise);
  const manual = controller.backUpNow({ allowsCellularAccess: false });
  await flush();
  await controller.foreground();
  await controller.dailyTask();
  expect(run).toHaveBeenCalledTimes(1);
  held.settle(committedRun);
  await manual;
});

test('a failed run keeps the changes pending', async () => {
  const { controller } = setup({
    result: { status: 'failed', code: 'network' },
  });
  await controller.start();
  await controller.backUpNow({ allowsCellularAccess: false });
  expect(controller.getSnapshot()).toMatchObject({
    pending: true,
    running: false,
  });
});
