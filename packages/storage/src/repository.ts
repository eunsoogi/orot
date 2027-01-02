import { ownRecordRepository } from './recordRepositoryOwner';
import { sweepLocalData } from './localDataSweep';
import { readHealthObservationMonthChart } from './healthObservationMonthChart';
import type { HealthObservationMonthChartLoader } from './healthObservationMonthChart';
import { readHealthObservationPage } from './healthObservationPages';
import { readHealthMedicationPage } from './healthMedicationPages';
import type { HealthMedicationPage, HealthMedicationPageRequest } from './healthMedicationPages';
import type { HealthObservationCursor, HealthObservationPage } from './healthObservationPages';
import type { HealthObservationPageFilter } from './healthObservationPageFilter';
import type { RecordKind, RecordMap, SyncCheckpoint } from './contracts';
import {
  deleteStoredRecord,
  listStoredRecords,
  readStoredRecord,
  upsertStoredRecord,
  assertWritableRecordKind,
} from './recordPersistence';
import { createSourceEvidenceRepositories } from './sourceEvidence';
import { createManualHistoryRepository } from './manualHistory';
import type { EvidenceSpanRepository, SourceRecordRepository } from './sourceEvidence';
import type { ManualHistoryRepository } from './manualHistory';
import { createTranscriptEvidenceRepository } from './transcriptEvidence';
import type { TranscriptEvidenceRepository } from './transcriptEvidence';
import {
  hasStoredRecordId as readStoredRecordIdPresence,
  readSourceDeletionSnapshot,
} from './sourceDeletionReferences';
import type { TypedSourceDeletionReader } from './sourceDeletionReferences';
import type { SqlDatabase, SqlExecutor } from './sql';
import { readSyncCheckpoint } from './syncCheckpointRead';
import {
  createPersistedEvidenceSnapshotReader,
  noteDatabaseEvidenceMutation,
} from './evidenceChunkCacheState';
import type { PersistedEvidenceSnapshotReader } from './evidenceChunkCacheState';
export interface DeletedLocalDataReferences {
  readonly sourceRecordIds: readonly string[];
}

export interface RecordWriter {
  put<K extends RecordKind>(kind: K, record: RecordMap[K]): Promise<void>;
  delete<K extends RecordKind>(kind: K, id: string): Promise<boolean>;
  get<K extends RecordKind>(kind: K, id: string): Promise<RecordMap[K] | null>;
  list<K extends RecordKind>(kind: K): Promise<RecordMap[K][]>;
  putSyncCheckpoint(checkpoint: SyncCheckpoint): Promise<void>;
}

export interface RecordRepository extends RecordWriter, TypedSourceDeletionReader {
  readonly listHealthObservationMonthChart: HealthObservationMonthChartLoader;
  listHealthMedicationPage(request: HealthMedicationPageRequest): Promise<HealthMedicationPage>;
  listHealthObservationPage(
    cursor?: HealthObservationCursor | null,
    limit?: number,
    filter?: HealthObservationPageFilter,
  ): Promise<HealthObservationPage>;
  sourceRecords: SourceRecordRepository;
  evidenceSpans: EvidenceSpanRepository;
  manualHistory: ManualHistoryRepository;
  transcripts: TranscriptEvidenceRepository;
  readonly evidenceSnapshot?: PersistedEvidenceSnapshotReader;
  get<K extends RecordKind>(kind: K, id: string): Promise<RecordMap[K] | null>;
  getSyncCheckpoint(key: string): Promise<SyncCheckpoint | null>;
  /** SQL preconditions share the typed writer's transaction; callers must not open a nested transaction. */
  transaction<T>(operation: (writer: RecordWriter, sql?: SqlExecutor) => Promise<T>): Promise<T>;
  /** Empties every table except settings and consent. The callback runs first in the
   * same transaction, while the rows still exist. */
  deleteAllLocalData(
    withinDeletionTransaction?: (
      transaction: SqlExecutor,
      sourceRecordIds: readonly string[],
    ) => Promise<void>,
  ): Promise<DeletedLocalDataReferences>;
  hasStoredRecordId(recordId: string): Promise<boolean>;
  listSourceDeletionReferences(sourceRecordId: string): Promise<readonly string[]>;
}
function createRecordWriter(executor: SqlExecutor): RecordWriter {
  return {
    async put(kind, record) {
      assertWritableRecordKind(kind);
      await upsertStoredRecord(executor, kind, record);
    },
    async delete(kind, id) {
      if (kind === 'transcript_segment') {
        throw new Error('Transcript revisions cannot be deleted independently of their recording.');
      }
      return deleteStoredRecord(executor, kind, id);
    },
    get: (kind, id) => readStoredRecord(executor, kind, id),
    list: (kind) => listStoredRecords(executor, kind),
    async putSyncCheckpoint(checkpoint) {
      await executor.execute(
        'INSERT INTO healthkit_sync_checkpoints (checkpoint_key, value, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(checkpoint_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
        [checkpoint.key, checkpoint.value, checkpoint.updatedAt],
      );
    },
  };
}

