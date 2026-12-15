import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { withOverviewHeartRateView } from '../../../conversationTools/overviewHeartRateView';
import { formatHeartRateBpm } from '../../../i18n/heartRateDisplay';
import { readOverviewWorkoutChoicePeriod } from '../../../routes/overview/readOverviewWorkoutChoicePeriod';
import { installOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  one,
  setup,
  two,
  workoutObservationAt,
} from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { createProtectedOverviewWorkoutHeartRateSource } from '../protectedOverviewWorkoutHeartRateSource';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const period = {
  fromInclusive: '2035-01-02T10:00:15.000Z',
  toExclusive: '2035-01-04T11:00:40.000Z',
};
const third = '36EF349F-5BDC-4320-83B7-F60AA857F669';
const firstSample = Date.parse(period.fromInclusive);
const lastSample = Date.parse(period.toExclusive) - 10_000;
// These are the bridge replies for the observations independently exercised
// by WorkoutPeriodQuantityRoutingTests. The middle day has no observations.
// Two workouts share the final series (90, 90, 93), so it counts once.
const snapshots = [
  { sampleCount: 4, minimum: 90, maximum: 150, mean: 423 / 4, displayed: 105 },
  { sampleCount: 4, minimum: 90, maximum: 160, mean: 433 / 4, displayed: 108 },
  { sampleCount: 3, minimum: 90, maximum: 93, mean: 273 / 3, displayed: 91 },
];

function resultAt(index: number) {
  const snapshot = snapshots[index];
  const workoutCohortPolicy = 'exact-visible-native-cohort';
  if (!snapshot)
    return { status: 'emptyVisible' as const, workoutCohortPolicy };
  const { sampleCount, minimum, maximum, mean } = snapshot;
  return {
    ...period,
    workoutCohortPolicy,
    status: 'available',
    sampleCount,
    minimum,
    maximum,
    mean,
    membershipRevision: 'v1:' + String(index).repeat(64),
    firstSampleAtMs: index < 2 ? firstSample : lastSample - 20_000,
    lastSampleAtMs: lastSample,
  };
}

async function fixture() {
  const lane = await setup();
  lane.queryWorkoutPeriodHeartRate.mockResolvedValue(resultAt(0));
  await lane.repository.put(
    'health_observation',
    workoutObservationAt(two, firstSample - 15_000),
  );
  await lane.repository.put(
    'health_observation',
    workoutObservationAt(third, lastSample - 15_000),
  );
  const database = await openLocalAgentMemoryDatabase();
  const source = createProtectedOverviewWorkoutHeartRateSource(
    database,
    isCurrentLocalAgentMemoryDatabase,
  );
  const registry = new LocalEvidenceReferenceRegistry();
  const signal = new AbortController().signal;
  const operationRunId = 'workout-period';
  const generic = jest.fn(async () => {
    throw new Error('Not an ordinary measurement.');
  });
  const build = (read: typeof source) =>
    withOverviewHeartRateView(
      createHealthContextTool(generic, registry, 'rag'),
      { readOverviewWorkoutHeartRateSource: read } as AiFeatureLocalData,
      registry,
      { signal, operationRunId },
      () => true,
    );
  async function search(tool = build(source), requested = period) {
    const input = tool.parseInput({
      view: 'overview_heart_rate',
      window: {
        ...requested,
        timeZone: 'UTC',
        heartRate: 'workout_heart_rate',
      },
    });
    const batch = await tool.search({
      input: input!,
      signal,
      operationRunId,
      operationKey: 'workout',
      resultLimit: 1,
      maxPayloadBytes: 4096,
      allowedScope: { sourceKinds: ['personal_record'] },
    });
    if ('status' in batch) throw new Error('Expected an evidence batch.');
    return batch;
  }
  const overview = () =>
    readOverviewWorkoutChoicePeriod(undefined, period, {
      repository: lane.repository,
      current: () => true,
      confirm: async () => true,
      signal,
      readSavedSelection: true,
    });
  return {
    ...lane,
    registry,
    signal,
    search,
    overview,
    source,
    build,
    generic,
  };
}

