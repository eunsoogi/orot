import {
  committedRun,
  flush,
  heldRun,
  holdConditions,
  NOW,
  setup,
} from '../testSupport/iCloudBackupControllerTestSupport';

test('the same controller backs up a new daily task after finishing the previous day', async () => {
  let now = NOW;
  const { controller, module, run } = setup({ now: () => now });
  await controller.start();

  // The first task arrives as an event; the next is already pending at resume.
  await controller.dailyTask();
  expect(run).toHaveBeenCalledTimes(1);
  expect(module.finishBackgroundTask.mock.calls).toEqual([[true]]);
  expect(controller.getSnapshot().status?.lastSuccessAt).toBe(now);

  now += 24 * 60 * 60 * 1000;
  module.hasBackgroundTask.mockResolvedValueOnce(true);
  await controller.resumeDailyTask();

  expect(run).toHaveBeenCalledTimes(2);
  expect(module.finishBackgroundTask.mock.calls).toEqual([[true], [true]]);
  expect(controller.getSnapshot().status?.lastSuccessAt).toBe(now);
});

test('concurrent manual requests waiting on the same automatic decision start one backup', async () => {
  const { controller, module, run } = setup();
  await controller.start();
  const answer = holdConditions(module);
  const automatic = controller.foreground();
  await flush();

  const held = heldRun();
  run.mockImplementationOnce(() => held.promise);
  const first = controller.backUpNow({ allowsCellularAccess: true });
  const second = controller.backUpNow({ allowsCellularAccess: false });
  await flush();
  const runsWhileWaiting = run.mock.calls.length;

  // The automatic decision declines cellular. The first waiter claims the
  // manual run, which stays held while the second waiter resumes.
  answer('cellular');
  try {
    expect(runsWhileWaiting).toBe(0);
    await expect(second).resolves.toBeUndefined();
    expect(run.mock.calls).toEqual([
      [{ userInitiated: true, allowsCellularAccess: true }],
    ]);
  } finally {
    held.settle(committedRun);
    await Promise.all([automatic, first, second]);
  }
});

test.each([1, 'true', {}])(
  'ignores a truthy non-boolean pending-task reply (%p)',
  async value => {
    const { controller, module, run } = setup();
    await controller.start();
    module.hasBackgroundTask.mockResolvedValueOnce(value);

    await controller.resumeDailyTask();

    expect(module.hasBackgroundTask).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(module.finishBackgroundTask).not.toHaveBeenCalled();
  },
);