export function createRecordRepository(database: SqlDatabase): RecordRepository {
  const sourceEvidenceRepositories = createSourceEvidenceRepositories(database);
  const transcripts = createTranscriptEvidenceRepository(database);
  return ownRecordRepository(database, {
    ...sourceEvidenceRepositories,
    manualHistory: createManualHistoryRepository(database),
    listHealthMedicationPage: (request) => readHealthMedicationPage(database, request),
    listHealthObservationMonthChart: readHealthObservationMonthChart.bind(undefined, database),
    listHealthObservationPage: (cursor, limit, filter) =>
      readHealthObservationPage(database, cursor, limit, filter),
    transcripts,
    evidenceSnapshot: createPersistedEvidenceSnapshotReader(database),
    async put<K extends RecordKind>(kind: K, record: RecordMap[K]) {
      await database.transaction(async (transaction) => {
        await createRecordWriter(transaction).put(kind, record);
      });
      noteDatabaseEvidenceMutation(database);
    },
    async delete<K extends RecordKind>(kind: K, id: string) {
      let deleted = false;
      await database.transaction(async (transaction) => {
        deleted = await createRecordWriter(transaction).delete(kind, id);
      });
      if (deleted) noteDatabaseEvidenceMutation(database);
      return deleted;
    },
    get: (kind, id) => readStoredRecord(database, kind, id),
    list: (kind) => listStoredRecords(database, kind),
    getSyncCheckpoint: (key) => readSyncCheckpoint(database, key),
    async putSyncCheckpoint(checkpoint) {
      await database.transaction(async (transaction) => {
        await createRecordWriter(transaction).putSyncCheckpoint(checkpoint);
      });
    },
    async transaction<T>(
      operation: (transactionWriter: RecordWriter, sql?: SqlExecutor) => Promise<T>,
    ) {
      let value!: T;
      await database.transaction(async (transaction) => {
        value = await operation(createRecordWriter(transaction), transaction);
      });
      noteDatabaseEvidenceMutation(database);
      return value;
    },
    async deleteAllLocalData(withinDeletionTransaction) {
      let deleted: DeletedLocalDataReferences = { sourceRecordIds: [] };
      await database.transaction(async (transaction) => {
        const sources = await transaction.execute('SELECT id FROM source_records ORDER BY id');
        const sourceRecordIds = sources.rows.map((row) => String(row.id));
        await withinDeletionTransaction?.(transaction, sourceRecordIds);
        await sweepLocalData(transaction);
        deleted = { sourceRecordIds };
      });
      noteDatabaseEvidenceMutation(database);
      return deleted;
    },
    hasStoredRecordId(recordId) {
      return readStoredRecordIdPresence(database, recordId);
    },
    async listSourceDeletionReferences(sourceRecordId) {
      const references = await readSourceDeletionSnapshot(database, sourceRecordId);
      return [...new Set(references.map((reference) => reference.id))].sort();
    },
    async listTypedSourceDeletionReferences(sourceRecordId, observe) {
      return readSourceDeletionSnapshot(database, sourceRecordId, observe, {
        useIndexedHealthCandidates: true,
      });
    },
  });
}
