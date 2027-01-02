import {
  overviewMetricTool,
  selectedStepReader,
} from '../testSupport/overviewMetricTool';
import { installOverviewMetricBridges } from '../testSupport/overviewMetricBridges';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { localData } from '../testSupport/featureServiceFixtures';
import { materialValues } from '../materialValues';

test('the live ordinary registry reads one Steps fact after exact native admission', async () => {
  const now = new Date('2035-01-13T12:00:00.000Z');
  jest.useFakeTimers({
    now,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  let generation = '00000000-0000-4000-8000-000000000001';
  const restoreBridges = installOverviewMetricBridges(() => generation);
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
      const read = selectedStepReader(database);
      const data = {
        ...localData([]).data,
        ...createProtectedOverviewStepSource(
          database,
          candidate => candidate === database,
          read,
        ),
      };
      const { registry, signal, tool } = overviewMetricTool(data);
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
      expect(result.items.map(item => materialValues(item.content))).toEqual([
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
    restoreBridges();
  }
});
