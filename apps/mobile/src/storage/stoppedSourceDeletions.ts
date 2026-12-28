import type { RecordRepository, SqlExecutor } from '@orot/storage';
import { readableRecordOwner } from './readableRecordList';
import { confirmedLegacySymptomSelect } from './legacySymptomPendingSchema';

export type StoppedSourceDeletion = {
  readonly id: string;
  readonly sourceKind: 'audio_recording' | 'medical_document';
};

/** Deletions that this process is running now. Between its two commits such a
 * record looks like a stopped one. */
export type DeletionRecordKind = 'source_record' | 'symptom_entry';
export const deletionRecordKey = (id: string, kind: DeletionRecordKind) =>
  JSON.stringify([kind, id]);
const running = new Map<string, number>();
export const isDeletingSource = (
  id: string,
  kind: DeletionRecordKind = 'source_record',
) => running.has(deletionRecordKey(id, kind));
const listeners = new Set<() => void>();
const waitingRows = new WeakSet<object>();

// Only a deletion of this document or recording writes the kind
// `source_record`. A mark without a kind, or with `*`, can name a record that
// nobody deleted, so it never counts. Neither does an ID with a deletion record.
const stoppedSourceSelect = `SELECT s.id AS id,
    json_extract(s.payload_json, '$.sourceKind') AS source_kind
  FROM typed_deletion_markers m
  CROSS JOIN source_records s ON s.id = m.source_id
  WHERE m.marker_table = 'agent_memory_removed_sources'
    AND m.kind = 'source_record'
    AND (?1 IS NULL OR m.source_id = ?1)
    AND json_valid(s.payload_json)
    AND json_extract(s.payload_json, '$.sourceKind') IN ('medical_document', 'audio_recording')
    AND EXISTS (SELECT 1 FROM agent_memory_removed_sources r WHERE r.source_id = m.source_id)
    AND NOT EXISTS (SELECT 1 FROM typed_deletion_markers unknown
      WHERE unknown.marker_table = m.marker_table
        AND unknown.source_id = m.source_id AND unknown.kind = '*')
    AND NOT EXISTS (SELECT 1 FROM source_deletion_tombstones t WHERE t.source_id = m.source_id)`;

/** Documents and recordings whose deletion committed its marks and then
 * stopped, so that their rows are still stored. One query. */
export async function readStoppedSourceDeletions(
  sql: SqlExecutor,
  id: string | null = null,
): Promise<StoppedSourceDeletion[]> {
  const { rows } = await sql.execute(`${stoppedSourceSelect} ORDER BY id`, [
    id,
  ]);
  return rows.map(row => ({
    id: String(row.id),
    sourceKind: row.source_kind as StoppedSourceDeletion['sourceKind'],
  }));
}

export type StoppedLegacySymptomDeletion = {
  readonly id: string;
  readonly sourceKind: 'symptom_entry';
};

/** The canonical startup checks both independent intent families in one query.
 * Other source readers retain the source-only query and never see symptoms. */
export async function readStoppedDeletions(
  sql: SqlExecutor,
): Promise<(StoppedSourceDeletion | StoppedLegacySymptomDeletion)[]> {
  const { rows } = await sql.execute(
    `${stoppedSourceSelect} UNION ALL ${confirmedLegacySymptomSelect} ORDER BY id`,
    [null],
  );
  return rows.map(row => ({
    id: String(row.id),
    sourceKind: row.source_kind as
      StoppedSourceDeletion['sourceKind'] | 'symptom_entry',
  }));
}

/** An injected repository without a database has no marks to read. */
export async function isSourceDeletionStopped(
  records: RecordRepository,
  id: string,
) {
  const owner = readableRecordOwner(records);
  return !!owner && (await readStoppedSourceDeletions(owner, id)).length > 0;
}

/** Remember which of these rows wait for their deletion. The rows keep their
 * identity, so a list, a tile and the opened detail all agree. */
export async function noteStoppedDeletions(
  records: RecordRepository,
  rows: readonly { readonly id: string }[],
) {
  const owner = readableRecordOwner(records);
  if (owner) await noteStoppedRows(owner, rows);
}

/** The same for a list that reads its rows from the database itself. */
export async function noteStoppedRows(
  sql: SqlExecutor,
  rows: readonly { readonly id: string }[],
) {
  if (!rows.length) return;
  const only = rows.length === 1 ? rows[0]!.id : null;
  const stopped = new Set(
    (await readStoppedSourceDeletions(sql, only))
      .map(item => item.id)
      .filter(id => !isDeletingSource(id)),
  );
  for (const row of rows) if (stopped.has(row.id)) waitingRows.add(row);
}

/** This row shows the failure text of its kind instead of its content. */
export const isDeletionStopped = (row: object) => waitingRows.has(row);

/** Told after a deletion ended without removing its source. */
export function subscribeStoppedDeletion(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Runs both steps of one deletion. `removed` tells whether step 2 committed. */
export async function whileDeletingSource<T>(
  id: string,
  work: () => Promise<T>,
  removed: () => boolean,
  kind: DeletionRecordKind = 'source_record',
): Promise<T> {
  const key = deletionRecordKey(id, kind);
  running.set(key, (running.get(key) ?? 0) + 1);
  try {
    return await work();
  } finally {
    const left = running.get(key)! - 1;
    if (left) running.set(key, left);
    else running.delete(key);
    // Document and recording lists use these source-record failure notices.
    if (kind === 'source_record' && !removed())
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // A list that failed to update cannot change what was deleted.
        }
      }
  }
}
