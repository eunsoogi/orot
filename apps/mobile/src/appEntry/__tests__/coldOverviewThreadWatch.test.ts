import { watchJavaScriptThread } from '../coldOverviewThreadWatch';

test('a timer that comes late tells how long JavaScript could not answer', () => {
  jest.useFakeTimers();
  try {
    let now = 0;
    let watching = true;
    const paused = jest.fn();
    const pass = (ms: number) => {
      now += ms;
      jest.runOnlyPendingTimers();
    };
    watchJavaScriptThread(
      paused,
      () => watching,
      () => now,
    );
    pass(16);
    // One long frame is not a pause.
    pass(60);
    expect(paused).not.toHaveBeenCalled();
    pass(316);
    expect(paused.mock.calls).toEqual([[92, 392]]);
    // Not more marks than the record has room for beside the others.
    for (let pause = 0; pause < 60; pause++) pass(200);
    expect(paused).toHaveBeenCalledTimes(40);
    expect(jest.getTimerCount()).toBe(0);

    watchJavaScriptThread(
      paused,
      () => watching,
      () => now,
    );
    watching = false;
    pass(500);
    expect(paused).toHaveBeenCalledTimes(40);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
