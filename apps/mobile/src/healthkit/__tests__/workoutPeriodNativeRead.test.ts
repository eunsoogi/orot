import { Platform } from 'react-native';
import { optionalHealthKitNativeModule } from '../healthKitNativeModule';
import { readWorkoutPeriodHeartRate } from '../workoutPeriodNativeRead';

jest.mock('../healthKitNativeModule', () => ({
  optionalHealthKitNativeModule: jest.fn(),
}));

const mockNativeModule = jest.mocked(optionalHealthKitNativeModule);

const period = {
  fromInclusive: '2026-10-01T00:00:00.000Z',
  toExclusive: '2026-10-01T01:00:00.000Z',
};

const availableReply = {
  status: 'available',
  fromInclusive: period.fromInclusive,
  toExclusive: period.toExclusive,
  sampleCount: 2,
  minimum: 110,
  mean: 120,
  maximum: 130,
  firstSampleAtMs: Date.parse('2026-10-01T00:10:00.000Z'),
  lastSampleAtMs: Date.parse('2026-10-01T00:50:00.000Z'),
  membershipRevision: 'v1:' + 'a'.repeat(64),
};

describe('readWorkoutPeriodHeartRate strict cohort contract', () => {
  const originalOs = Platform.OS;

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'ios',
    });
  });

  afterEach(() => {
    mockNativeModule.mockReset();
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: originalOs,
    });
  });

  it('notes transient busy refusals even without workoutCohortPolicy in strict mode', async () => {
    mockNativeModule.mockReturnValue({
      queryWorkoutPeriodHeartRate: jest
        .fn()
        .mockResolvedValue({ status: 'unavailable', reason: 'busy' }),
      cancelWorkoutPeriodHeartRate: jest.fn(),
    });
    const noteBusy = jest.fn();
    const result = await readWorkoutPeriodHeartRate(
      period,
      [],
      new AbortController().signal,
      { requireVisiblePeriodMatch: true },
      noteBusy,
    );
    expect(result).toEqual({ status: 'unavailable' });
    expect(noteBusy).toHaveBeenCalledTimes(1);
  });

  it('accepts strict emptyVisible only when native confirms exact cohort policy', async () => {
    mockNativeModule.mockReturnValue({
      queryWorkoutPeriodHeartRate: jest
        .fn()
        .mockResolvedValueOnce({
          status: 'emptyVisible',
          workoutCohortPolicy: 'exact-visible-native-cohort',
        })
        .mockResolvedValueOnce({ status: 'emptyVisible' })
        .mockResolvedValueOnce({ status: 'emptyVisible' }),
      cancelWorkoutPeriodHeartRate: jest.fn(),
    });
    const signal = new AbortController().signal;
    await expect(
      readWorkoutPeriodHeartRate(period, [], signal, {
        requireVisiblePeriodMatch: true,
      }),
    ).resolves.toEqual({ status: 'emptyVisible' });
    await expect(
      readWorkoutPeriodHeartRate(period, [], signal, {
        requireVisiblePeriodMatch: true,
      }),
    ).resolves.toEqual({ status: 'unavailable' });
    await expect(
      readWorkoutPeriodHeartRate(period, [], signal),
    ).resolves.toEqual({ status: 'emptyVisible' });
  });

  it('rejects strict available replies missing exact workoutCohortPolicy', async () => {
    mockNativeModule.mockReturnValue({
      queryWorkoutPeriodHeartRate: jest
        .fn()
        .mockResolvedValueOnce(availableReply)
        .mockResolvedValueOnce({
          ...availableReply,
          workoutCohortPolicy: 'exact-visible-native-cohort',
        }),
      cancelWorkoutPeriodHeartRate: jest.fn(),
    });
    const signal = new AbortController().signal;
    await expect(
      readWorkoutPeriodHeartRate(period, [], signal, {
        requireVisiblePeriodMatch: true,
      }),
    ).resolves.toEqual({ status: 'unavailable' });
    await expect(
      readWorkoutPeriodHeartRate(period, [], signal, {
        requireVisiblePeriodMatch: true,
      }),
    ).resolves.toMatchObject({ status: 'available', mean: 120 });
  });

  it('keeps the daily chart when compensated fractional mean rounds outside equal BPM bounds', async () => {
    const measured = 96.4;
    // Compensated native accumulation of these three equal quantities
    // produces the rounded product below before division.
    const nativeMean = (measured * 3) / 3;
    expect(nativeMean).toBeGreaterThan(measured);
    const zone = 'UTC';
    const statistics = {
      sampleCount: 3,
      minimum: measured,
      mean: nativeMean,
      maximum: measured,
    };
    const day = { date: '2026-10-01', ...statistics };
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        ...availableReply,
        ...statistics,
        timeZone: zone,
        days: [day],
      })
      .mockResolvedValueOnce({
        ...availableReply,
        ...statistics,
        timeZone: zone,
        days: [{ ...day, mean: measured + 0.01 }],
      })
      .mockResolvedValueOnce({ status: 'emptyVisible' });
    mockNativeModule.mockReturnValue({
      queryWorkoutPeriodHeartRate: query,
      cancelWorkoutPeriodHeartRate: jest.fn(),
    });
    const read = () =>
      readWorkoutPeriodHeartRate(period, [], new AbortController().signal, {
        timeZone: zone,
      });
    await expect(read()).resolves.toMatchObject({
      status: 'available',
      mean: measured,
      days: [{ date: day.date, statistics: { ...statistics, mean: measured } }],
    });
    await expect(read()).resolves.not.toHaveProperty('days');
    await expect(read()).resolves.toEqual({ status: 'emptyVisible' });
  });
  it('retains the proved aggregate without charting shifted days across the UTC date boundary', async () => {
    const timeZone = 'America/Los_Angeles';
    const zonedPeriod = {
      fromInclusive: '2026-03-08T07:00:00.000Z',
      toExclusive: '2026-03-12T07:00:00.000Z',
    };
    const first = {
      date: '2026-03-08',
      sampleCount: 3,
      minimum: 60,
      mean: 80,
      maximum: 100,
    };
    const last = {
      date: '2026-03-10',
      sampleCount: 1,
      minimum: 150,
      mean: 150,
      maximum: 150,
    };
    const native = {
      ...availableReply,
      ...zonedPeriod,
      timeZone,
      sampleCount: 4,
      minimum: 60,
      mean: 97.5,
      maximum: 150,
      firstSampleAtMs: Date.parse('2026-03-08T10:05:00.000Z'),
      lastSampleAtMs: Date.parse('2026-03-11T06:59:59.000Z'),
    };
    const query = jest
      .fn()
      .mockResolvedValueOnce({ ...native, days: [first, last] })
      .mockResolvedValueOnce({
        ...native,
        days: [
          { ...first, date: '2026-03-09' },
          { ...last, date: '2026-03-11' },
        ],
      });
    mockNativeModule.mockReturnValue({
      queryWorkoutPeriodHeartRate: query,
      cancelWorkoutPeriodHeartRate: jest.fn(),
    });
    const read = () =>
      readWorkoutPeriodHeartRate(
        zonedPeriod,
        [],
        new AbortController().signal,
        {
          timeZone,
        },
      );
    const good = await read();
    const shifted = await read();
    expect(good.status).toBe('available');
    expect(shifted.status).toBe('available');
    if (good.status !== 'available' || shifted.status !== 'available')
      throw new Error('Missing aggregate');
    expect(
      good.days?.filter(day => day.statistics).map(day => day.date),
    ).toEqual(['2026-03-08', '2026-03-10']);
    expect(
      good.days?.find(day => day.date === '2026-03-09')?.statistics,
    ).toBeNull();
    const { days, ...headline } = good;
    expect(days).toBeDefined();
    expect(shifted).toEqual(headline);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
