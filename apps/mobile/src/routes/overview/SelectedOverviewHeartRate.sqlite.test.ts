import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { withOverviewHeartRateView } from '../../conversationTools/overviewHeartRateView';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareOverviewHeartRateFact } from '../../aiFeatures/integration/overviewHeartRateFact';
import { hasHeartRateAnswerSource } from '../../aiFeatures/integration/heartRateAnswerReuse';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createRecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { readSelectedOverviewHeartRate } from './selectedOverviewHeartRate';
import { pairRows } from '../../../test-support/pairRows';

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
  // Every category reads its own source; each refusal needs one category.
  [
    ...pairRows(metrics, ['current'] as const),
    ...pairRows(metrics, ['changed', 'lock', 'period'] as const),
  ].map(([metric, scenario]) => ({ ...metric, scenario })),
)(
  'local-health-context reads the Overview $category daily mean only from its current source ($scenario)',
  async ({ category, concept, widget, prefix, scenario }) => {
    const { database: raw, close } = openSqliteTestDatabase(':memory:');
    const database = guardedNativeDatabase(raw);
    const restoreFingerprint = installConsentFingerprint();
    try {
      await prepareBorrowedDatabase(database);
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
      if (scenario === 'current') {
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
      let reads = 0;
      // A locked device fails the source's own protected-data check.
      const protectedDataAvailable = async () => scenario !== 'lock';
      const readOverviewHeartRate = jest.fn((demand, current) =>
        prepareOverviewHeartRateFact({
          asOf: now,
          signal: demand,
          owner: { current, protectedDataAvailable },
          read: async (asOf, reproofSignal) => {
            reads++;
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
      const tool = withOverviewHeartRateView(
        createHealthContextTool(genericRead, registry, 'rag'),
        {
          readOverviewHeartRateSource: readOverviewHeartRate,
        } as never as AiFeatureLocalData,
        registry,
        { operationRunId, signal },
        () => true,
      );
      const input = tool.parseInput({
        window: {
          ...result.interval,
          // A window inside the displayed day cannot carry its mean.
          ...(scenario === 'period'
            ? { fromInclusive: new Date(2035, 0, 21, 11).toISOString() }
            : {}),
          timeZone: 'UTC',
          heartRate: category,
        },
        view: 'overview_heart_rate',
      });
      if (!input) throw new Error('The health-context view was rejected.');
      const answer = await tool.search({
        input,
        operationRunId,
        signal,
        operationKey: 'overview-heart-rate',
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 1,
        maxPayloadBytes: 4000,
      });
      expect(genericRead).not.toHaveBeenCalled();
      if (scenario === 'current' || scenario === 'changed') {
        expect(answer).toMatchObject({
          items: [
            { content: 'overview_heart_rate: ' + JSON.stringify(result.fact) },
          ],
        });
        if (!('items' in answer)) throw new Error('Expected evidence batch.');
        expect(hasHeartRateAnswerSource(answer.items, registry)).toBe(true);
        // A later change to the displayed rows retires the evidence.
        if (scenario === 'changed') await put('a1', 10, 71, 'a');
        await expect(
          registry.revalidateEvidence(answer.items, signal),
        ).resolves.toBe(scenario === 'current');
        expect(reads).toBeGreaterThan(0);
      } else {
        expect(answer).toMatchObject({
          items: [],
          coverage: [{ gaps: ['overview_heart_rate_unavailable'] }],
        });
        expect(registry.snapshot()).toEqual(before);
      }
      await saveOverviewMetricSelection(repository, ['steps', 'sleep']);
      expect(
        await readSelectedOverviewHeartRate(database, now, signal, category),
      ).toBeUndefined();
    } finally {
      restoreFingerprint();
      close();
    }
  },
);
