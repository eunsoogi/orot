import { captureConversationSources } from '../captureConversationSources';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { readSelectedOverviewStepEvidence } from '../../../routes/overview/selectedOverviewStepEvidence';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createProtectedOverviewStepSource } from '../protectedOverviewStepSource';
import { createResearchInputTracker } from '../researchInputTracker';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';

test('the live ordinary registry reads and restores one exact Steps comparison after exact native admission', async () => {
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
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);

    const at = new Date(2035, 0, 19, 12).toISOString();
    const record = {
      id: 'private-synthetic-steps',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      concept: 'step_count',
      observationKind: 'measurement' as const,
      value: { kind: 'quantity' as const, amount: 4321, unit: 'count' },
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
      id: 'previous-private-member',
      effectiveAt: earlier,
      recordedAt: earlier,
      ingestedAt: earlier,
      value: { ...record.value, amount: 3000 },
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
          value: Awaited<ReturnType<typeof readSelectedOverviewStepChange>>,
        ) => void,
      ) => {
        await database.transaction(async tx => {
          publish(await readSelectedOverviewStepChange(tx, asOf, demand));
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
      query: 'exact configured Steps Recent Changes',
      view: 'overview_steps_comparison',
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
    expect(compare).not.toHaveBeenCalled();
    const empty = await live.search(request);
    if ('status' in empty) throw Error('Expected bounded empty result.');
    expect(empty.items).toHaveLength(0);
    await saveOverviewMetricSelection(records, ['steps', 'sleep']);
    const result = await live.search(request);
    if ('status' in result) throw Error('Expected bounded fact.');
    expect(result.items.map(item => item.content)).toEqual([
      'overview_step_change: ' +
        JSON.stringify({
          metric: 'steps',
          statistic: 'selected_sensor_recorded_day_mean',
          previous: {
            from: '2035-01-07',
            through: '2035-01-13',
            recordedDays: 1,
            totalDays: 7,
            mean: 3000,
          },
          recent: {
            from: '2035-01-14',
            through: '2035-01-20',
            recordedDays: 1,
            totalDays: 7,
            mean: 4321,
          },
          direction: 'up',
          magnitude: 1321,
        }),
    ]);
    expect(JSON.stringify(result)).not.toContain('isolated-sensor');
    expect(JSON.stringify(result)).not.toContain('private-synthetic-steps');
    expect(await registry.revalidateEvidence(result.items, signal)).toBe(true);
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
      question: 'Steps comparison?',
      answer: 'The selected recorded-day average is higher.',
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
      'previous-private-member',
      'private-synthetic-steps',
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
    expect(await registry.revalidateEvidence(result.items, signal)).toBe(false);
    expect(compare).not.toHaveBeenCalled();
    expect((await generationSchema()).rows).toHaveLength(1);
    await records.delete('health_observation', 'previous-private-member');
    expect(await storage.read(artifact.id)).toBeNull();
  } finally {
    close();
    jest.useRealTimers();
    NativeModules.ConversationExecutionModule = oldExecution;
    NativeModules.OrotConsentFingerprint = oldFingerprint;
  }
});
