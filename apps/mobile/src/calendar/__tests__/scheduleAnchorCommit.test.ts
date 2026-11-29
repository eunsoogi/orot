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

  test('continues over the deadline while exact native receipts trail the newest JS frame', () => {
    const fallback = jest.fn();
    const publish = jest.fn();
    const gate = createScheduleAnchorCommitHandoff(fallback, publish);
    gate.stage(sample(1, 300), 100);
    for (let generation = 2; generation <= 7; generation++) {
      jest.advanceTimersByTime(16);
      gate.stage(sample(generation, 200 + 100 * generation), 99 + generation);
      const previousOffset = 200 + 100 * (generation - 1);
      gate.settled(generation - 1, previousOffset);
      gate.observeOffset(previousOffset);
      expect(fallback).not.toHaveBeenCalled();
    }
    expect(publish).not.toHaveBeenCalled();
    gate.settled(7, 900);
    jest.advanceTimersByTime(100);
    expect(publish.mock.calls).toEqual([[900, 106]]);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('duplicate or never-submitted receipts cannot keep a stalled marker alive', () => {
    const fallback = jest.fn();
    const publish = jest.fn();
    const gate = createScheduleAnchorCommitHandoff(fallback, publish);
    gate.stage(sample(1, 300), 100);
    gate.stage(sample(3, 800), 105); // React never committed generation 2.
    jest.advanceTimersByTime(40);
    gate.settled(1, 300);
    jest.advanceTimersByTime(50);
    gate.settled(1, 300);
    gate.settled(2, 600);
    gate.settled(3, Number.NaN);
    gate.stage(sample(4, 900), 107);
    jest.advanceTimersByTime(14);
    expect(fallback.mock.calls).toEqual([[900, 107]]);
    gate.settled(4, 900);
    expect(publish).not.toHaveBeenCalled();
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
