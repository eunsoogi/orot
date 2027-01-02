import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { captureConversationSources } from '../../aiFeatures/integration/captureConversationSources';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { materialValues } from '../../aiFeatures/integration/materialValues';
import { registerOverviewStepEvidence } from '../../aiFeatures/integration/overviewStepEvidence';
import { restoreConversationArtifact } from '../../aiFeatures/integration/restoreConversationArtifact';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { decodeConversationArtifact } from '../../storage/conversationArtifactCodec';
import {
  prepareOverviewStepFact,
  restoreOverviewStepFact,
} from '../../aiFeatures/integration/overviewStepFact';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readSelectedOverviewStepEvidence } from './selectedOverviewStepEvidence';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { saveOverviewMetricSelection } from './metricSelection';

test('the authoritative steps series agrees with the selected widget without pooling other trackers', async () => {
  const restoreFingerprint = installConsentFingerprint();
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    const now = new Date('2035-01-13T12:00:00.000Z');
    const signal = new AbortController().signal;
    const at = '2035-01-13T08:00:00.000Z';
    const stored = async (
      id: string,
      sourceIdentifier: string,
      amount: number,
    ) =>
      repository.put('health_observation', {
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        observationKind: 'measurement',
        concept: 'step_count',
        value: { kind: 'quantity', amount, unit: 'count' },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: {
            system: 'healthkit',
            sourceIdentifier,
            sourceName: sourceIdentifier,
          },
        },
      });
    await stored('first', 'synthetic-tracker-a', 123);
    await stored('second', 'synthetic-tracker-b', 345);
    expect(
      await readSelectedOverviewStepEvidence(database, now, signal),
    ).toBeUndefined();
    await saveOverviewMetricSelection(repository, ['steps', 'sleep']);
    const screen = await readSelectedOverviewProjection(database, now);
    const evidence = await readSelectedOverviewStepEvidence(
      database,
      now,
      signal,
    );
    expect(evidence?.metric.latest).toEqual(screen.chart.metrics.steps?.latest);
    expect([123, 345]).toContain(evidence?.metric.latest.value);
    expect(
      evidence?.period.quantities.filter(s => s.concept === 'step_count'),
    ).toHaveLength(2);
    expect(evidence?.selectionWitness).toBe(screen.workoutChoiceWitness);
    let roleCurrent = true;
    const read = jest.fn((selectedAt: Date, demand: AbortSignal) =>
      readSelectedOverviewStepEvidence(database, selectedAt, demand),
    );
    const owner = {
      current: () => roleCurrent,
      protectedDataAvailable: async () => roleCurrent,
    };
    const prepare = () =>
      prepareOverviewStepFact({ read, signal, owner, asOf: now });
    const restore = (retained: unknown) =>
      restoreOverviewStepFact(retained, {
        read,
        signal,
        owner,
        now: () => now.getTime(),
      });
    const original = await prepare();
    expect(original?.typedContent).toBe(
      'overview_step_fact: ' +
        JSON.stringify({
          metric: 'steps',
          statistic: 'selected_sensor_recorded_daily_sum',
          date: evidence?.metric.latest.date,
          count: evidence?.metric.latest.value,
          partial: true,
        }),
    );
    expect(original?.content).toBe(
      'overview_step_fact: ' +
        JSON.stringify({
          statistic: 'selected_sensor_recorded_daily_sum',
          date: evidence?.metric.latest.date,
          partial: true,
          steps: `${evidence?.metric.latest.value} 걸음`,
        }),
    );
    expect(original?.content).not.toContain('synthetic-tracker');
    expect(original).toBeDefined();
    const persisted = JSON.parse(JSON.stringify(original?.retained));
    expect(Object.keys(persisted).sort()).toEqual([
      'asOf',
      'kind',
      'revision',
      'version',
    ]);
    expect((await restore(persisted))?.content).toBe(original?.content);
    read.mockClear();
    expect(
      await restore({ kind: 'health_context_period', version: 1 }),
    ).toBeUndefined();
    expect(await restore({ ...persisted, version: 2 })).toBeUndefined();
    expect(await restore({ ...persisted, count: 123 })).toBeUndefined();
    expect(
      await restore({ ...persisted, asOf: '2040-01-01T00:00:00.000Z' }),
    ).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(
      await restore({ ...persisted, revision: 'sha256:' + '0'.repeat(64) }),
    ).toBeUndefined();
    expect(await original?.revalidate(signal)).toBe(true);
    if (!original) throw new Error('Missing valid Steps result.');
    const registry = new LocalEvidenceReferenceRegistry();
    const item = registerOverviewStepEvidence(registry, original);
    expect(materialValues(item.content)).toBe(original.typedContent);
    const captured = await captureConversationSources([item], registry, signal);
    const storage = createConversationArtifactStorage(database);
    await storage.createSession(
      'synthetic-steps-session',
      await storage.currentGeneration(),
    );
    const artifact = {
      id: 'synthetic-steps-answer',
      sessionId: 'synthetic-steps-session',
      createdAt: now.toISOString(),
      status: 'complete' as const,
      providerId: 'inert',
      modelId: 'inert',
      question: 'What does my Steps tile show?',
      answer: 'A selected tracker estimate.',
      sources: captured.sources,
      citations: [...captured.mapping.values()],
    };
    expect(
      decodeConversationArtifact(JSON.stringify(artifact))?.sources,
    ).toEqual(captured.sources);
    const malformed = JSON.parse(JSON.stringify(artifact));
    malformed.sources[0].records.push({
      kind: 'appointment',
      id: 'fabricated',
      revision: 'fabricated',
    });
    expect(decodeConversationArtifact(JSON.stringify(malformed))).toBeNull();
    await storage.append(artifact);
    const edges = await database.execute(
      'SELECT record_id FROM conversation_artifact_sources WHERE artifact_id = ? AND record_kind = ? ORDER BY record_id',
      [artifact.id, 'health_observation'],
    );
    expect(edges.rows.map(row => row.record_id)).toEqual(
      original.observations.map(row => row.record.id),
    );
    expect(edges.rows).toHaveLength(1);
    const data = {
      ...localData([]).data,
      restoreOverviewStepSource: (receipt: unknown, demand: AbortSignal) =>
        restoreOverviewStepFact(receipt, {
          read,
          signal: demand,
          owner,
          now: () => now.getTime(),
        }),
    };
    const reopen = () =>
      restoreConversationArtifact({
        id: artifact.id,
        storage,
        registry: new LocalEvidenceReferenceRegistry(),
        data,
        signal,
      });
    const restored = await reopen();
    expect(restored?.answer).toBe(artifact.answer);

    // The same amount remains after reordering the selected roles. Old
    // authority must retire despite an unchanged numeric result.
    await saveOverviewMetricSelection(repository, ['sleep', 'steps']);
    expect(await original?.revalidate(signal)).toBe(false);
    expect(await restore(persisted)).toBeUndefined();
    expect(await reopen()).toBeNull();
    const latest = await prepare();
    expect(latest?.content).toBe(original?.content);
    roleCurrent = false;
    read.mockClear();
    expect(await latest?.revalidate(signal)).toBe(false);
    expect(read).not.toHaveBeenCalled();
    roleCurrent = true;
    expect(await latest?.revalidate(signal)).toBe(false);
    expect(read).not.toHaveBeenCalled();
    // Exact dependency edges remain stock record fences, not a synthetic id.
    expect(await storage.read(artifact.id)).not.toBeNull();
    await repository.delete(
      'health_observation',
      original.observations[0]!.record.id,
    );
    expect(await storage.read(artifact.id)).toBeNull();
    const abort = new AbortController();
    abort.abort();
    expect(
      await readSelectedOverviewStepEvidence(database, now, abort.signal),
    ).toBeUndefined();
  } finally {
    close();
    restoreFingerprint();
  }
});
