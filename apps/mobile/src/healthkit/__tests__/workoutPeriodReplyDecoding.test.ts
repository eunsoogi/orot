import { installNativeModule } from '../../../test-support/installNativeModule';
import { readOwnedWorkoutPeriod } from '../ownedWorkoutPeriodRead';

const period = {
  fromInclusive: '2026-10-01T00:00:00.000Z',
  toExclusive: '2026-10-08T00:00:00.000Z',
};
const reply = {
  ...period,
  status: 'available',
  sampleCount: 5,
  minimum: 60,
  mean: 120,
  maximum: 180,
  firstSampleAtMs: Date.parse('2026-10-01T00:10:00.000Z'),
  lastSampleAtMs: Date.parse('2026-10-01T00:50:00.000Z'),
  membershipRevision: 'v1:' + 'a'.repeat(64),
};

const restore: (() => void)[] = [];
function install(query: jest.Mock) {
  const cancel = jest.fn();
  restore.push(
    installNativeModule('HealthKitModule', {
      queryWorkoutPeriodHeartRate: query,
      cancelWorkoutPeriodHeartRate: cancel,
    }),
  );
  return cancel;
}
afterEach(() => {
  while (restore.length) restore.pop()!();
});

const read = (signal = new AbortController().signal) =>
  readOwnedWorkoutPeriod(period, {
    repository: {
      listHealthObservationPage: async () => ({
        records: [],
        nextCursor: null,
      }),
    },
    signal,
    current: () => true,
    confirm: async () => true,
  });

// Match the native accumulator's compensated additions and final division.
function nativeMean(bpm: number, count: number) {
  let sum = 0;
  let compensation = 0;
  for (let i = 0; i < count; i++) {
    const adjustment = bpm - compensation;
    const next = sum + adjustment;
    compensation = next - sum - adjustment;
    sum = next;
  }
  return sum / count;
}

test.each([
  { bound: 60.6, count: 9, direction: -1 },
  { bound: 83.2, count: 13, direction: 1 },
])(
  'a machine rounding overflow ($direction) still reads as the exact bound',
  async ({ bound, count, direction }) => {
    const mean = nativeMean(bound, count);
    expect(Math.sign(mean - bound)).toBe(direction);
    const query = jest.fn(async () => ({
      ...reply,
      sampleCount: count,
      minimum: bound,
      maximum: bound,
      mean,
    }));
    install(query);
    expect((await read()).result).toMatchObject({
      status: 'available',
      mean: bound,
    });
    expect(query).toHaveBeenCalledTimes(1);
  },
);

test.each([
  { minimum: 83.2, maximum: 83.2, mean: 83.19 },
  { minimum: 83.2, maximum: 83.2, mean: 83.21 },
  { minimum: 83.20000000000002, maximum: 83.2, mean: 83.2 },
])(
  'a materially wrong mean or reversed range stays unavailable',
  async values => {
    const query = jest.fn(async () => ({ ...reply, ...values }));
    install(query);
    expect((await read()).result).toEqual({ status: 'unavailable' });
    expect(query).toHaveBeenCalledTimes(1);
  },
);

test.each(['published', 'bad-timestamps', 'cancelled', 'opted-out'] as const)(
  'exposes only fixed opt-in markers for the %s reply',
  async scenario => {
    const report = jest.fn();
    restore.push(
      installNativeModule('OrotProviderDiagnostics', {
        enabled: scenario !== 'opted-out',
        report,
      }),
    );
    const abort = new AbortController();
    const query = jest.fn(async (_request: { callId: string }) => {
      if (scenario === 'cancelled') abort.abort();
      return scenario === 'bad-timestamps'
        ? { ...reply, firstSampleAtMs: Date.parse(period.fromInclusive) - 1 }
        : reply;
    });
    const cancel = install(query);
    const { result } = await read(abort.signal);

    if (scenario === 'cancelled') {
      expect(result).toBeUndefined();
      expect(cancel.mock.calls).toEqual([[query.mock.calls[0]![0].callId]]);
    } else {
      expect(result?.status).toBe(
        scenario === 'bad-timestamps' ? 'unavailable' : 'available',
      );
      expect(cancel).not.toHaveBeenCalled();
    }
    const markers = report.mock.calls.filter(([, stage]) =>
      ['shared_decode', 'shared_finalproof'].includes(stage),
    );
    const mark = (stage: string, outcome: string) => [
      'workout_period',
      stage,
      outcome,
    ];
    if (scenario === 'opted-out') expect(report).not.toHaveBeenCalled();
    else if (scenario === 'cancelled')
      expect(markers).toEqual([
        mark('shared_decode', 'cancelled'),
        mark('shared_finalproof', 'cancelled'),
      ]);
    else
      expect(markers).toEqual([
        mark(
          'shared_decode',
          scenario === 'published' ? 'available' : 'timestamps_invalid',
        ),
        mark('shared_finalproof', 'started'),
        mark('shared_finalproof', 'completed'),
      ]);
  },
);
