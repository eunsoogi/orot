import { comparisonReceipt } from '../testSupport/comparisonReceipt';
import { captureConversationSources } from '../captureConversationSources';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { readSelectedOverviewProjection } from '../../../routes/overview/selectedOverviewSnapshot';
import { overviewBloodPressureMovement } from '../../../routes/overview/overviewBloodPressureChange';
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';

jest.mock('../../../ui/charts', () => ({ ChartPlot: () => null }));

// Synthetic components only; no real health data.
const component = (
  id: string,
  kind: 'systolic' | 'diastolic',
  at: Date,
  amount: number,
  correlation?: string,
) => ({
  id,
  effectiveAt: at.toISOString(),
  recordedAt: at.toISOString(),
  ingestedAt: at.toISOString(),
  concept: 'blood pressure ' + kind,
  observationKind: 'measurement' as const,
  value: { kind: 'quantity' as const, amount, unit: 'mmHg' },
  reviewState: { status: 'unreviewed' as const },
  provenance: {
    origin: 'imported' as const,
    sourceRecordIds: correlation ? [correlation, id] : [id],
    source: {
      system: 'healthkit',
      sourceIdentifier: 'private-cuff',
      sourceName: 'Synthetic Cuff',
      productType: 'Cuff1',
    },
  },
});

test('the ordinary registry exposes the selected Blood Pressure comparison with the screen numbers', async () => {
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
    const day = (date: number) => new Date(2035, 0, date, 9);
    const pair = async (n: number, date: number, s: number, d: number) => {
      await records.put(
        'health_observation',
        component(`private-s${n}`, 'systolic', day(date), s, `private-c${n}`),
      );
      await records.put(
        'health_observation',
        component(`private-d${n}`, 'diastolic', day(date), d, `private-c${n}`),
      );
    };
    await pair(1, 10, 120, 80);
    await pair(2, 17, 124, 78);
    await pair(3, 18, 128, 82);
    // One-sided: never a recorded day, but a dependency of the fact.
    await records.put(
      'health_observation',
      component('private-lonely', 'systolic', day(19), 170),
    );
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
          publish(
            await readSelectedOverviewStepChange(tx, asOf, demand, metric),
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
    const live = createConversationToolBundle({
      data,
      registry,
      observer: { inputOrigin: 'composer' },
      researchInputs: createResearchInputTracker(registry),
      publicSearchSucceeded: false,
      preparationOwner: { operationRunId: 'bp', signal },
    }).tools.find(selected => selected.id === 'local-personal-records')!;
    const input = {
      query: 'configured Blood Pressure Recent Changes',
      view: 'overview_blood_pressure_comparison',
    };
    expect(live.parseInput(input)).toEqual(input);
    const request = {
      operationRunId: 'bp',
      operationKey: 'bp-request',
      allowedScope: { sourceKinds: ['personal_record' as const] },
      input,
      signal,
      resultLimit: 1,
      maxPayloadBytes: 4096,
    };
    await saveOverviewMetricSelection(records, ['sleep', 'heartRate']);
    const unselected = await live.search(request);
    if ('status' in unselected) throw Error('Expected bounded empty result.');
    expect(unselected.items).toHaveLength(0);
    expect(unselected.coverage[0]?.gaps).toEqual([
      'overview_blood_pressure_comparison_unavailable',
    ]);

    await saveOverviewMetricSelection(records, ['sleep', 'bloodPressure']);
    const screen = (await readSelectedOverviewProjection(database, now)).chart
      .metrics.bloodPressure?.bloodPressure?.comparison;
    // AC-C5: the screen sentence and the fact carry the same numbers.
    expect(overviewBloodPressureMovement(screen!)).toBe(
      '수축기는 6 mmHg 높아지고 이완기는 비슷해요',
    );
    const result = await live.search(request);
    if ('status' in result) throw Error('Expected bounded fact.');
    expect(result.items.map(item => item.content)).toEqual([
      'overview_blood_pressure_comparison: ' +
        JSON.stringify({
          metric: 'blood_pressure',
          statistic: 'paired_single_device_recorded_day_mean',
          unit: 'mmHg',
          previous: {
            from: '2035-01-07',
            through: '2035-01-13',
            recordedDays: 1,
            totalDays: 7,
            systolic: 120,
            diastolic: 80,
          },
          recent: {
            from: '2035-01-14',
            through: '2035-01-20',
            recordedDays: 2,
            totalDays: 7,
            systolic: 126,
            diastolic: 80,
          },
          systolic: { direction: 'up', magnitude: 6 },
          diastolic: { direction: 'similar', magnitude: 0 },
        }),
    ]);
    // Health safety: no stage, judgement or combined direction; no IDs or device.
    expect(JSON.stringify(result)).not.toMatch(
      /private-|Cuff|stage|normal|risk/u,
    );
    const fact = JSON.parse(
      result.items[0]!.content.replace(/^[a-z_]+: /u, ''),
    ) as Record<string, unknown>;
    expect(fact).not.toHaveProperty('direction');
    const captured = await captureConversationSources(
      result.items,
      registry,
      signal,
    );
    const [source] = captured.sources;
    if (!source || !('records' in source))
      throw Error('Expected a retained record source.');
    expect(source.reference.unit).toBe('mmHg');
    expect(source.records.map(row => row.id).sort()).toEqual([
      'private-d1',
      'private-d2',
      'private-d3',
      'private-lonely',
      'private-s1',
      'private-s2',
      'private-s3',
    ]);
    const receipt = comparisonReceipt(source.reference.locator);
    const restored = await data.restoreOverviewStepChangeSource?.(
      receipt,
      signal,
    );
    expect(restored?.retained).toEqual(source.reference.locator);
    // Any change to a dependency, even an excluded one, retires the fact.
    await records.put(
      'health_observation',
      component('private-lonely', 'systolic', day(19), 171),
    );
    expect(
      await data.restoreOverviewStepChangeSource?.(receipt, signal),
    ).toBeUndefined();
    await saveOverviewMetricSelection(records, ['sleep', 'heartRate']);
    expect(await registry.revalidateEvidence(result.items, signal)).toBe(false);
  } finally {
    close();
    jest.useRealTimers();
    NativeModules.ConversationExecutionModule = oldExecution;
    NativeModules.OrotConsentFingerprint = oldFingerprint;
  }
});
