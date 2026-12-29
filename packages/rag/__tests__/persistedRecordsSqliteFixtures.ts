import type {
  EvidenceSpan,
  HealthObservation,
  SourceRecord,
  TranscriptEvidenceSegment,
} from '@orot/domain';
import type {
  RecordRepository,
  SqlDatabase,
  SqlResult,
  SqlTransaction,
  SqlValue,
} from '@orot/storage';
import type { PersistedEvidenceReader } from '../src/persistedRecords';
import { reuseStatements } from '../../../apps/mobile/test-support/reusedSqliteStatements';

declare const require: (specifier: string) => unknown;

interface NodeSqliteStatement {
  all(...parameters: SqlValue[]): Array<Record<string, SqlValue>>;
  run(...parameters: SqlValue[]): { changes: number };
}
interface NodeSqliteConnection {
  prepare(query: string): NodeSqliteStatement;
  exec(query: string): void;
  close(): void;
}

const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string) => NodeSqliteConnection;
};

export function createCountedSqliteDatabase() {
  const connection = new DatabaseSync(':memory:');
  const prepare = reuseStatements(connection);
  let queryCount = 0;
  const execute = async (query: string, parameters: SqlValue[] = []): Promise<SqlResult> => {
    queryCount += 1;
    const normalized = query.trim().toUpperCase();
    const statement = prepare(query);
    if (normalized.startsWith('SELECT') || /^PRAGMA [A-Z_]+(?:\([^)]*\))?$/.test(normalized)) {
      return { rows: statement.all(...parameters) };
    }
    return { rows: [], rowsAffected: statement.run(...parameters).changes };
  };
  const database: SqlDatabase = {
    execute,
    async transaction(operation: (tx: SqlTransaction) => Promise<void>) {
      connection.exec('BEGIN IMMEDIATE');
      const tx: SqlTransaction = {
        execute,
        commit: () => ({ rows: [] }),
        rollback: () => ({ rows: [] }),
      };
      try {
        await operation(tx);
        connection.exec('COMMIT');
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    },
    closeAsync: async () => connection.close(),
  };
  return {
    database,
    resetQueryCount: () => {
      queryCount = 0;
    },
    getQueryCount: () => queryCount,
  };
}

function hashFor(index: number): `sha256:${string}` {
  return ('sha256:' + index.toString(16).padStart(64, '0')) as `sha256:${string}`;
}

export function legacyPerRecordReader(repo: RecordRepository): PersistedEvidenceReader {
  return {
    list: (kind) => repo.list(kind),
    evidenceSpans: { listForSourceRecord: (id) => repo.evidenceSpans.listForSourceRecord(id) },
    transcripts: {
      listForRecording: (id) => repo.transcripts.listForRecording(id),
      listStaleArtifacts: (id) => repo.transcripts.listStaleArtifacts(id),
    },
  };
}

export async function seedMultiHundredDataset(repo: RecordRepository) {
  const baseTime = '2026-06-01T08:00:00.000Z';
  const audioCount = 60;
  const documentCount = 60;
  const noteCount = 60;

  for (let i = 0; i < audioCount + documentCount + noteCount; i += 1) {
    const isAudio = i < audioCount;
    const isDoc = i >= audioCount && i < audioCount + documentCount;
    const id = `src-${String(i).padStart(3, '0')}`;
    const source: SourceRecord & { contentHash: `sha256:${string}` } = {
      id,
      effectiveAt: baseTime,
      recordedAt: baseTime,
      ingestedAt: baseTime,
      provenance: { origin: isDoc ? 'imported' : 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      sourceKind: isAudio ? 'audio_recording' : isDoc ? 'medical_document' : 'user_note',
      title: isDoc ? `Medical Document ${i}` : `Source ${i}`,
      contentHash: hashFor(i + 1),
    };
    await repo.sourceRecords.create(source);

    const span: EvidenceSpan & { locator: NonNullable<EvidenceSpan['locator']> } = {
      id: `span-${id}`,
      sourceRecordId: id,
      text: `Excerpt for ${id}`,
      locator: isDoc
        ? { kind: 'document_range', pageNumber: 1, startOffset: 0, endOffset: 15 }
        : { kind: 'text_range', startOffset: 0, endOffset: 15 },
      effectiveAt: isDoc && i % 2 === 0 ? undefined : baseTime,
      recordedAt: baseTime,
      ingestedAt: baseTime,
      provenance: { origin: isDoc ? 'imported' : 'user_reported', sourceRecordIds: [id] },
      reviewState: { status: 'unreviewed' },
    };
    await repo.evidenceSpans.create(span);

    if (isAudio) {
      const seg: TranscriptEvidenceSegment = {
        id: `${id}:seg:0:r1`,
        transcriptId: `${id}:seg:0`,
        recordingSourceId: id,
        segmentOrdinal: 0,
        revision: 1,
        text: `Original transcript ${i}`,
        language: 'en-US',
        recordingDurationMs: 5000,
        audioRange: { startMs: 0, endMs: 2000 },
        effectiveAt: baseTime,
        recordedAt: baseTime,
        ingestedAt: baseTime,
        provenance: {
          origin: 'derived',
          sourceRecordIds: [id],
          source: {
            system: 'Apple Speech',
            sourceIdentifier: 'dictation_transcriber',
            sourceVersion: 'iOS 26.2',
          },
        },
        reviewState: { status: 'unreviewed' },
      };
      await repo.transcripts.append([seg]);
      if (i < 15) {
        await repo.evidenceSpans.create({
          id: `derived-span-${id}`,
          sourceRecordId: id,
          text: `Derived from ${seg.id}`,
          locator: { kind: 'audio_time_range', startMs: 0, endMs: 2000 },
          effectiveAt: baseTime,
          recordedAt: baseTime,
          ingestedAt: baseTime,
          provenance: { origin: 'derived', sourceRecordIds: [id, seg.id] },
          reviewState: { status: 'unreviewed' },
        });
        await repo.transcripts.correct(
          seg.id,
          `Corrected transcript ${i}`,
          '2026-06-01T08:10:00.000Z',
        );
      }
    }

    const obs: HealthObservation = {
      id: `obs-${id}`,
      effectiveAt: baseTime,
      recordedAt: baseTime,
      ingestedAt: baseTime,
      provenance: { origin: 'imported', sourceRecordIds: [id] },
      reviewState: { status: 'reviewed', reviewerId: 'reviewer-1', reviewedAt: baseTime },
      observationKind: 'measurement',
      concept: 'weight',
      value: { kind: 'quantity', amount: 60 + (i % 20), unit: 'kg' },
    };
    await repo.put('health_observation', obs);
  }
}
