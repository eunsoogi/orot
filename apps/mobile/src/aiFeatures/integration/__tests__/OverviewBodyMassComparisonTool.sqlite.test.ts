import { comparisonReceipt } from '../testSupport/comparisonReceipt';
import { captureConversationSources } from '../captureConversationSources';
import { ensureHealthContextGeneration } from '../../../healthEvidence/healthContext/generation';
import { readOverviewChartHealthContext } from '../../../healthEvidence/healthContext/healthContextReport';
import { overviewMetricWindow } from '../../../routes/overview/metricLoader';
import { projectOverviewMetric } from '../../../routes/overview/metricProjection';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';
test('the live ordinary registry exposes the selected Body Mass comparison rather than its latest reading after exact native admission', async () => {
  const oldExecution = NativeModules.ConversationExecutionModule;
  const oldFingerprint = NativeModules.OrotConsentFingerprint;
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
    const records = createRecordRepository(database);
    const at = new Date(2035, 0, 19, 12).toISOString();
    const record = {
      id: 'private-body-mass-headline',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      concept: 'body_mass',
      observationKind: 'measurement' as const,
      value: { kind: 'quantity' as const, amount: 70.25, unit: 'kg' },
      reviewState: { status: 'unreviewed' as const },
      provenance: {
        origin: 'imported' as const,
        sourceRecordIds: [],
        source: { system: 'healthkit', sourceIdentifier: 'isolated-sensor' },
      },
    };
    const seed = (id: string, time: string, amount: number) => ({
      ...record,
      id,
      effectiveAt: time,
      recordedAt: time,
      ingestedAt: time,
      value: { ...record.value, amount },
    });
    await records.put('health_observation', record);
    const earlier = new Date(2035, 0, 12, 12).toISOString();
    const sameDay = new Date(2035, 0, 19, 13).toISOString();
    await records.put(
      'health_observation',
      seed('older-private-measurement', earlier, 65),
    );
    await records.put(
      'health_observation',
      seed('private-second-same-day', sameDay, 72.25),
    );
    const today = new Date(now.getTime() - 1000).toISOString();
    await records.put(
      'health_observation',
      seed('private-partial-today', today, 100),
    );
    await records.put('health_observation', {
      ...seed('alternate-sensor-member', at, 120),
      provenance: {
        ...record.provenance,
        source: {
          ...record.provenance.source,
          sourceIdentifier: 'alternate-sensor',
        },
      },
    });
    await records.put('health_observation', {
      ...record,
      id: 'unrelated-ordinary-heart',
      concept: 'heart_rate',
      value: { ...record.value, amount: 72, unit: 'count/min' },
    });
    const overlapQuery = jest.fn();
    const compare = jest.fn(
      async (
        asOf: Date,
        demand: AbortSignal,
        publish: (
          value: Awaited<ReturnType<typeof readSelectedOverviewStepChange>>,
        ) => void,
        metric?: Parameters<typeof readSelectedOverviewStepChange>[3],
      ) => {
        await database.transaction(async tx => {
          const guarded: Pick<typeof tx, 'execute'> = {
            execute: (query, parameters) => {
              if (/workouts AS MATERIALIZED/.test(query)) overlapQuery();
              return tx.execute(query, parameters);
            },
          };
          publish(
            await readSelectedOverviewStepChange(guarded, asOf, demand, metric),
          );
        });
        return 'published' as const;
      },
    );
    const data = {
      ...localData([]).data,
      ...createProtectedOverviewStepSource(
        database,
        candidate => candidate === database,
        async () => 'unavailable',
        compare,
      ),
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const signal = new AbortController().signal;
    const tool = (live: boolean) =>
      createConversationToolBundle({
        data,
        registry,
        observer: { inputOrigin: 'composer' },
        researchInputs: createResearchInputTracker(registry),
        publicSearchSucceeded: false,
        ...(live
          ? { preparationOwner: { operationRunId: 'steps', signal } }
          : {}),
      }).tools.find(selected => selected.id === 'local-personal-records')!;
    const input = {
      query: 'exact configured Body Mass Recent Changes',
      view: 'overview_body_mass_comparison',
    };
    expect(tool(false).parseInput(input)).toBeUndefined();
    const live = tool(true);
    const request = {
      operationRunId: 'steps',
      operationKey: 'body-mass-request',
      allowedScope: { sourceKinds: ['personal_record' as const] },
      input,
      signal,
      resultLimit: 1,
      maxPayloadBytes: 4096,
    };
    await saveOverviewMetricSelection(records, ['bodyMass', 'sleep']);
    let chart: ReturnType<typeof projectOverviewMetric>;
    await database.transaction(async tx => {
      await ensureHealthContextGeneration(tx);
      chart = projectOverviewMetric(
        await readOverviewChartHealthContext(tx, overviewMetricWindow(now)),
        'bodyMass',
        '',
      );
    });
    expect(chart!?.comparison).toMatchObject({
      previous: 65,
      recent: 71.25,
      previousCoverage: 1,
      recentCoverage: 1,
    });
    expect(chart!?.latest.value).toBe(100);
    expect(live.parseInput(input)).toEqual(input);
    await live.search({ ...request, operationRunId: 'foreign' });
    await live.search({
      ...request,
      allowedScope: { sourceKinds: ['reviewed_memory'] },
    });
    expect(compare).not.toHaveBeenCalled();
    await saveOverviewMetricSelection(records, ['steps', 'sleep']);
    const unselected = await live.search(request);
    if ('status' in unselected) throw Error('Expected bounded empty result.');
    expect(unselected.items).toHaveLength(0);
    await saveOverviewMetricSelection(records, ['bodyMass', 'sleep']);
    const result = await live.search(request);
    if ('status' in result) throw Error('Expected bounded fact.');
    expect(result.items.map(item => item.content)).toEqual([
      'overview_body_mass_comparison: ' +
        JSON.stringify({
          metric: 'body_mass',
          statistic: 'selected_sensor_recorded_day_mean',
          previous: {
            from: '2035-01-07',
            through: '2035-01-13',
            recordedDays: 1,
            totalDays: 7,
            mean: 65,
          },
          recent: {
            from: '2035-01-14',
            through: '2035-01-20',
            recordedDays: 1,
            totalDays: 7,
            mean: 71.3,
          },
          direction: 'up',
          magnitude: 6.3,
          unit: 'kg',
        }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /private-|isolated-sensor|alternate-sensor/,
    );
    const captured = await captureConversationSources(
      result.items,
      registry,
      signal,
    );
    const [source] = captured.sources;
    if (!source || !('records' in source))
      throw Error('Expected a retained record source.');
    expect(source.records.map(row => row.id).sort()).toEqual([
      'older-private-measurement',
      'private-body-mass-headline',
      'private-second-same-day',
    ]);
    const receipt = comparisonReceipt(source.reference.locator);
    const restored = await data.restoreOverviewStepChangeSource?.(
      receipt,
      signal,
    );
    expect(restored?.retained).toEqual(source.reference.locator);
    await records.put(
      'health_observation',
      seed('private-second-same-day', sameDay, 72.35),
    );
    expect(
      await data.restoreOverviewStepChangeSource?.(receipt, signal),
    ).toBeUndefined();
    expect(overlapQuery).not.toHaveBeenCalled();
    await saveOverviewMetricSelection(records, ['steps', 'sleep']);
    expect(await registry.revalidateEvidence(result.items, signal)).toBe(false);
  } finally {
    close();
    jest.useRealTimers();
    NativeModules.ConversationExecutionModule = oldExecution;
    NativeModules.OrotConsentFingerprint = oldFingerprint;
  }
});
