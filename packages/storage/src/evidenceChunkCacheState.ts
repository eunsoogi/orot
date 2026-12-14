import { RecordIdSchema } from '@orot/domain';
import { STORAGE_TABLES } from './contracts';
import type { RecordKind } from './contracts';
import type { SqlDatabase } from './sql';

export interface RawStoredRecordRow {
  readonly id: string;
  readonly payloadJson: string;
}

export interface PersistedEvidenceSnapshotReader {
  readRevision(): Promise<string>;
  listRawRecords(kind: RecordKind): Promise<RawStoredRecordRow[]>;
  listRawEvidenceSpansForSources(sourceRecordIds: readonly string[]): Promise<RawStoredRecordRow[]>;
  listRawTranscriptsForRecordings(
    recordingSourceIds: readonly string[],
  ): Promise<RawStoredRecordRow[]>;
}

interface DatabaseEvidenceState {
  readonly id: number;
  epoch: number;
}

let nextDatabaseId = 1;
const databaseStates = new WeakMap<SqlDatabase, DatabaseEvidenceState>();

function stateForDatabase(database: SqlDatabase): DatabaseEvidenceState {
  let state = databaseStates.get(database);
  if (!state) {
    state = { id: nextDatabaseId++, epoch: 0 };
    databaseStates.set(database, state);
  }
  return state;
}

/**
 * Advances the in-memory mutation epoch for a database handle so chunk caches
 * invalidate immediately on repository writes, deletion fences, or data wipes.
 */
export function noteDatabaseEvidenceMutation(database: SqlDatabase): void {
  stateForDatabase(database).epoch += 1;
}

function toRawRow(row: Record<string, unknown>): RawStoredRecordRow {
  if (typeof row.id !== 'string' || typeof row.payload_json !== 'string') {
    throw new Error('A stored record is invalid.');
  }
  return { id: row.id, payloadJson: row.payload_json };
}

function uniqueRecordIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => RecordIdSchema.parse(id)))];
}

/**
 * Combines database handle identity, in-memory mutation epoch, SQLite
 * total_changes() (same-connection writes including raw SQL), and
 * pragma_data_version (cross-connection writes) in one O(1) query.
 */
export async function readDatabaseEvidenceRevision(database: SqlDatabase): Promise<string> {
  const state = stateForDatabase(database);
  const result = await database.execute(
    'SELECT total_changes() AS total_changes, (SELECT data_version FROM pragma_data_version) AS data_version',
  );
  const row = result.rows[0];
  const totalChanges = row?.total_changes;
  const dataVersion = row?.data_version;
  if (typeof totalChanges !== 'number' || typeof dataVersion !== 'number') {
    throw new Error('Could not read the database evidence revision.');
  }
  return `${state.id}:${state.epoch}:${dataVersion}:${totalChanges}`;
}

/**
 * Creates a bounded bulk raw-payload reader for incremental RAG chunk building.
 * Returning raw payload_json allows unchanged rows to skip JSON.parse, Zod
 * validation, and chunk reconstruction while deleted or edited rows are
 * reflected immediately.
 */
export function createPersistedEvidenceSnapshotReader(
  database: SqlDatabase,
): PersistedEvidenceSnapshotReader {
  return {
    readRevision: () => readDatabaseEvidenceRevision(database),
    async listRawRecords(kind) {
      const result = await database.execute(
        'SELECT id, payload_json FROM ' + STORAGE_TABLES[kind].table + ' ORDER BY id',
      );
      return result.rows.map(toRawRow);
    },
    async listRawEvidenceSpansForSources(sourceRecordIds) {
      const ids = uniqueRecordIds(sourceRecordIds);
      if (ids.length === 0) return [];
      const result = await database.execute(
        "SELECT span.id, span.payload_json FROM json_each(?) AS requested JOIN evidence_spans AS span ON json_extract(span.payload_json, '$.sourceRecordId') = requested.value ORDER BY span.id",
        [JSON.stringify(ids)],
      );
      return result.rows.map(toRawRow);
    },
    async listRawTranscriptsForRecordings(recordingSourceIds) {
      const ids = uniqueRecordIds(recordingSourceIds);
      if (ids.length === 0) return [];
      const result = await database.execute(
        "SELECT segment.id, segment.payload_json FROM json_each(?) AS requested JOIN transcript_segments AS segment ON json_extract(segment.payload_json, '$.recordingSourceId') = requested.value ORDER BY json_extract(segment.payload_json, '$.recordingSourceId'), json_extract(segment.payload_json, '$.segmentOrdinal'), json_extract(segment.payload_json, '$.revision')",
        [JSON.stringify(ids)],
      );
      return result.rows.map(toRawRow);
    },
  };
}
