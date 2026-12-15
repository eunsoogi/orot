import { comparisonReceipt } from '../testSupport/comparisonReceipt';
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../../healthEvidence/healthContext/generation';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { readSelectedOverviewProjection } from '../../../routes/overview/selectedOverviewSnapshot';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { captureConversationSources } from '../captureConversationSources';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';

test('ordinary Sleep Recent Changes follows the display interval union and retains every approved overlapping source row', async () => {
  const previousExecution = NativeModules.ConversationExecutionModule;
  const previousFingerprint = NativeModules.OrotConsentFingerprint;
  const now = new Date(2035, 0, 21, 16);
  jest.useFakeTimers({
    now,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  NativeModules.ConversationExecutionModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    encounterProtectedDataGeneration: async () =>
      '00000000-0000-4000-8000-000000000001',
  };
  NativeModules.OrotConsentFingerprint = {
    sha256: async (value: string) =>
      require('node:crypto').createHash('sha256').update(value).digest('hex'),
  };
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    await database.transaction(ensureHealthContextGeneration);
    const records = createRecordRepository(database);
    const at = (day: number, hour: number) =>
      new Date(2035, 0, day, hour).toISOString();
    const put = (
      id: string,
      effectiveAt: string,
      endedAt: string,
      sensor = 'local-sleep-watch',
      text = 'asleepCore',
    ) =>
      records.put('health_observation', {
        id,
        effectiveAt,
        endedAt,
        recordedAt: effectiveAt,
        ingestedAt: effectiveAt,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'measurement',
        value: { kind: 'text', text },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: { system: 'healthkit', sourceIdentifier: sensor },
        },
      });
    await put('crosses-previous-start', at(6, 23), at(7, 2));
    await put('recent-asleep', at(14, 1), at(14, 5));
    await put('recent-contained', at(14, 2), at(14, 4));
    await put(
      'recent-awake',
      at(14, 2),
      at(14, 3),
      'local-sleep-watch',
      'awake',
    );
    await put('partial-current-day', at(21, 0), at(21, 10));

    const data = {
      ...localData([]).data,
      ...createProtectedOverviewStepSource(
        database,
        candidate => candidate === database,
        async () => 'unavailable',
        async (asOf, signal, publish, metric) => {
          await database.transaction(async tx => {
            publish(
              await readSelectedOverviewStepChange(tx, asOf, signal, metric),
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
      preparationOwner: { operationRunId: 'sleep', signal },
    }).tools.find(selected => selected.id === 'local-personal-records')!;
    const input = {
      view: 'overview_sleep_comparison',
      query: 'Sleep Recent Changes',
    };
    const search = async () => {
      const result = await tool.search({
        operationRunId: 'sleep',
        operationKey: 'comparison',
        allowedScope: { sourceKinds: ['personal_record'] },
        input,
        signal,
        resultLimit: 1,
        maxPayloadBytes: 4096,
      });
      if ('status' in result)
        throw new Error('Expected a safe evidence batch.');
      return result;
    };
    expect(tool.parseInput(input)).toEqual(input);
    const display = () => readSelectedOverviewProjection(database, now);

    // A second recognized sensor in only one week suppresses both surfaces.
    await put(
      'different-source-recent',
      at(16, 1),
      at(16, 5),
      'other-sleep-watch',
    );
    expect((await display()).chart.metrics.sleep?.comparison).toBeNull();
    await expect(search()).resolves.toMatchObject({
      items: [],
      coverage: [{ gaps: ['overview_sleep_comparison_unavailable'] }],
    });
    await records.delete('health_observation', 'different-source-recent');

    const initial = await display();
    expect(initial.selection).toContain('sleep');
    expect(initial.workoutChoiceWitness).toBeNull();
    expect(initial.chart.metrics.sleep?.comparison).toMatchObject({
      previous: 120,
      recent: 240,
      previousCoverage: 1,
      recentCoverage: 1,
    });
    const result = await search();
    expect(result.items).toHaveLength(1);
    const content = result.items[0]!.content;
    expect(JSON.parse(content.slice(content.indexOf(': ') + 2))).toEqual({
      metric: 'sleep',
      statistic: 'compatible_sleep_sources_recorded_day_mean',
      previous: {
        from: '2035-01-07',
        through: '2035-01-13',
        recordedDays: 1,
        totalDays: 7,
        mean: 120,
      },
      recent: {
        from: '2035-01-14',
        through: '2035-01-20',
        recordedDays: 1,
        totalDays: 7,
        mean: 240,
      },
      direction: 'up',
      magnitude: 120,
      unit: 'min',
    });
    expect(JSON.stringify(result)).not.toMatch(
      /local-sleep-watch|recent-asleep|asleepCore/,
    );
    const guarded = (items = result.items) =>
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
    await expect(guarded()).resolves.toBe(true);
    const { sources } = await captureConversationSources(
      result.items,
      registry,
      signal,
    );
    const [captured] = sources;
    if (!captured || !('records' in captured))
      throw new Error('Expected a sleep receipt.');
    expect(captured.records.map(row => row.id).sort()).toEqual([
      'crosses-previous-start',
      'recent-asleep',
      'recent-contained',
    ]);
    const receipt = comparisonReceipt(captured.reference.locator);
    await expect(
      data.restoreOverviewStepChangeSource?.(receipt, signal),
    ).resolves.toBeDefined();

    // Removing a contained interval leaves the chart union intact while
    // retiring the evidence that originally included it.
    await records.delete('health_observation', 'recent-contained');
    expect((await display()).chart.metrics.sleep?.comparison?.recent).toBe(240);
    await expect(guarded()).resolves.toBe(false);
    await expect(
      data.restoreOverviewStepChangeSource?.(receipt, signal),
    ).resolves.toBeUndefined();
    // Writing an explicit selection retires a default-selection receipt even
    // when the same Sleep card still displays identical values.
    const replacement = await search();
    expect(replacement.items).toHaveLength(1);
    await expect(guarded(replacement.items)).resolves.toBe(true);
    await saveOverviewMetricSelection(records, ['sleep', 'steps']);
    expect((await display()).chart.metrics.sleep?.comparison?.recent).toBe(240);
    await expect(guarded(replacement.items)).resolves.toBe(false);
    await expect(search()).resolves.toMatchObject({ items: [{ content }] });
  } finally {
    close();
    NativeModules.ConversationExecutionModule = previousExecution;
    NativeModules.OrotConsentFingerprint = previousFingerprint;
    jest.useRealTimers();
  }
});
