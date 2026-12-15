import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import {
  buildPersistedEvidenceChunks,
  LOCAL_EMBEDDING_IDENTITY,
} from '@orot/rag';
import { createRecordRepository } from '@orot/storage';
import type {
  HealthObservation,
  TranscriptEvidenceSegment,
} from '@orot/domain';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { SqlCipherRagEmbeddingStorage } from '../../../storage/ragEmbeddingStorage';
import { createPrivateEvidenceRag } from '../privateEvidenceRag';
import { buildPersonalEvidence } from '../personalEvidence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { readCurrentTranscriptInvalidations } from '../transcriptInvalidations';
import {
  healthObservation,
  inventory,
  noStaleEvidence,
  sourceRecord,
} from '../testSupport/personalEvidenceTestSupport';
import {
  searchFixtureEvidence,
  type FixtureEmbeddings,
} from '../../../../../../packages/rag/__tests__/standardRetrievalFixtures';

function transcriptSegment(
  recordingSourceId: string,
  ordinal: number,
): TranscriptEvidenceSegment {
  const transcriptId = `${recordingSourceId}:segment:${ordinal}`;
  return {
    id: `${transcriptId}:r1`,
    transcriptId,
    recordingSourceId,
    segmentOrdinal: ordinal,
    revision: 1,
    text: `Original note ${ordinal}`,
    language: 'en-US',
    recordingDurationMs: 30000,
    audioRange: { startMs: ordinal * 1000, endMs: (ordinal + 1) * 1000 },
    effectiveAt: '2026-06-01T08:00:00.000Z',
    recordedAt: '2026-06-01T08:01:00.000Z',
    ingestedAt: '2026-06-01T08:01:00.000Z',
    provenance: {
      origin: 'derived',
      sourceRecordIds: [recordingSourceId],
      source: {
        system: 'Apple Speech',
        sourceIdentifier: 'dictation_transcriber',
        sourceVersion: 'iOS 26.2',
      },
    },
    reviewState: { status: 'unreviewed' },
  };
}

describe('batched evidence invalidation and private RAG integration', () => {
  test('readCurrentTranscriptInvalidations uses a single batched query across many transcripts', async () => {
    await withMigratedConnection(
      createHealthEvidenceTestDatabase(),
      async ({ database }) => {
        const records = createRecordRepository(database);
        const audio = {
          ...sourceRecord('audio-batch-1').record,
          effectiveAt: '2026-06-01T08:00:00.000Z',
          recordedAt: '2026-06-01T08:00:00.000Z',
          ingestedAt: '2026-06-01T08:00:00.000Z',
          sourceKind: 'audio_recording' as const,
          contentHash: ('sha256:' + 'e'.repeat(64)) as `sha256:${string}`,
        };
        await records.sourceRecords.create(audio);
        const segments = Array.from({ length: 20 }, (_, i) =>
          transcriptSegment(audio.id, i),
        );
        await records.transcripts.append(segments);
        for (let i = 0; i < 5; i += 1) {
          const obs = healthObservation(`derived-obs-${i}`, [
            audio.id,
            segments[i].id,
          ]);
          await records.put('health_observation', {
            ...(obs.record as HealthObservation),
            provenance: {
              origin: 'derived',
              sourceRecordIds: [audio.id, segments[i].id],
            },
          });
          await records.transcripts.correct(
            segments[i].id,
            `Corrected ${i}`,
            '2026-06-01T08:05:00.000Z',
          );
        }

        const batchSpy = jest.spyOn(
          records.transcripts,
          'listStaleArtifactsForTranscripts',
        );
        const executeSpy = jest.spyOn(database, 'execute');
        const stale = await readCurrentTranscriptInvalidations(records);
        const stalenessQueries = executeSpy.mock.calls.filter(([sql]) =>
          sql.includes('transcript_artifact_staleness'),
        );
        expect(batchSpy).toHaveBeenCalledTimes(1);
        expect(stalenessQueries).toHaveLength(1);
        expect(stale).toHaveLength(5);
      },
    );
  });

  test('cached persisted chunks preserve privateEvidenceRag alias boundaries and drop deleted rows immediately', async () => {
    await withMigratedConnection(
      createHealthEvidenceTestDatabase(),
      async ({ database }) => {
        const records = createRecordRepository(database);
        const source = sourceRecord('private-batch-source');
        const row = healthObservation('private-batch-obs', [
          'private-batch-source',
        ]);
        await records.put(source.kind, source.record);
        await records.put(row.kind, row.record);

        // Prime and hit the incremental chunk cache.
        const first = await buildPersistedEvidenceChunks(records);
        const second = await buildPersistedEvidenceChunks(records);
        expect(second).toEqual(first);
        expect(first).toHaveLength(1);

        const registry = new LocalEvidenceReferenceRegistry();
        const evidence = buildPersonalEvidence({
          records: inventory([source, row]).records,
          persistedChunks: second,
          registry,
          repository: createLocalHealthEvidenceRepository(database),
          loadCurrentPersistedChunks: () =>
            buildPersistedEvidenceChunks(records),
          ...noStaleEvidence,
        });
        const vectors = new SqlCipherRagEmbeddingStorage(database);
        const provider: FixtureEmbeddings = {
          modelIdentity: LOCAL_EMBEDDING_IDENTITY,
          embedDocuments: async () => [],
          embedQuery: async () =>
            new Array(LOCAL_EMBEDDING_IDENTITY.dimension).fill(0),
        };
        const lexical = {
          search: jest.fn(async () => [{ chunkId: second[0].id }]),
        };
        const rag = createPrivateEvidenceRag(
          {
            index: async () => undefined,
            search: (query, chunks, limit, options) =>
              searchFixtureEvidence(
                query,
                chunks,
                provider,
                vectors,
                lexical,
                limit,
                options,
              ),
          },
          registry,
        );

        const hits = await rag.search('체중', evidence.chunks);
        expect(hits).toHaveLength(1);
        expect(JSON.stringify(hits)).not.toContain('private-batch-obs');

        // Source deletion fence immediately invalidates both chunk cache and private RAG hits.
        await records.sourceRecords.delete(source.record.id);
        await records.delete('health_observation', row.record.id);
        expect(await buildPersistedEvidenceChunks(records)).toEqual([]);
        await expect(rag.search('체중', evidence.chunks)).resolves.toEqual([]);
      },
    );
  });
});
