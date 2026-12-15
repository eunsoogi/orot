import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { captureConversationSources } from '../captureConversationSources';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import { readSelectedOverviewWorkoutDurationEvidence } from '../../../routes/overview/selectedOverviewWorkoutDurationEvidence';
import { installOverviewMetricBridges } from '../testSupport/overviewMetricBridges';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { readSelectedOverviewStepEvidence } from '../../../routes/overview/selectedOverviewStepEvidence';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';

test('the live ordinary registry reads and restores one exact Workouts duration after exact native admission', async () => {
  const now = new Date(2035, 0, 21, 16);
  jest.useFakeTimers({
    now,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  let generation = '00000000-0000-4000-8000-000000000001';
  const restoreBridges = installOverviewMetricBridges(() => generation);
  try {
    await withMigratedConnection(
      openOpSqliteFileQueue(),
      async ({ database }) => {
        const records = createRecordRepository(database);

        const at = new Date(2035, 0, 19, 12).toISOString();
        const record = {
          id: 'private-workout-b',
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          concept: 'workout_duration',
          observationKind: 'measurement' as const,
          value: { kind: 'quantity' as const, amount: 35.3, unit: 'min' },
          reviewState: { status: 'unreviewed' as const },
          provenance: {
            origin: 'imported' as const,
            sourceRecordIds: [],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'isolated-sensor',
            },
          },
        };
        await records.put('health_observation', record);
        const sameDay = new Date(2035, 0, 19, 10).toISOString();
        await records.put('health_observation', {
          ...record,
          id: 'private-workout-a',
          effectiveAt: sameDay,
          recordedAt: sameDay,
          ingestedAt: sameDay,
          value: { ...record.value, amount: 22.3 },
        });
        const earlier = new Date(2035, 0, 12, 12).toISOString();
        await records.put('health_observation', {
          ...record,
          id: 'older-private-workout',
          effectiveAt: earlier,
          recordedAt: earlier,
          ingestedAt: earlier,
          value: { ...record.value, amount: 300 },
        });
        const read = jest.fn(
          async (
            asOf: Date,
            signal: AbortSignal,
            publish: (
              value: Awaited<
                ReturnType<typeof readSelectedOverviewStepEvidence>
              >,
            ) => void,
          ) => {
            await database.transaction(async tx => {
              publish(await readSelectedOverviewStepEvidence(tx, asOf, signal));
            });
            return 'published' as const;
          },
        );
        const compare = jest.fn(
          async (
            asOf: Date,
            demand: AbortSignal,
            publish: (
              value: Awaited<
                ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>
              >,
            ) => void,
          ) => {
            await database.transaction(async tx => {
              publish(
                await readSelectedOverviewWorkoutDurationEvidence(
                  tx,
                  asOf,
                  demand,
                ),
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
            read,
            undefined,
            undefined,
            undefined,
            compare,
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
          query: 'exact configured Workouts headline',
          view: 'overview_workout_duration',
        };
        expect(tool(false).parseInput(input)).toBeUndefined();
        const live = tool(true);
        expect(live.parseInput(input)).toEqual(input);
        const request = {
          operationRunId: 'steps',
          operationKey: 'workout-duration-request',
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
        expect(compare).not.toHaveBeenCalled();
        const empty = await live.search(request);
        if ('status' in empty) throw Error('Expected bounded empty result.');
        expect(empty.items).toHaveLength(0);
        await saveOverviewMetricSelection(records, ['workouts', 'steps']);
        const result = await live.search(request);
        if ('status' in result) throw Error('Expected bounded fact.');
        expect(result.items.map(item => item.content)).toEqual([
          'overview_workout_duration: ' +
            JSON.stringify({
              metric: 'workout_duration',
              statistic: 'all_sources_daily_sum',
              date: '2035-01-19',
              unit: 'min',
              value: 58,
            }),
        ]);
        expect(JSON.stringify(result)).not.toContain('isolated-sensor');
        expect(JSON.stringify(result)).not.toContain('private-workout-b');
        expect(await registry.revalidateEvidence(result.items, signal)).toBe(
          true,
        );
        const captured = await captureConversationSources(
          result.items,
          registry,
          signal,
        );
        const storage = createConversationArtifactStorage(database);
        await storage.createSession(
          'comparison-session',
          await storage.currentGeneration(),
        );
        const artifact = {
          id: 'comparison-answer',
          sessionId: 'comparison-session',
          createdAt: now.toISOString(),
          status: 'complete' as const,
          providerId: 'inert',
          modelId: 'inert',
          question: 'Workouts headline?',
          answer: 'The configured tile shows the selected complete duration.',
          sources: captured.sources,
          citations: [...captured.mapping.values()],
        };
        const malformed = JSON.parse(JSON.stringify(artifact));
        malformed.sources[0].records.push({
          kind: 'appointment',
          id: 'not-a-member',
          revision: 'bad',
        });
        expect(
          decodeConversationArtifact(JSON.stringify(malformed)),
        ).toBeNull();
        await storage.append(artifact);
        const edges = await database.execute(
          'SELECT record_id FROM conversation_artifact_sources WHERE artifact_id = ? AND record_kind = ? ORDER BY record_id',
          [artifact.id, 'health_observation'],
        );
        expect(edges.rows.map(row => row.record_id)).toEqual([
          'private-workout-a',
          'private-workout-b',
        ]);
        const reopened = await restoreConversationArtifact({
          id: artifact.id,
          storage,
          registry: new LocalEvidenceReferenceRegistry(),
          data,
          signal,
        });
        expect(reopened?.answer).toBe(artifact.answer);
        generation = '00000000-0000-4000-8000-000000000002';
        compare.mockClear();
        expect(await registry.revalidateEvidence(result.items, signal)).toBe(
          false,
        );
        expect(compare).not.toHaveBeenCalled();
        expect((await generationSchema()).rows).toHaveLength(1);
        await records.delete('health_observation', 'private-workout-b');
        expect(await storage.read(artifact.id)).toBeNull();
      },
    );
  } finally {
    jest.useRealTimers();
    restoreBridges();
  }
});
