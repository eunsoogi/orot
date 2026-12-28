import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import { availableVisitEvidence } from '../storage/visitPeriodEvidencePolicy';
import { keptSymptom } from './usableSourceEvidence';
import { readSelectedEvidenceRows } from './readSelectedEvidenceRows';
import type { RecordKind, RecordMap, SqlExecutor } from '@orot/storage';
import { parseRecord, STORAGE_TABLES } from '@orot/storage';

export type LocalHealthEvidenceRecord = {
  [K in RecordKind]: { readonly kind: K; readonly record: RecordMap[K] };
}[RecordKind];

export interface HealthEvidenceQueryOptions {
  readonly rowsPerKind?: number;
  readonly totalRows?: number;
  readonly signal?: AbortSignal;
}

export type HealthEvidenceRecordFilter =
  | { readonly kind: 'all' }
  | { readonly kind: 'after'; readonly value: string }
  | { readonly kind: 'id'; readonly value: string }
  | { readonly kind: 'source'; readonly value: string };

export const HEALTH_EVIDENCE_RECORD_KINDS = Object.keys(
  STORAGE_TABLES,
) as RecordKind[];

export function checkHealthEvidenceAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const error = new Error('The local evidence query was cancelled.');
    error.name = 'AbortError';
    throw error;
  }
}

export function parseHealthEvidenceLimits(
  options: HealthEvidenceQueryOptions = {},
) {
  const rowsPerKind = options.rowsPerKind ?? null;
  const totalRows = options.totalRows ?? null;
  if (
    [rowsPerKind, totalRows].some(
      value => value !== null && (!Number.isSafeInteger(value) || value < 1),
    )
  ) {
    throw new Error('The local evidence query limit is invalid.');
  }
  return { rowsPerKind, totalRows };
}

export async function queryHealthEvidenceRows<K extends RecordKind>(
  executor: SqlExecutor,
  kind: K,
  filter: HealthEvidenceRecordFilter,
  limit: number | null,
  signal?: AbortSignal,
): Promise<Array<Record<string, unknown>>> {
  checkHealthEvidenceAbort(signal);
  const condition = filterCondition(kind, filter);
  const { table } = STORAGE_TABLES[kind];
  // A record that is marked as deleted is gone while its row is still there.
  // Mark and row are read together, so no deletion comes in between.
  const unmarked = ` AND NOT (${recordMarkedDeleted(`${table}.id`, `'${kind}'`)})`;
  const sql = `SELECT id,
      payload_json,
      length(CAST(payload_json AS BLOB)) AS payload_bytes
     FROM ${table} WHERE ${condition.sql}${kind === 'symptom_entry' ? ` AND ${keptSymptom('symptom_entries')}` : ''}${unmarked} ORDER BY id`;
  const guarded = kind === 'visit_question' || kind === 'visit_question_record';
  const result =
    limit === null || guarded
      ? await readSelectedEvidenceRows(
          executor,
          sql,
          condition.parameters,
          signal,
        )
      : await executor.execute(`${sql} LIMIT ?`, [
          ...condition.parameters,
          limit,
        ]);
  // SQLite calls are not interruptible through SqlDatabase; discard their result after cancellation.
  checkHealthEvidenceAbort(signal);
  if (kind !== 'visit_question' && kind !== 'visit_question_record')
    return result.rows;
  // Checked together, so a longer list needs no more statements.
  const open = new Set<unknown>(
    (
      await availableVisitEvidence(
        executor,
        result.rows.map(row => decodeHealthEvidenceRecord(kind, row)),
      )
    ).map(({ record }) => record.id),
  );
  const visible = result.rows.filter(row => open.has(row.id));
  return visible.slice(0, limit ?? visible.length);
}

export function decodeHealthEvidenceRecord<K extends RecordKind>(
  kind: K,
  row: Record<string, unknown>,
): LocalHealthEvidenceRecord {
  if (
    typeof row.id !== 'string' ||
    typeof row.payload_json !== 'string' ||
    typeof row.payload_bytes !== 'number' ||
    !Number.isSafeInteger(row.payload_bytes) ||
    row.payload_bytes < 0
  ) {
    throw new Error(`A stored ${kind} record could not be read safely.`);
  }
  let record: RecordMap[K];
  try {
    record = parseRecord(kind, JSON.parse(row.payload_json) as unknown);
  } catch {
    throw new Error(`A stored ${kind} record is invalid.`);
  }
  if (record.id !== row.id) {
    throw new Error(`A stored ${kind} record has a mismatched ID.`);
  }
  return { kind, record } as LocalHealthEvidenceRecord;
}

export function appendHealthEvidenceRows<K extends RecordKind>(
  kind: K,
  rows: readonly Record<string, unknown>[],
  rowLimit: number | null,
  records: LocalHealthEvidenceRecord[],
  truncatedKinds: Set<RecordKind>,
): void {
  if (rowLimit !== null && rows.length > rowLimit) truncatedKinds.add(kind);
  for (const row of rows.slice(0, rowLimit ?? rows.length)) {
    records.push(decodeHealthEvidenceRecord(kind, row));
  }
}

function filterCondition(
  recordKind: RecordKind,
  filter: HealthEvidenceRecordFilter,
): { readonly sql: string; readonly parameters: readonly string[] } {
  if (filter.kind === 'all') return { sql: '1 = 1', parameters: [] };
  if (filter.kind === 'after') {
    return { sql: 'id > ?', parameters: [filter.value] };
  }
  if (filter.kind === 'id') {
    return { sql: 'id = ?', parameters: [filter.value] };
  }
  if (recordKind === 'evidence_span') {
    return {
      sql: "json_extract(payload_json, '$.sourceRecordId') = ?",
      parameters: [filter.value],
    };
  }
  if (recordKind === 'transcript_segment') {
    return {
      sql: "json_extract(payload_json, '$.recordingSourceId') = ?",
      parameters: [filter.value],
    };
  }
  if (recordKind === 'source_record') {
    // The exact source is read separately; linked source rows must not duplicate it.
    return {
      sql: "id <> ? AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.provenance.sourceRecordIds') WHERE value = ?)",
      parameters: [filter.value, filter.value],
    };
  }
  // Other records keep source linkage in provenance.sourceRecordIds.
  return {
    sql: "EXISTS (SELECT 1 FROM json_each(payload_json, '$.provenance.sourceRecordIds') WHERE value = ?)",
    parameters: [filter.value],
  };
}
