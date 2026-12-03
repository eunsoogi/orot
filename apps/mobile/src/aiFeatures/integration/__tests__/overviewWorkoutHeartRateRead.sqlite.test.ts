import { NativeModules } from 'react-native';
import { isCurrentLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { createProtectedOverviewWorkoutHeartRateSource } from '../protectedOverviewWorkoutHeartRateSource';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { overviewWorkoutReadWindow } from '../../../routes/overview/overviewWorkoutSnapshotRecovery';
import {
  resultFor,
  setup,
} from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import {
  prepareApprovedOverviewWorkoutHeartRate,
  readApprovedOverviewWorkoutHeartRate,
} from '../overviewWorkoutHeartRateRead';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  'exact',
  'display-only',
  'denied',
  'requested-period',
  'earlier-period',
  'no-coverage',
  'mismatched-native-window',
  'submillisecond-period',
  'revoked',
] as const)(
  'only the approved and source-verified Overview workout value can be read (%s)',
  async mode => {
    const lane = await setup();
    const now = new Date();
    const { period } = overviewWorkoutReadWindow(undefined, now);
    const signal = new AbortController().signal;
    let protectedData = mode !== 'denied';
    const confirm = async () => protectedData;
    const requested = {
      fromInclusive: new Date(now.getTime() - 90 * 60_000).toISOString(),
      toExclusive: period.toExclusive,
    };
    const earlier = {
      fromInclusive: new Date(now.getTime() - 150 * 60_000).toISOString(),
      toExclusive: requested.fromInclusive,
    };
    const empty = {
      fromInclusive: new Date(now.getTime() - 5 * 60_000).toISOString(),
      toExclusive: period.toExclusive,
    };
    const approved =
      mode === 'requested-period'
        ? requested
        : mode === 'earlier-period'
          ? earlier
          : mode === 'no-coverage'
            ? empty
            : mode === 'submillisecond-period'
              ? {
                  ...period,
                  fromInclusive: period.fromInclusive.replace(/Z$/, '1Z'),
                }
              : period;
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
      if (mode === 'revoked') protectedData = false;
      if (mode === 'no-coverage')
        return {
          status: 'emptyVisible',
          workoutCohortPolicy: 'exact-visible-native-cohort',
        } as unknown as ReturnType<typeof resultFor>;
      return {
        ...resultFor({
          fromInclusive:
            mode === 'mismatched-native-window'
              ? requested.fromInclusive
              : request.fromInclusive,
          toExclusive: request.toExclusive,
        }),
        ...(mode === 'display-only'
          ? {}
          : { workoutCohortPolicy: 'exact-visible-native-cohort' }),
      };
    });
    try {
      const result = await readApprovedOverviewWorkoutHeartRate(
        approved,
        {
          database: await openLocalAgentMemoryDatabase(),
          repository: lane.repository,
          signal,
          current: () => true,
          confirm,
        },
        now,
      );
      if (
        mode === 'exact' ||
        mode === 'requested-period' ||
        mode === 'earlier-period'
      ) {
        expect(result?.fact).toEqual({
          category: 'workout_heart_rate',
          ...approved,
          meanBpm: 120,
        });
      } else {
        expect(result).toBeUndefined();
      }
      if (mode === 'denied' || mode === 'submillisecond-period') {
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      } else {
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledWith(
          expect.objectContaining({
            ...approved,
            workoutCohortPolicy: 'exact-visible-native-cohort',
          }),
        );
      }
      if (mode === 'requested-period' || mode === 'earlier-period') {
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts,
        ).toHaveLength(1);
        expect(result?.dependencies.map(item => item.record.id)).toEqual([
          mode === 'requested-period' ? lane.first.id : lane.second.id,
        ]);
      }
      if (mode === 'no-coverage') {
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts,
        ).toEqual([]);
      }
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      lane.close();
    }
  },
);

test('the approved workout observation retires on same-valued native membership replacement', async () => {
  const lane = await setup();
  let revision = 'v1:' + 'a'.repeat(64);
  const now = new Date();
  const { period } = overviewWorkoutReadWindow(undefined, now);
  const signal = new AbortController().signal;
  lane.queryWorkoutPeriodHeartRate.mockImplementation(async request => ({
    ...resultFor(request),
    membershipRevision: revision,
  }));
  try {
    const proof = await prepareApprovedOverviewWorkoutHeartRate(
      period,
      {
        database: await openLocalAgentMemoryDatabase(),
        repository: lane.repository,
        signal,
        current: () => true,
        confirm: async () => true,
      },
      now,
    );
    expect(proof?.fact.meanBpm).toBe(120);
    await expect(proof?.revalidate(signal)).resolves.toBe(true);
    revision = 'v1:' + 'b'.repeat(64);
    await expect(proof?.revalidate(signal)).resolves.toBe(false);
    revision = 'v1:' + 'a'.repeat(64);
    await expect(proof?.revalidate(signal)).resolves.toBe(false);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(3);
  } finally {
    lane.close();
  }
});

test('a new native protected generation cannot revive an approved workout read', async () => {
  const lane = await setup();
  const originalBridge = NativeModules.ConversationExecutionModule;
  let generation = '00000000-0000-0000-0000-000000000001';
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: async () => generation,
  };
  lane.queryWorkoutPeriodHeartRate.mockImplementation(async request =>
    resultFor(request),
  );
  const signal = new AbortController().signal;
  const { period } = overviewWorkoutReadWindow();
  try {
    const read = createProtectedOverviewWorkoutHeartRateSource(
      await openLocalAgentMemoryDatabase(),
      isCurrentLocalAgentMemoryDatabase,
    );
    const fact = await read(
      {
        ...period,
        toExclusive: new Date(
          Date.parse(period.toExclusive) + 60_000,
        ).toISOString(),
      },
      signal,
      () => true,
    );
    expect(fact?.fact.meanBpm).toBe(120);
    generation = '00000000-0000-0000-0000-000000000002';
    await expect(fact?.revalidate(signal)).resolves.toBe(false);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
  } finally {
    NativeModules.ConversationExecutionModule = originalBridge;
    lane.close();
  }
});

test('the selected workout read checks protection after the final preference lookup', async () => {
  const lane = await setup();
  const now = new Date();
  const { period } = overviewWorkoutReadWindow(undefined, now);
  const signal = new AbortController().signal;
  let generationCurrent = true;
  let preferenceReads = 0;
  lane.queryWorkoutPeriodHeartRate.mockImplementation(async request =>
    resultFor(request),
  );
  try {
    const result = await readApprovedOverviewWorkoutHeartRate(
      period,
      {
        database: await openLocalAgentMemoryDatabase(),
        repository: {
          listHealthObservationPage: lane.repository.listHealthObservationPage,
          async getSyncCheckpoint(key) {
            const saved = await lane.repository.getSyncCheckpoint(key);
            if (++preferenceReads === 2) generationCurrent = false;
            return saved;
          },
        },
        signal,
        current: () => true,
        confirm: async () => generationCurrent,
      },
      now,
    );
    expect(preferenceReads).toBe(2);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    expect(result).toBeUndefined();
  } finally {
    lane.close();
  }
});
