import { renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  one,
  setup,
  two,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../commonObservations/mapper';
import { healthKitSample } from '../commonObservations/testSupport';
import { useRecordsWorkoutMonthHeartRate } from '../useRecordsWorkoutMonthHeartRate';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test('a stored general pulse never enters the cohort that publishes linked workout days', async () => {
  const lane = await setup(openOpSqliteFileQueue());
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const workouts = [
      {
        ...lane.first,
        effectiveAt: '2035-01-05T12:00:00.000Z',
        endedAt: '2035-01-05T13:00:00.000Z',
      },
      {
        ...lane.second,
        effectiveAt: '2035-01-09T12:00:00.000Z',
        endedAt: '2035-01-09T13:00:00.000Z',
      },
    ] as const;
    for (const workout of workouts)
      await lane.repository.put('health_observation', workout);
    const overlapping = workouts[1].effectiveAt;
    const ordinary = mapCommonObservationSample(
      'heartRate',
      healthKitSample('heartRate', {
        startDate: overlapping,
        endDate: overlapping,
        value: 195,
      }),
    );
    if (ordinary.status !== 'mapped') throw new Error('Invalid pulse fixture');
    const record = toCommonObservationRecord(ordinary.observation, overlapping);
    await lane.repository.put('health_observation', record);
    const window = {
      fromInclusive: '2035-01-01T23:59:59.000Z',
      toInclusive: '2035-02-01T23:59:59.000Z',
    };
    const general = await lane.repository.listHealthObservationPage(null, 10, {
      category: 'heart_rate',
      ...window,
    });
    // Positive control through the ordinary scoped SQLite read.
    expect(general.records).toEqual([
      expect.objectContaining({
        id: record.id,
        effectiveAt: overlapping,
        value: ordinary.observation.value,
      }),
    ]);

    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const dayFormatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const days = [
      {
        date: dayFormatter.format(new Date(workouts[0].effectiveAt)),
        sampleCount: 1,
        minimum: 104,
        mean: 104,
        maximum: 104,
      },
      {
        date: dayFormatter.format(new Date(overlapping)),
        sampleCount: 2,
        minimum: 90,
        mean: 120,
        maximum: 150,
      },
    ];
    // HealthKit association is beyond the host. Inject a receipt only at its bridge.
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => ({
      ...request,
      status: 'available',
      minimum: 90,
      mean: 344 / 3,
      maximum: 150,
      sampleCount: 3,
      firstSampleAtMs: Date.parse(workouts[0].effectiveAt),
      lastSampleAtMs: Date.parse(overlapping),
      membershipRevision: 'v1:' + 'a'.repeat(64),
      timeZone,
      days,
    }));
    const view = await renderHook(() =>
      useRecordsWorkoutMonthHeartRate(window),
    );
    try {
      await waitFor(() => expect(view.result.current.status).toBe('available'));
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(
        lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts,
      ).toEqual(
        expect.arrayContaining(
          workouts.map((workout, index) => ({
            id: [one, two][index]!.toLowerCase(),
            start: workout.effectiveAt,
            end: workout.endedAt,
            sourceBundle: workout.provenance.source?.sourceIdentifier,
          })),
        ),
      );
      expect(
        lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts,
      ).toHaveLength(2);
      expect(lane.querySamples).not.toHaveBeenCalled();
      const result = view.result.current;
      if (result.status !== 'available')
        throw new Error('Missing workout receipt');
      expect(result.mean).toBeCloseTo(344 / 3);
      expect(result.days?.filter(day => day.statistics)).toEqual(
        days.map(({ date, ...statistics }) => ({ date, statistics })),
      );
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = previous;
    await lane.close();
  }
});
