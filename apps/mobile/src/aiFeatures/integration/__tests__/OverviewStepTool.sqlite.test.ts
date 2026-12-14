import { NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { readSelectedOverviewStepEvidence } from '../../../routes/overview/selectedOverviewStepEvidence';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';

test('the live ordinary registry reads one Steps fact after exact native admission', async () => {
  const oldExecution = NativeModules.ConversationExecutionModule;
  const oldFingerprint = NativeModules.OrotConsentFingerprint;
  const now = new Date('2035-01-13T12:00:00.000Z');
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
  try {
    await withMigratedDatabase(async ({ database }) => {
      const records = createRecordRepository(database);
      await saveOverviewMetricSelection(records, ['steps', 'sleep']);
      const at = '2035-01-13T08:00:00.000Z';
      await records.put('health_observation', {
        id: 'private-synthetic-steps',
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        concept: 'step_count',
        observationKind: 'measurement',
        value: { kind: 'quantity', amount: 4321, unit: 'count' },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: { system: 'healthkit', sourceIdentifier: 'isolated-sensor' },
        },
      });
      const read = jest.fn(
        async (
          asOf: Date,
          signal: AbortSignal,
          publish: (
            value: Awaited<ReturnType<typeof readSelectedOverviewStepEvidence>>,
          ) => void,
        ) => {
          await database.transaction(async tx => {
            publish(await readSelectedOverviewStepEvidence(tx, asOf, signal));
          });
          return 'published' as const;
        },
      );
      const data = {
        ...localData([]).data,
        ...createProtectedOverviewStepSource(
          database,
          candidate => candidate === database,
          read,
        ),
      };
      const registry = new LocalEvidenceReferenceRegistry();
      const signal = new AbortController().signal;
      const ownership = { operationRunId: 'steps', signal };
      const tool = (live: boolean) =>
        createConversationToolBundle({
          data,
          registry,
          observer: { inputOrigin: 'composer' },
          researchInputs: createResearchInputTracker(registry),
          publicSearchSucceeded: false,
          ...(live ? { preparationOwner: ownership } : {}),
        }).tools.find(selected => selected.id === 'local-personal-records')!;
      const input = {
        query: 'exact configured steps widget',
        view: 'overview_steps',
      };
      expect(tool(false).parseInput(input)).toBeUndefined();
      const live = tool(true);
      expect(live.parseInput(input)).toEqual(input);
      const request = {
        operationRunId: 'steps',
        operationKey: 'step-request',
        allowedScope: { sourceKinds: ['personal_record' as const] },
        input,
        signal,
        resultLimit: 1,
        maxPayloadBytes: 4096,
      };
      const generationSchema = () =>
        database.execute(
          "SELECT name FROM sqlite_master WHERE name='health_context_generation'",
        );
      expect((await generationSchema()).rows).toEqual([]);
      await live.search({ ...request, operationRunId: 'foreign' });
      await live.search({
        ...request,
        allowedScope: { sourceKinds: ['reviewed_memory'] },
      });
      expect((await generationSchema()).rows).toEqual([]);
      expect(read).not.toHaveBeenCalled();
      const result = await live.search(request);
      if ('status' in result) throw Error('Expected bounded fact.');
      expect(result.items.map(item => item.content)).toEqual([
        'overview_step_fact: {"metric":"steps","statistic":"selected_sensor_recorded_daily_sum","date":"2035-01-13","count":4321,"partial":true}',
      ]);
      expect(JSON.stringify(result)).not.toContain('isolated-sensor');
      expect(JSON.stringify(result)).not.toContain('private-synthetic-steps');
      expect(await registry.revalidateEvidence(result.items, signal)).toBe(
        true,
      );
      generation = '00000000-0000-4000-8000-000000000002';
      read.mockClear();
      expect(await registry.revalidateEvidence(result.items, signal)).toBe(
        false,
      );
      expect(read).not.toHaveBeenCalled();
      expect((await generationSchema()).rows).toHaveLength(1);
    });
  } finally {
    jest.useRealTimers();
    NativeModules.ConversationExecutionModule = oldExecution;
    NativeModules.OrotConsentFingerprint = oldFingerprint;
  }
});
