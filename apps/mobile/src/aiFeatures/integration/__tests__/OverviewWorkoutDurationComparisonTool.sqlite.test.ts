import { comparisonReceipt } from '../testSupport/comparisonReceipt';
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { loadOverviewMetrics } from '../../../routes/overview/metricLoader';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { captureConversationSources } from '../captureConversationSources';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';

test('ordinary Workouts Recent Changes follows the displayed source total, complete weeks, and current protected contributors', async () => {
  const oldExecution = NativeModules.ConversationExecutionModule;
  const oldFingerprint = NativeModules.OrotConsentFingerprint;
  const now = new Date(2035, 0, 21, 16);
  jest.useFakeTimers({
    now,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  let generation = '00000000-0000-4000-8000-000000000001';
  NativeModules.ConversationExecutionModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    encounterProtectedDataGeneration: async () => generation,
  };
  NativeModules.OrotConsentFingerprint = {
    sha256: async (value: string) =>
      require('node:crypto').createHash('sha256').update(value).digest('hex'),
  };
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    const put = (
      id: string,
      day: number,
      hour: number,
      amount: number,
      sensor = 'selected-workout-sensor',
      unit = 'min',
    ) => {
      const at = new Date(2035, 0, day, hour).toISOString();
      return records.put('health_observation', {
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        concept: 'workout_duration',
        observationKind: 'measurement',
        value: { kind: 'quantity', amount, unit },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: { system: 'healthkit', sourceIdentifier: sensor },
        },
      });
    };
    // A partial-day workout is displayed, but does not enter either average.
    await put('older-selected', 12, 12, 21.4);
    await put('recent-selected-a', 14, 12, 10.2);
    await put('recent-selected-b', 14, 13, 29.4);
    await put('late-selected', 20, 23, 40);
    await put('partial-selected', 21, 13, 200);
    await put('older-alternate', 12, 15, 100, 'alternate-workout-sensor');
    await put('recent-alternate', 20, 23, 110, 'alternate-workout-sensor');

    const data = {
      ...localData([]).data,
      ...createProtectedOverviewStepSource(
        database,
        candidate => candidate === database,
        async () => 'unavailable',
        async (asOf, demand, publish, metric) => {
          await database.transaction(async tx => {
            publish(
              await readSelectedOverviewStepChange(tx, asOf, demand, metric),
            );
          });
          return 'published';
        },
      ),
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const signal = new AbortController().signal;
    const tool = createConversationToolBundle({
      data,
      registry,
      observer: { inputOrigin: 'composer' },
      researchInputs: createResearchInputTracker(registry),
      publicSearchSucceeded: false,
      preparationOwner: { operationRunId: 'workouts', signal },
    }).tools.find(selected => selected.id === 'local-personal-records')!;
    const input = {
      view: 'overview_workout_duration_comparison',
      query: 'Workouts Recent Changes',
    };
    const request = {
      operationRunId: 'workouts',
      operationKey: 'workout-comparison',
      allowedScope: { sourceKinds: ['personal_record' as const] },
      input,
      signal,
      resultLimit: 1,
      maxPayloadBytes: 4096,
    };
    const search = async () => {
      const result = await tool.search(request);
      if ('status' in result)
        throw new Error('Expected a safe evidence batch.');
      return result;
    };
    expect(tool.parseInput(input)).toEqual(input);
    await saveOverviewMetricSelection(records, ['sleep', 'steps']);
    await expect(search()).resolves.toMatchObject({
      items: [],
      coverage: [
        { gaps: ['overview_workout_duration_comparison_unavailable'] },
      ],
    });

    await saveOverviewMetricSelection(records, ['workouts', 'steps']);
    await put(
      'same-sensor-other-unit',
      20,
      12,
      123,
      'selected-workout-sensor',
      's',
    );
    expect(
      (await loadOverviewMetrics(database, now)).metrics.workouts?.comparison,
    ).toBeNull();
    await expect(search()).resolves.toMatchObject({ items: [] });
    await records.delete('health_observation', 'same-sensor-other-unit');

    const { metrics } = await loadOverviewMetrics(database, now);
    expect(metrics.workouts?.comparison).toMatchObject({
      previous: 121.4,
      recent: 94.8,
      previousCoverage: 1,
      recentCoverage: 2,
    });
    const result = await search();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.content).toBe(
      'overview_workout_duration_comparison: ' +
        JSON.stringify({
          metric: 'workout_duration',
          statistic: 'all_workout_sources_recorded_day_mean',
          previous: {
            from: '2035-01-07',
            through: '2035-01-13',
            recordedDays: 1,
            totalDays: 7,
            mean: 121,
          },
          recent: {
            from: '2035-01-14',
            through: '2035-01-20',
            recordedDays: 2,
            totalDays: 7,
            mean: 95,
          },
          direction: 'down',
          magnitude: 27,
          unit: 'min',
        }),
    );
    expect(JSON.stringify(result)).not.toMatch(
      /older-selected|workout-sensor|partial-selected/,
    );
    const guarded = (items: typeof result.items) =>
      revalidateWithLocalDeletionGuard(
        items,
        signal,
        registry.revalidateEvidence.bind(registry),
        registry.resolve.bind(registry),
        {
          openRecords: async () => records,
          openMemoryDatabase: async () => database,
        },
      );
    await expect(guarded(result.items)).resolves.toBe(true);
    const { sources } = await captureConversationSources(
      result.items,
      registry,
      signal,
    );
    const [captured] = sources;
    if (!captured || !('records' in captured))
      throw new Error('Expected exact contributors.');
    expect(captured.records.map(record => record.id).sort()).toEqual([
      'late-selected',
      'older-alternate',
      'older-selected',
      'recent-alternate',
      'recent-selected-a',
      'recent-selected-b',
    ]);

    // Even a same-rendered-value revision must retire this source permanently.
    await put('recent-alternate', 20, 23, 110.05, 'alternate-workout-sensor');
    await expect(guarded(result.items)).resolves.toBe(false);
    await expect(
      data.restoreOverviewStepChangeSource?.(
        comparisonReceipt(captured.reference.locator),
        signal,
      ),
    ).resolves.toBeUndefined();

    const replacement = await search();
    expect(replacement.items).toHaveLength(1);
    await expect(guarded(replacement.items)).resolves.toBe(true);
    generation = '00000000-0000-4000-8000-000000000002';
    await expect(guarded(replacement.items)).resolves.toBe(false);
  } finally {
    close();
    NativeModules.ConversationExecutionModule = oldExecution;
    NativeModules.OrotConsentFingerprint = oldFingerprint;
    jest.useRealTimers();
  }
});
