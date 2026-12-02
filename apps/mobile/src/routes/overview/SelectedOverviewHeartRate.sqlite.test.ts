import { NativeModules } from 'react-native';
import { createConversationHeartRateTool } from '../../aiFeatures/integration/conversationHeartRateTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareOverviewHeartRateFact } from '../../aiFeatures/integration/overviewHeartRateFact';
import {
  createTypedHeartRateDispatch,
  hasTypedHeartRateSource,
} from '../../aiFeatures/integration/typedHeartRateReusePolicy';
import {
  guardedNativeDatabase,
  acquireProtectedReadEpoch,
} from '../../storage/protectedReadEpoch';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { readSelectedOverviewHeartRate } from './selectedOverviewHeartRate';

const scenarios = [
  'approved',
  'denied',
  'changed',
  'epoch',
  'lock',
  'period',
] as const;
const metrics = [
  {
    category: 'ordinary_average',
    concept: 'heart_rate',
    widget: 'heartRate',
    prefix: '',
  },
  {
    category: 'resting_heart_rate',
    concept: 'resting_heart_rate',
    widget: 'restingHeartRate',
    prefix: 'healthkit:restingHeartRate:',
  },
  {
    category: 'walking_heart_rate_average',
    concept: 'walking_heart_rate_average',
    widget: 'walkingHeartRate',
    prefix: 'healthkit:walkingHeartRateAverage:',
  },
] as const;

test.each(
  metrics.flatMap(metric =>
    scenarios.map(scenario => ({ ...metric, scenario })),
  ),
)(
  'the public Overview $category view respects its approval and source ($scenario)',
  async ({ category, concept, widget, prefix, scenario }) => {
    const { database: raw, close } = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(raw);
    const originalFingerprint = NativeModules.OrotConsentFingerprint;
    NativeModules.OrotConsentFingerprint = {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    };
    try {
      await runMigrations(database);
      await ensureHealthContextGeneration(database);
      const repository = createRecordRepository(database);
      const now = new Date(2035, 0, 21, 17);
      const signal = new AbortController().signal;
      const put = async (
        id: string,
        hour: number,
        amount: number,
        sensor: string,
      ) => {
        const at = new Date(2035, 0, 21, hour).toISOString();
        await repository.put('health_observation', {
          id: prefix + id,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          observationKind: 'measurement',
          concept,
          value: { kind: 'quantity', amount, unit: 'count/min' },
          reviewState: { status: 'unreviewed' },
          provenance: {
            origin: 'imported',
            sourceRecordIds: prefix ? [id] : [],
            source: {
              system: 'healthkit',
              sourceIdentifier: sensor,
              sourceName: sensor,
            },
          },
        });
      };
      await put('a1', 10, 70, 'a');
      await put('a2', 11, 74, 'a');
      await put('b1', 12, 150, 'b');
      if (scenario === 'approved') {
        // The default Overview selection shows the heart-rate group before editing preferences.
        const defaultReading = await readSelectedOverviewHeartRate(
          database,
          now,
          signal,
          category,
        );
        expect(defaultReading?.fact.value).toBe(98);
        expect(defaultReading?.fact.statistic).toBe('overview_daily_mean');
        expect(defaultReading?.selectionWitness).toBeNull();
      }
      await saveOverviewMetricSelection(repository, ['heartRate', 'sleep']);
      const result = await readSelectedOverviewHeartRate(
        database,
        now,
        signal,
        category,
      );
      const screen = await readSelectedOverviewProjection(database, now);
      expect(result?.fact.value).toBe(
        Math.trunc(screen.chart.metrics[widget]!.latest.value),
      );
      expect(result?.fact.date).toBe(screen.chart.metrics[widget]!.latest.date);
      expect(result?.observations.map(row => row.record.id)).toEqual([
        prefix + 'a1',
        prefix + 'a2',
        prefix + 'b1',
      ]);
      if (!result) throw new Error('The selected fixture reading is required.');
      const registry = new LocalEvidenceReferenceRegistry();
      const before = registry.snapshot();
      const dispatch = createTypedHeartRateDispatch();
      let protectedCurrent = true;
      let reads = 0;
      const protectedDataAvailable = async () => protectedCurrent;
      const confirmTypedHeartRate = jest.fn(async () => scenario !== 'denied');
      const readOverviewHeartRate = jest.fn((demand, current) =>
        prepareOverviewHeartRateFact({
          asOf: now,
          signal: demand,
          owner: { current, protectedDataAvailable },
          read: async (asOf, reproofSignal) => {
            if (++reads === 2 && scenario === 'changed')
              await put('a1', 10, 71, 'a');
            return readSelectedOverviewHeartRate(
              database,
              asOf,
              reproofSignal,
              category,
            );
          },
        }),
      );
      const genericRead = jest.fn(async () => {
        throw new Error('Unexpected generic read');
      });
      const operationRunId = 'overview-heart-rate';
      const tool = createConversationHeartRateTool({
        read: genericRead,
        readOverviewHeartRate,
        protectedDataAvailable,
        acquireSourceEpoch: () => acquireProtectedReadEpoch(database),
        registry,
        dispatch,
        owner: { operationRunId, signal },
        observer: { confirmTypedHeartRate },
        model: {
          current: () => true,
          recheck: async () => {
            if (scenario === 'epoch' && reads === 2) {
              // A write arriving after SQL reproof retires the real database witness.
              await put('b1', 12, 151, 'b');
            }
            if (scenario === 'lock' && reads === 2) protectedCurrent = false;
            return true;
          },
          details: {
            providerId: 'synthetic-local',
            modelId: 'synthetic-model',
            modelName: 'Synthetic model',
            recipient: 'This device',
            remoteProcessing: false,
          },
        },
      });
      const input = tool.parseInput({
        ...result.interval,
        ...(scenario === 'period'
          ? { fromInclusive: new Date(2035, 0, 21, 11).toISOString() }
          : {}),
        category,
        view: 'overview_heart_rate',
      });
      if (!input) throw new Error('The public schema rejected the view.');
      const answer = await tool.search({
        input,
        operationRunId,
        signal,
        operationKey: 'overview-heart-rate',
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 1,
        maxPayloadBytes: 4000,
      });
      expect(confirmTypedHeartRate).toHaveBeenCalledTimes(1);
      expect(genericRead).not.toHaveBeenCalled();
      if (scenario === 'approved') {
        expect(answer).toMatchObject({
          items: [
            { content: 'overview_heart_rate: ' + JSON.stringify(result.fact) },
          ],
        });
        if (!('items' in answer)) throw new Error('Expected evidence batch.');
        expect(hasTypedHeartRateSource(answer.items, registry)).toBe(true);
        expect(dispatch.active()).toBeDefined();
      } else {
        expect(answer).toMatchObject(
          scenario === 'denied'
            ? { status: 'consent_required' }
            : {
                items: [],
                coverage: [{ gaps: ['overview_heart_rate_unavailable'] }],
              },
        );
        expect(registry.snapshot()).toEqual(before);
        expect(dispatch.active()).toBeUndefined();
        if (scenario === 'denied')
          expect(readOverviewHeartRate).not.toHaveBeenCalled();
      }
      await saveOverviewMetricSelection(repository, ['steps', 'sleep']);
      expect(
        await readSelectedOverviewHeartRate(database, now, signal, category),
      ).toBeUndefined();
    } finally {
      NativeModules.OrotConsentFingerprint = originalFingerprint;
      close();
    }
  },
);
