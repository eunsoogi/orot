import { comparisonReceipt } from '../testSupport/comparisonReceipt';
import { providerSuccess } from '@orot/model-runtime';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { loadOverviewMetrics } from '../../../routes/overview/metricLoader';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { acquireProtectedReadEpoch } from '../../../storage/protectedReadEpoch';
import { captureConversationSources } from '../captureConversationSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple, consent, localData } from '../featureServiceFixtures';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { overviewHeartRateComparisonFixture } from '../testSupport/overviewHeartRateComparisonFixture';
import { hasTypedHeartRateSource } from '../typedHeartRateReusePolicy';

const mockLoadChoice = jest.fn();
jest.mock('../../../providers/selection/keychainSelectionStore', () => ({
  ...jest.requireActual('../../../providers/selection/keychainSelectionStore'),
  providerSelectionStore: {
    load: () => mockLoadChoice(),
    liveWitness: () => () => true,
  },
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({ bridgeAvailable: true }),
}));

test.each([
  'approved',
  'denied',
  'narrow-period',
  'generation-during-approval',
  'same-display-source-change',
  'generation-during-recipient-recheck',
] as const)(
  'public ordinary heart-rate comparison honors its exact approval and source (%s)',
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
        acquireHeartRateSourceEpoch: () => acquireProtectedReadEpoch(database),
        readHealthContext: genericRead,
      };
      const selection = {
        providerId: apple.provider.id,
        modelId: apple.modelId,
      };
      mockLoadChoice.mockResolvedValue(selection);
      const generate = jest.fn(async () =>
        providerSuccess({
          text: 'synthetic answer',
          toolCalls: [],
          finishReason: 'complete' as const,
        }),
      );
      const selected = {
        status: 'ready' as const,
        selection,
        option: apple,
        provider: { ...apple.provider, generate },
        modelId: apple.modelId,
        recipient: 'Synthetic device',
        remoteProcessing: false,
      };
      const approve = jest.fn(async () => {
        if (scenario === 'generation-during-approval') retireGeneration();
        // An approval can finish after the calendar rolls over. The result uses
        // the chart instant that defined the approved lookup.
        if (scenario === 'approved')
          jest.setSystemTime(new Date(2035, 0, 22, 1));
        return scenario !== 'denied';
      });
      const registry = new LocalEvidenceReferenceRegistry();
      const signal = new AbortController().signal;
      const owner = { operationRunId: 'ordinary-heart-comparison', signal };
      const bundle = createConversationToolBundle({
        data,
        registry,
        selected,
        preparationOwner: owner,
        protectedDataAvailable: async () => true,
        observer: { inputOrigin: 'composer', confirmTypedHeartRate: approve },
        researchInputs: createResearchInputTracker(registry),
        publicSearchSucceeded: false,
      });
      const typed = bundle.tools.find(
        tool => tool.id === 'local-typed-heart-rate',
      )!;
      const general = bundle.tools.find(
        tool => tool.id === 'local-personal-records',
      )!;
      const view = 'overview_heart_rate_comparison';
      expect(
        general.parseInput({ query: 'Heart rate change', view }),
      ).toBeUndefined();
      const scope = {
        category: 'ordinary_average',
        fromInclusive: new Date(2035, 0, 7).toISOString(),
        toExclusive:
          scenario === 'narrow-period'
            ? now.toISOString()
            : new Date(2035, 0, 22).toISOString(),
      };
      expect(
        typed.parseInput({ ...scope, view, category: 'resting_heart_rate' }),
      ).toBeUndefined();
      const input = typed.parseInput({ ...scope, view });
      if (!input) throw new Error('Expected the distinct typed tool view.');
      jest.setSystemTime(new Date(now.getTime() + 5_000));
      const result = await typed.search({
        input,
        ...owner,
        operationKey: 'heart-rate-change',
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 1,
        maxPayloadBytes: 4096,
      });
      expect(genericRead).not.toHaveBeenCalled();

      if (
        scenario === 'denied' ||
        scenario === 'narrow-period' ||
        scenario === 'generation-during-approval'
      ) {
        if (scenario === 'narrow-period')
          expect(approve).not.toHaveBeenCalled();
        else expect(approve).toHaveBeenCalledTimes(1);
        expect(read).not.toHaveBeenCalled();
        expect(registry.snapshot().entries).toHaveLength(0);
        expect(result).toMatchObject(
          scenario === 'denied'
            ? { status: 'consent_required' }
            : { items: [] },
        );
        return;
      }

      expect(approve).toHaveBeenCalledWith(scope, expect.any(Object), signal);
      if (!('items' in result)) throw new Error('Expected a bounded result.');
      expect(result.items).toHaveLength(1);
      const content = result.items[0]!.content;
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
      expect(hasTypedHeartRateSource(result.items, registry)).toBe(true);
      const execution = bundle.prepareExecution({
        selected,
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
      if (scenario === 'generation-during-recipient-recheck') {
        mockLoadChoice.mockImplementationOnce(async () => {
          retireGeneration();
          return selection;
        });
      }
      const request = {
        messages: [{ role: 'user' as const, content }],
        modelId: apple.modelId,
      };
      await expect(
        execution.provider.generate(request, { signal }),
      ).resolves.toMatchObject({
        ok: scenario === 'approved',
      });
      expect(generate).toHaveBeenCalledTimes(scenario === 'approved' ? 1 : 0);
    } finally {
      fixture.close();
    }
  },
);
