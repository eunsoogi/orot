import { createDailyReportSceneAdmission } from './dailyReportSceneAdmission';

const first = '10000000-0000-0000-0000-000000000000';
const second = '20000000-0000-0000-0000-000000000000';
const ready = (window = first, lock = first) => ({
  status: 'ready',
  window,
  lock,
});
const observe = () => {
  const callbacks = new Set<
    (event: { kind: string; available?: boolean } | null) => void
  >();
  const sample = jest.fn<Promise<unknown>, []>();
  const retire = jest.fn();
  const admission = createDailyReportSceneAdmission(
    {
      sample,
      subscribe(listener) {
        callbacks.add(listener);
        return () => {
          callbacks.delete(listener);
        };
      },
    },
    retire,
  );
  return {
    ...admission,
    sample,
    retire,
    callbacks,
    emit(kind: string, available?: boolean) {
      for (const callback of callbacks) callback({ kind, available });
    },
  };
};
const live = () => true;
const signal = () => new AbortController().signal;

test('a pending native scene does not retire the exact report and waits for a fresh wake proof', async () => {
  const scope = observe();
  scope.sample
    .mockResolvedValueOnce({ status: 'pending' })
    .mockResolvedValue(ready());
  const pending = scope.confirm(signal(), live);
  await Promise.resolve();
  expect(scope.sample).toHaveBeenCalledTimes(1);
  expect(scope.retire).not.toHaveBeenCalled();
  scope.emit('daily-report-scene');
  await expect(pending).resolves.toBe(true);
  await expect(scope.confirm(signal(), live)).resolves.toBe(true);
  expect(scope.sample).toHaveBeenCalledTimes(3);
  scope.dispose();
  expect(scope.callbacks.size).toBe(0);
});

test('a newer wake supersedes a held ready response and a mismatched window cannot revive the same stamp', async () => {
  const scope = observe();
  scope.sample.mockResolvedValueOnce(ready());
  await expect(scope.confirm(signal(), live)).resolves.toBe(true);
  let release!: (sample: unknown) => void;
  scope.sample.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  scope.sample.mockResolvedValueOnce(ready(second));
  const pending = scope.confirm(signal(), live);
  scope.emit('daily-report-scene');
  release(ready());
  await expect(pending).resolves.toBe(false);
  expect(scope.retire).toHaveBeenCalledTimes(1);
  expect(scope.callbacks.size).toBe(0);
});

test('a lock cancels the old proof and only a new action can sample the unlocked generation', async () => {
  const scope = observe();
  scope.sample.mockResolvedValue(ready());
  await expect(scope.confirm(signal(), live)).resolves.toBe(true);
  const held = Promise.withResolvers<unknown>();
  scope.sample.mockReturnValueOnce(held.promise);
  const pending = scope.confirm(signal(), live);
  scope.emit('protectedData', false);
  held.resolve(ready());
  await expect(pending).resolves.toBe(false);
  await expect(scope.confirm(signal(), live)).resolves.toBe(false);
  scope.emit('daily-report-scene');
  expect(scope.retire).not.toHaveBeenCalled();
  expect(scope.sample).toHaveBeenCalledTimes(2);
  scope.emit('protectedData', true);
  expect(scope.sample).toHaveBeenCalledTimes(2);
  scope.sample.mockResolvedValueOnce(ready(first, second));
  await expect(scope.confirm(signal(), live)).resolves.toBe(true);
  scope.sample.mockResolvedValueOnce({ status: 'denied' });
  await expect(scope.confirm(signal(), live)).resolves.toBe(false);
  expect(scope.retire).not.toHaveBeenCalled();
  scope.dispose();
});

test.each(['daily-report-scene-retired'])(
  'real %s retirement wins over an older ready callback',
  async kind => {
    const scope = observe();
    let release!: (sample: unknown) => void;
    scope.sample.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    );
    const pending = scope.confirm(signal(), live);
    scope.emit(kind, false);
    release(ready());
    await expect(pending).resolves.toBe(false);
    await expect(scope.confirm(signal(), live)).resolves.toBe(false);
    expect(scope.sample).toHaveBeenCalledTimes(1);
    expect(scope.callbacks.size).toBe(0);
  },
);

test('route cancellation settles the wait but does not revoke the independently current publication', async () => {
  const scope = observe();
  scope.sample.mockResolvedValue(ready());
  const owner = new AbortController();
  const pending = scope.confirm(owner.signal, live);
  owner.abort();
  await expect(pending).resolves.toBe(false);
  await expect(scope.confirm(signal(), live)).resolves.toBe(true);
  expect(scope.retire).not.toHaveBeenCalled();
  scope.dispose();
});

test('native key or scene loss rejects the suspended ready sample without retiring the owned report', async () => {
  const scope = observe();
  const phases: string[] = [];
  const stop = scope.subscribePhase(phase => {
    phases.push(phase);
  });
  let release!: (sample: unknown) => void;
  scope.sample.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  scope.sample.mockResolvedValueOnce(ready());
  const waiting = scope.confirm(signal(), live);
  scope.emit('daily-report-scene-suspended');
  release(ready());
  await Promise.resolve();
  expect(scope.sample).toHaveBeenCalledTimes(1);
  expect(scope.retire).not.toHaveBeenCalled();
  scope.emit('daily-report-scene');
  await expect(waiting).resolves.toBe(true);
  expect(scope.sample).toHaveBeenCalledTimes(2);
  expect(phases).toEqual(['suspended', 'wake']);
  stop();
  scope.dispose();
});

test('same scene resumes after a positive native wake even when React phase did not change', async () => {
  const scope = observe();
  scope.sample.mockResolvedValue(ready());
  await expect(scope.confirm(signal(), live)).resolves.toBe(true);
  scope.emit('daily-report-scene-suspended');
  const waiting = scope.confirm(signal(), live);
  expect(scope.sample).toHaveBeenCalledTimes(1);
  scope.emit('daily-report-scene');
  await expect(waiting).resolves.toBe(true);
  expect(scope.sample).toHaveBeenCalledTimes(2);
  expect(scope.retire).not.toHaveBeenCalled();
  scope.dispose();
});