let scene: ReturnType<typeof installOverviewNativeSceneFixture>;
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2035-01-04T12:00:00Z'),
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  installFingerprint();
  scene = installOverviewNativeSceneFixture({
    encounterProtectedDataGeneration: async () =>
      '00000000-0000-4000-8000-000000000001',
  });
});
afterEach(() => {
  scene.restore();
  jest.useRealTimers();
});

test('the same partial period agrees with Overview across a correction, deletion and empty result', async () => {
  const lane = await fixture();
  let index = 0;
  lane.queryWorkoutPeriodHeartRate.mockImplementation(async () =>
    resultAt(index),
  );
  try {
    for (const expected of snapshots) {
      const { result } = await lane.overview();
      if (result?.status !== 'available')
        throw new Error('Missing Overview measurement.');
      expect(result.sampleCount).toBe(expected.sampleCount);
      expect(result.mean).toBe(expected.mean);
      const batch = await lane.search();
      expect(batch.items).toHaveLength(1);
      const item = batch.items[0]!;
      expect(item.content).toBe(
        'overview_workout_heart_rate: ' +
          JSON.stringify({
            category: 'workout_heart_rate',
            ...period,
            meanBpm: expected.displayed,
          }),
      );
      expect(formatHeartRateBpm(result.mean)).toBe(expected.displayed + ' BPM');
      expect(batch.coverage[0]).toMatchObject({ returnedCount: 1, gaps: [] });
      expect(JSON.stringify(batch)).not.toContain('membershipRevision');
      await expect(
        lane.registry.revalidateEvidence([item], lane.signal),
      ).resolves.toBe(true);
      index++;
      await expect(
        lane.registry.revalidateEvidence([item], lane.signal),
      ).resolves.toBe(false);
    }
    expect((await lane.overview()).result).toEqual({ status: 'emptyVisible' });
    await expect(lane.search()).resolves.toMatchObject({
      items: [],
      coverage: [
        { gaps: ['workout_heart_rate_exact_association_unavailable'] },
      ],
    });
    for (const [request] of lane.queryWorkoutPeriodHeartRate.mock.calls) {
      expect(request).toMatchObject(period);
      expect(request.workouts.map(row => row.id).sort()).toEqual(
        [one, two, third].map(id => id.toLowerCase()).sort(),
      );
    }
    expect(lane.generic).not.toHaveBeenCalled();
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
  } finally {
    lane.close();
  }
});

test('an earlier protected workout proof cannot answer a new period', async () => {
  const lane = await fixture();
  try {
    const prior = await lane.source(period, lane.signal, () => true);
    expect(prior).toBeDefined();
    const replay = lane.build(async () => prior);
    await expect(
      lane.search(replay, {
        ...period,
        fromInclusive: '2035-01-04T00:00:00.000Z',
      }),
    ).resolves.toMatchObject({
      items: [],
      coverage: [
        { gaps: ['workout_heart_rate_exact_association_unavailable'] },
      ],
    });
    expect(lane.registry.snapshot().entries).toHaveLength(0);
  } finally {
    lane.close();
  }
});

test.each([{ sampleCount: 5 }, { mean: 105.25 }])(
  'a changed measurement witness retires the rounded value even under a repeated revision (%j)',
  async change => {
    const lane = await fixture();
    try {
      const batch = await lane.search();
      expect(batch.items).toHaveLength(1);
      lane.queryWorkoutPeriodHeartRate.mockResolvedValue({
        ...resultAt(0),
        ...change,
      });
      await expect(
        lane.registry.revalidateEvidence(batch.items, lane.signal),
      ).resolves.toBe(false);
    } finally {
      lane.close();
    }
  },
);
