import { installAgentMemorySchema } from '../../../storage/agentMemorySchema';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import type { RecordRepository } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { passThroughRag } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import type { AiFeatureLocalData } from '../localData';

export type SyntheticSegment = {
  readonly text: string;
  readonly effectiveAt: string;
  readonly transcriptId?: string;
};

/** Seed the caller's actual storage-selected repository, in the supplied write order. */
export async function seedTranscriptEvidence(
  records: RecordRepository,
  segments: readonly SyntheticSegment[],
) {
  const at = '2026-10-18T00:00:00.000Z';
  await records.put('source_record', {
    id: 'recording',
    sourceKind: 'audio_recording',
    effectiveAt: at,
    ingestedAt: at,
    recordedAt: at,
    reviewState: { status: 'unreviewed' },
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
  });
  await records.transcripts.append(
    segments.map((segment, ordinal) => ({
      // A segment ID is its stable transcript ID plus `:r<revision>`.
      id: `${segment.transcriptId ?? `transcript-${ordinal}`}:r1`,
      effectiveAt: segment.effectiveAt,
      ingestedAt: at,
      recordedAt: segment.effectiveAt,
      reviewState: { status: 'unreviewed' as const },
      transcriptId: segment.transcriptId ?? `transcript-${ordinal}`,
      recordingSourceId: 'recording',
      segmentOrdinal: ordinal,
      revision: 1,
      text: segment.text,
      language: 'en-US',
      recordingDurationMs: 600_000,
      audioRange: {
        startMs: ordinal * 10_000,
        endMs: ordinal * 10_000 + 4_000,
      },
      provenance: {
        origin: 'derived' as const,
        sourceRecordIds: ['recording'],
        source: {
          system: 'fixture',
          sourceIdentifier: 'engine',
          sourceVersion: '1',
        },
      },
    })),
  );
}

/** Stores one synthetic recording whose segments keep the given times, in
 * the given write order, in a real migrated SQLite database. */
export async function transcriptDatabase(
  segments: readonly SyntheticSegment[],
) {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await prepareBorrowedDatabase(database);
    // The app has its deletion marks before any read.
    await database.transaction(installAgentMemorySchema);
    const records = createRecordRepository(database);
    await seedTranscriptEvidence(records, segments);
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: passThroughRag,
    };
    return { data, records, close };
  } catch (error) {
    close();
    throw error;
  }
}
