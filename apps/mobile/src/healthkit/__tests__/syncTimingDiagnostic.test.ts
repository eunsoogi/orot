import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';
import {
  beginHealthSyncPhaseTiming,
  measureHealthSyncOperation,
  observeHealthSyncTiming,
} from '../syncTimingDiagnostic';

jest.mock('../../providers/diagnostics', () => ({
  readProviderDiagnosticsBridge: jest.fn(),
}));

const readBridge = jest.mocked(readProviderDiagnosticsBridge);
let clock: number | Error;
let now: jest.SpiedFunction<typeof performance.now>;
let stopObserver: (() => void) | undefined;

beforeEach(() => {
  clock = 0;
  readBridge.mockReset();
  now = jest.spyOn(performance, 'now').mockImplementation(() => {
    if (clock instanceof Error) throw clock;
    return clock;
  });
});

afterEach(() => {
  stopObserver?.();
  stopObserver = undefined;
  jest.restoreAllMocks();
});

function attachSink() {
  const bridge = { healthSyncPhaseTimingEnabled: true, report: jest.fn() };
  readBridge.mockReturnValue(bridge);
  return bridge;
}

test('the default and generic diagnostics path have no clock or operation wrapper', async () => {
  const report = jest.fn();
  readBridge.mockReturnValue({ report });
  const operation = jest.fn(() => Promise.resolve(7));
  const timing = beginHealthSyncPhaseTiming();
  expect(timing).toBeUndefined();
  expect(now).not.toHaveBeenCalled();
  const actual = measureHealthSyncOperation(timing?.query, operation);
  expect(actual).toBe(operation.mock.results[0]?.value);
  await expect(actual).resolves.toBe(7);
  expect(operation).toHaveBeenCalledTimes(1);
  expect(report).not.toHaveBeenCalled();
});

test('a late, replaced, or method-swapped sink cannot inherit a pending run', () => {
  const observer = jest.fn();
  stopObserver = observeHealthSyncTiming(observer);
  const fixtureOnly = beginHealthSyncPhaseTiming()!;
  const first = attachSink();
  fixtureOnly.finish('sleep', 2);
  expect(observer).toHaveBeenCalledTimes(1);
  expect(first.report).not.toHaveBeenCalled();

  const oldOwner = beginHealthSyncPhaseTiming()!;
  const second = attachSink();
  oldOwner.finish('sleep', 2);
  expect(second.report).not.toHaveBeenCalled();

  const oldReport = beginHealthSyncPhaseTiming()!;
  const previousReport = second.report;
  second.report = jest.fn();
  oldReport.finish('sleep', 2);
  expect(second.report).not.toHaveBeenCalled();
  expect(previousReport).not.toHaveBeenCalled();
  expect(observer).toHaveBeenCalledTimes(3);
});

test('only one bounded phase receipt is emitted; errors and return values stay original', async () => {
  clock = 2;
  const { report } = attachSink();
  const timing = beginHealthSyncPhaseTiming()!;
  await expect(
    timing.query(async () => {
      clock = 10_800_002;
      return 7;
    }),
  ).resolves.toBe(7);
  const failure = new Error('synthetic operation failure');
  await expect(
    timing.persist(() => {
      clock = 10_800_003;
      throw failure;
    }),
  ).rejects.toBe(failure);
  timing.finish('bloodPressure', 1);
  timing.finish('bloodPressure', 1);
  expect(report.mock.calls).toEqual([
    ['health_sync_phase_timing', 'bloodPressure', '10800001,1,10800000,1'],
  ]);
});

test.each([100, Number.NaN, Number.POSITIVE_INFINITY, new Error('clock')])(
  'an invalid monotonic sample drops the whole diagnostic without changing results (%p)',
  async invalid => {
    clock = 200;
    const { report } = attachSink();
    const timing = beginHealthSyncPhaseTiming()!;
    await timing.query(async () => {
      clock = 220;
    });
    await expect(
      timing.persist(async () => {
        clock = invalid;
        return 9;
      }),
    ).resolves.toBe(9);
    clock = 900;
    timing.finish('sleep', 1);
    expect(report).not.toHaveBeenCalled();
  },
);

test('a native diagnostic failure and a failing observer cannot escape', () => {
  const { report } = attachSink();
  report.mockImplementation(() => {
    throw new Error('synthetic sink failure');
  });
  stopObserver = observeHealthSyncTiming(() => {
    throw new Error('synthetic observer failure');
  });
  expect(() => beginHealthSyncPhaseTiming()!.finish('sleep', 1)).not.toThrow();
  clock = new Error('start clock');
  expect(beginHealthSyncPhaseTiming()).toBeUndefined();
});
