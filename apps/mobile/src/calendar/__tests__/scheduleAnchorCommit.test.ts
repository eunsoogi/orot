import { createScheduleAnchorCommitHandoff } from '../scheduleAnchorCommit';

describe('native Schedule anchor receipt', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const sample = (generation: number, offset: number) => ({
    index: 20,
    generation,
    offset,
  });

  test('uses only the current physically applied native offset', () => {
    const fallback = jest.fn();
    const publish = jest.fn();
    const gate = createScheduleAnchorCommitHandoff(fallback, publish);
    gate.stage(sample(1, 300), 100);
    gate.stage(sample(2, 900), 105);
    gate.settled(1, 300);
    gate.settled(2, 890); // UIKit clamped at the end of the range.
    gate.settled(2, 900);
    jest.advanceTimersByTime(100);
    expect(publish.mock.calls).toEqual([[890, 105]]);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('a physically applied offset suppresses a race with a delayed marker receipt', () => {
    const fallback = jest.fn();
    const publish = jest.fn();
    const gate = createScheduleAnchorCommitHandoff(fallback, publish);
    gate.stage(sample(1, 300), 100);
    gate.observeOffset(300.5);
    jest.advanceTimersByTime(64);
    gate.settled(1, 300.5);
    expect(publish.mock.calls).toEqual([[300.5, 100]]);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('a detached row recovers the newest layout without restarting the deadline', () => {
    const fallback = jest.fn();
    const publish = jest.fn();
    const gate = createScheduleAnchorCommitHandoff(fallback, publish);
    gate.stage(sample(1, 300), 100);
    jest.advanceTimersByTime(50);
    gate.stage(sample(2, 900), 105);
    jest.advanceTimersByTime(14);
    gate.settled(2, 900);
    expect(fallback.mock.calls).toEqual([[900, 105]]);
    expect(publish).not.toHaveBeenCalled();
    gate.stage(sample(3, 950), 108);
    gate.clear(); // Manual drag/route retirement must not jump.
    jest.advanceTimersByTime(100);
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});
