import { waitForSavedReportSourceRead } from '../savedReportSourceReadGate';

test('a dismissal before the read starts does not announce that the read is armed', async () => {
  const dismissed = new AbortController();
  dismissed.abort();
  const armed = jest.fn();
  await expect(
    waitForSavedReportSourceRead(dismissed.signal, undefined, armed),
  ).resolves.toBe(false);
  expect(armed).not.toHaveBeenCalled();
});

test('the first read already listens for dismissal when it announces readiness', async () => {
  const dismissal = new AbortController();
  const armed = jest.fn(() => dismissal.abort());
  await expect(
    waitForSavedReportSourceRead(dismissal.signal, undefined, armed),
  ).resolves.toBe(false);
  expect(armed).toHaveBeenCalledTimes(1);
});

test('an undisrupted reopened read completes only after its synthetic hold', async () => {
  jest.useFakeTimers();
  try {
    const release = jest.fn();
    const read = waitForSavedReportSourceRead(
      new AbortController().signal,
      3000,
    );
    read.then(release);
    await jest.advanceTimersByTimeAsync(2999);
    expect(release).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(release).toHaveBeenCalledWith(true);
  } finally {
    jest.useRealTimers();
  }
});
