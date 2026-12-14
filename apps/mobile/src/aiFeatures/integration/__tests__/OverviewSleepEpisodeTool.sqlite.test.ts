import { captureConversationSources } from '../captureConversationSources';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import { expectSourceLessSleepEpisodeUnavailable } from '../testSupport/sourceLessSleepEpisodeFixture';
import { readSelectedOverviewSleepEpisode } from '../../../routes/overview/selectedOverviewSleepEpisode';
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

test('the live ordinary registry reads and restores one exact Sleep episode after exact native admission', async () => {
  const oldExecution = NativeModules.ConversationExecutionModule;
  const oldFingerprint = NativeModules.OrotConsentFingerprint;
  const now = new Date(2035, 0, 21, 16);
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

      const at = new Date(2035, 0, 19, 12).toISOString();
      const record = {
        id: 'private-sleep-episode',
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'measurement' as const,
        endedAt: new Date(2035, 0, 19, 17).toISOString(),
        value: { kind: 'text' as const, text: 'asleepCore' },
        reviewState: { status: 'unreviewed' as const },
        provenance: {
          origin: 'imported' as const,
          sourceRecordIds: [],
          source: { system: 'healthkit', sourceIdentifier: 'isolated-sensor' },
        },
      };
      await records.put('health_observation', record);
      const earlier = new Date(2035, 0, 12, 12).toISOString();
      await records.put('health_observation', {
        ...record,
        id: 'older-private-sleep',
        effectiveAt: earlier,
        recordedAt: earlier,
        ingestedAt: earlier,
        endedAt: new Date(2035, 0, 12, 15).toISOString(),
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
      const compare = jest.fn(
        async (
          asOf: Date,
          demand: AbortSignal,
          publish: (
            value: Awaited<ReturnType<typeof readSelectedOverviewSleepEpisode>>,
          ) => void,
        ) => {
          await database.transaction(async tx => {
            publish(await readSelectedOverviewSleepEpisode(tx, asOf, demand));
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
        query: 'exact configured Sleep episode',
        view: 'overview_sleep_episode',
      };
      expect(tool(false).parseInput(input)).toBeUndefined();
      const live = tool(true);
      expect(live.parseInput(input)).toEqual(input);
      const request = {
        operationRunId: 'steps',
        operationKey: 'sleep-episode-request',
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
      const expectedContent =
        'overview_sleep_episode: ' +
        JSON.stringify({
          metric: 'sleep',
          statistic: 'selected_sensor_latest_observed_episode',
          displayedDate: '2035-01-19',
          asleepMinutes: 300,
          stagesShown: true,
        });
      // The built-in selection already displays Sleep. Removing it must also
      // retire the receipt admitted for that default presentation.
      const defaultResult = await live.search(request);
      if ('status' in defaultResult)
        throw Error('Expected bounded default fact.');
      expect(defaultResult.items.map(item => item.content)).toEqual([
        expectedContent,
      ]);
      await saveOverviewMetricSelection(records, ['steps', 'bodyMass']);
      const empty = await live.search(request);
      if ('status' in empty) throw Error('Expected bounded empty result.');
      expect(empty.items).toHaveLength(0);
      expect(
        await registry.revalidateEvidence(defaultResult.items, signal),
      ).toBe(false);
      await saveOverviewMetricSelection(records, ['sleep', 'steps']);
      const result = await live.search(request);
      if ('status' in result) throw Error('Expected bounded fact.');
      expect(result.items.map(item => item.content)).toEqual([expectedContent]);
      expect(JSON.stringify(result)).not.toContain('isolated-sensor');
      expect(JSON.stringify(result)).not.toContain('private-sleep-episode');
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
        question: 'Sleep episode?',
        answer: 'The configured tile shows the source-verified sleep episode.',
        sources: captured.sources,
        citations: [...captured.mapping.values()],
      };
      const malformed = JSON.parse(JSON.stringify(artifact));
      malformed.sources[0].records.push({
        kind: 'appointment',
        id: 'not-a-member',
        revision: 'bad',
      });
      expect(decodeConversationArtifact(JSON.stringify(malformed))).toBeNull();
      await storage.append(artifact);
      const edges = await database.execute(
        'SELECT record_id FROM conversation_artifact_sources WHERE artifact_id = ? AND record_kind = ? ORDER BY record_id',
        [artifact.id, 'health_observation'],
      );
      expect(edges.rows.map(row => row.record_id)).toEqual([
        'private-sleep-episode',
      ]);
      const reopened = await restoreConversationArtifact({
        id: artifact.id,
        storage,
        registry: new LocalEvidenceReferenceRegistry(),
        data,
        signal,
      });
      expect(reopened?.answer).toBe(artifact.answer);
      await expectSourceLessSleepEpisodeUnavailable(database, now, record, () =>
        live.search(request),
      );
      generation = '00000000-0000-4000-8000-000000000002';
      compare.mockClear();
      expect(await registry.revalidateEvidence(result.items, signal)).toBe(
        false,
      );
      expect(compare).not.toHaveBeenCalled();
      expect((await generationSchema()).rows).toHaveLength(1);
      await records.delete('health_observation', 'private-sleep-episode');
      expect(await storage.read(artifact.id)).toBeNull();
    });
  } finally {
    jest.useRealTimers();
    NativeModules.ConversationExecutionModule = oldExecution;
    NativeModules.OrotConsentFingerprint = oldFingerprint;
  }
});
