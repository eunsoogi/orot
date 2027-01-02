import { comparisonReceipt } from '../testSupport/comparisonReceipt';
import { toolCallingModel } from '../../../conversationTools/testSupport/toolCallingModel';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { loadOverviewMetrics } from '../../../routes/overview/metricLoader';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { captureConversationSources } from '../captureConversationSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  apple,
  consent,
  localData,
} from '../testSupport/featureServiceFixtures';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { overviewHeartRateComparisonFixture } from '../testSupport/overviewHeartRateComparisonFixture';
import { hasHeartRateAnswerSource } from '../heartRateAnswerReuse';
import { materialValues } from '../materialValues';
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(),
);

test.each([
  'current',
  'narrow-period',
  'generation-during-read',
  'same-display-source-change',
] as const)(
  'local-health-context reads the ordinary heart-rate comparison from its exact source (%s)',
  async scenario => {
    const fixture = overviewHeartRateComparisonFixture();
    const { database, now, put, retireGeneration } = fixture;
    try {
      await fixture.seed();
      const chart = (await loadOverviewMetrics(database, now)).metrics.heartRate
        ?.comparison;
      expect(chart).toMatchObject({ previous: 65.9, recent: 74.6 });
      const read = jest.fn<
        ReturnType<
          NonNullable<Parameters<typeof createProtectedOverviewStepSource>[3]>
        >,
        Parameters<
          NonNullable<Parameters<typeof createProtectedOverviewStepSource>[3]>
        >
      >(async (asOf, signal, publish, metric) => {
        if (scenario === 'generation-during-read') retireGeneration();
        await database.transaction(async tx => {
          publish(
            await readSelectedOverviewStepChange(tx, asOf, signal, metric),
          );
        });
        return 'published';
      });
      const genericRead = jest.fn(async () => {
        throw new Error('Unexpected generic lookup');
      });
      const data = {
        ...localData([]).data,
        ...createProtectedOverviewStepSource(
          database,
          candidate => candidate === database,
          async () => 'unavailable',
          read,
        ),
        readHealthContext: genericRead,
      };
      const registry = new LocalEvidenceReferenceRegistry();
      const signal = new AbortController().signal;
      const owner = { operationRunId: 'ordinary-heart-comparison', signal };
      const bundle = createConversationToolBundle({
        selected: toolCallingModel,
        data,
        registry,
        preparationOwner: owner,
        observer: { inputOrigin: 'composer' },
        researchInputs: createResearchInputTracker(registry),
        publicSearchSucceeded: false,
      });
      const health = bundle.tools.find(
        tool => tool.id === 'local-health-context',
      )!;
      const general = bundle.tools.find(
        tool => tool.id === 'local-personal-records',
      )!;
      const view = 'overview_heart_rate_comparison';
      expect(
        general.parseInput({ query: 'Heart rate change', view }),
      ).toBeUndefined();
      const window = {
        fromInclusive: new Date(2035, 0, 7).toISOString(),
        toExclusive:
          scenario === 'narrow-period'
            ? now.toISOString()
            : new Date(2035, 0, 22).toISOString(),
        timeZone: 'UTC',
        heartRate: 'ordinary_average',
      };
      // Only the ordinary average has a Recent Changes comparison.
      expect(
        health.parseInput({
          window: { ...window, heartRate: 'resting_heart_rate' },
          view,
        }),
      ).toBeUndefined();
      const input = health.parseInput({ window, view });
      if (!input) throw new Error('Expected the health-context view.');
      jest.setSystemTime(new Date(now.getTime() + 5_000));
      const result = await health.search({
        input,
        ...owner,
        operationKey: 'heart-rate-change',
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 1,
        maxPayloadBytes: 4096,
      });
      expect(genericRead).not.toHaveBeenCalled();

      if (
        scenario === 'narrow-period' ||
        scenario === 'generation-during-read'
      ) {
        // A window short of both weeks is refused before any read.
        expect(read).toHaveBeenCalledTimes(
          scenario === 'narrow-period' ? 0 : 1,
        );
        expect(registry.snapshot().entries).toHaveLength(0);
        expect(result).toMatchObject({
          items: [],
          coverage: [{ gaps: ['overview_heart_rate_comparison_unavailable'] }],
        });
        return;
      }

      if (!('items' in result)) throw new Error('Expected a bounded result.');
      expect(result.items).toHaveLength(1);
      const content = materialValues(result.items[0]!.content);
      expect(JSON.parse(content.slice(content.indexOf(': ') + 2))).toEqual({
        metric: 'heart_rate',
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
          recordedDays: 2,
          totalDays: 7,
          mean: 74,
        },
        magnitude: 8,
        direction: 'up',
        unit: 'count/min',
      });
      expect(JSON.stringify(result)).not.toMatch(
        /synthetic-tracker|older-first|partial-first/,
      );
      expect(hasHeartRateAnswerSource(result.items, registry)).toBe(true);
      const execution = bundle.prepareExecution({
        selected: {
          status: 'ready',
          selection: { providerId: apple.provider.id, modelId: apple.modelId },
          option: apple,
          provider: apple.provider,
          modelId: apple.modelId,
          recipient: 'Synthetic device',
          remoteProcessing: false,
        },
        operationRunId: owner.operationRunId,
        consent,
      });
      await expect(
        execution.revalidateEvidence(result.items, signal),
      ).resolves.toBe(true);
      const {
        sources: [captured],
      } = await captureConversationSources(result.items, registry, signal);
      if (!captured || !('records' in captured))
        throw new Error('Expected exact comparison rows.');
      expect(captured.records.map(record => record.id).sort()).toEqual([
        'older-first',
        'older-second',
        'recent-first',
        'recent-last',
      ]);
      await expect(
        data.restoreOverviewStepChangeSource?.(
          comparisonReceipt(captured.reference.locator),
          signal,
        ),
      ).resolves.toBeUndefined();

      if (scenario === 'same-display-source-change') {
        await put('older-first', 7, 0, 65.82);
        await expect(
          execution.revalidateEvidence(result.items, signal),
        ).resolves.toBe(false);
      }
    } finally {
      fixture.close();
    }
  },
);
