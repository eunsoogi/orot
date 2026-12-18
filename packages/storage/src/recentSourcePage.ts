import { RecordIdSchema, TimestampSchema, type SourceRecord } from '@orot/domain';
import { localQueryTimestampKey, localQueryTimestampKeyExpression } from './localQueryTimestamp';
import { SOURCE_DELETION_TOMBSTONES_TABLE } from './sourceDeletionReferences';
import type { SqlExecutor, SqlValue } from './sql';
import { decodeStoredRecord } from './recordPersistence';

const PAGE_SIZE = 20;
const sourceKind = "json_extract(payload_json, '$.sourceKind')";
const sourceTime = `CASE ${sourceKind} WHEN 'audio_recording' THEN recorded_at ELSE ingested_at END`;
const sourceTypes = `${sourceKind} IN ('audio_recording','medical_document')`;
const isoTime = `CASE WHEN (${sourceTime}) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*' THEN (${sourceTime}) END`;
// The timestamp key ends outside its fractional-digit alphabet. Appending the
// unique source ID gives SQLite a complete seek key, including within a timestamp tie.
const sourceKey = `(${localQueryTimestampKeyExpression('(' + isoTime + ')')}) || id`;
// Keep the existing v18 expression index exactly as installed. SQLite's time
// parser also accepts timezone-free and noncanonical values; qualify candidates
// in SQL before LIMIT instead of letting a bad legacy row break decoding.
const timestamp = `(${sourceTime})`;
const datePart = `substr(${timestamp}, 1, 10)`;
const utcSuffix = `substr(${timestamp}, -1) = 'Z'`;
const offsetSuffix = `substr(${timestamp}, -6)`;
const fraction = `substr(${timestamp}, 20, length(${timestamp}) - 19 - CASE WHEN ${utcSuffix} THEN 1 ELSE 6 END)`;
const canonicalTime = `
  typeof(${timestamp}) = 'text' AND instr(${timestamp}, char(0)) = 0
  AND substr(${timestamp}, 1, 19) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]'
  AND substr(${timestamp}, 12, 2) < '24'
  AND date(${datePart}, '+0 days') = ${datePart}
  AND (${utcSuffix}
    OR ${offsetSuffix} GLOB '[+-][01][0-9]:[0-5][0-9]'
    OR ${offsetSuffix} GLOB '[+-]2[0-3]:[0-5][0-9]')
  AND (${fraction} = '' OR (substr(${fraction}, 1, 1) = '.'
    AND length(${fraction}) >= 2 AND substr(${fraction}, 2) NOT GLOB '*[^0-9]*'))
`;
const eligible = `${sourceTypes} AND ${canonicalTime} AND julianday((${isoTime})) IS NOT NULL AND json_extract(payload_json, '$.id')=id`;

/** Add only a metadata seek index. It updates with the normal writer and needs no feed-time backfill. */
export async function createRecentSourcePageIndex(sql: SqlExecutor): Promise<void> {
  await sql.execute(
    `CREATE INDEX IF NOT EXISTS source_records_recent_page_idx
     ON source_records (${sourceKey}) WHERE ${sourceTypes}`,
  );
}

export interface RecentSourceRow {
  readonly id: string;
  readonly kind: 'audio_recording' | 'medical_document';
  readonly createdAt: string;
  readonly title?: string;
  readonly recordingDurationMs?: number;
}
export type RecentSourceCursor = Pick<RecentSourceRow, 'createdAt' | 'id'>;

/** Read only committed source metadata. Original files, OCR, transcripts and reconciliation stay in their existing owners. */
export async function listRecentSourcePage(
  sql: SqlExecutor,
  before?: RecentSourceCursor,
): Promise<readonly RecentSourceRow[]> {
  const seek = before
    ? localQueryTimestampKey(TimestampSchema.parse(before.createdAt)) +
      RecordIdSchema.parse(before.id)
    : null;
  // The protected opener installs this index before handing out a repository.
  // Require the bounded plan instead of silently falling back to a table scan.
  const result = await sql.execute(
    `SELECT id,${sourceKind} AS kind,${sourceTime} AS createdAt,json_extract(payload_json, '$.title') AS title,
       CASE WHEN ${sourceKind} = 'audio_recording'
         AND json_type(payload_json, '$.recordingDurationMs') = 'integer'
         THEN json_extract(payload_json, '$.recordingDurationMs') END AS recordingDurationMs
     FROM source_records INDEXED BY source_records_recent_page_idx WHERE ${eligible}
       ${seek ? `AND (${sourceKey}) < ?` : ''}
       AND NOT EXISTS (SELECT 1 FROM ${SOURCE_DELETION_TOMBSTONES_TABLE} WHERE source_id=source_records.id)
     ORDER BY (${sourceKey}) DESC LIMIT ${PAGE_SIZE}`,
    seek ? [seek] : [],
  );
  return result.rows.map((row) => {
    if (row.kind !== 'audio_recording' && row.kind !== 'medical_document') {
      throw new Error('The recent source kind is invalid.');
    }
    const duration = row.recordingDurationMs;
    return {
      id: RecordIdSchema.parse(row.id),
      kind: row.kind,
      createdAt: TimestampSchema.parse(row.createdAt),
      ...(typeof row.title === 'string' && row.title.trim() ? { title: row.title } : {}),
      ...(typeof duration === 'number' && Number.isSafeInteger(duration) && duration >= 0
        ? { recordingDurationMs: duration }
        : {}),
    };
  });
}

type CatalogDocument = Extract<SourceRecord, { sourceKind: 'medical_document' }>;
const catalogMedicalKind = `${sourceKind} = 'medical_document' OR EXISTS (
  SELECT 1 FROM json_each(source_records.payload_json)
  WHERE key = 'sourceKind' AND value = 'medical_document'
)`;
const catalogIdentityKeys = `(SELECT count(*) FROM json_each(source_records.payload_json)
  WHERE key IN ('sourceKind', 'id'))`;
const catalogNotDeleted = `NOT EXISTS (
  SELECT 1 FROM ${SOURCE_DELETION_TOMBSTONES_TABLE} WHERE source_id=source_records.id
)`;

function decodeCatalogDocument(row: Record<string, SqlValue>): CatalogDocument | null {
  if (row.document === null) return null;
  if (row.identity_keys !== 2) throw new Error('A medical document catalog identity is ambiguous.');
  const source = decodeStoredRecord('source_record', row.document);
  if (source.sourceKind !== 'medical_document' || source.id !== row.id)
    throw new Error('A medical document catalog identity is invalid.');
  return source;
}

/** Exact metadata lookup of a selected catalog source, not a lookup of its bytes. */
export async function readMedicalDocumentCatalogSource(
  sql: SqlExecutor,
  id: string,
): Promise<CatalogDocument | null> {
  const { rows } = await sql.execute(
    `SELECT id, payload_json AS document, ${catalogIdentityKeys} AS identity_keys
    FROM source_records WHERE id = ? AND (${catalogMedicalKind}) AND ${catalogNotDeleted}`,
    [RecordIdSchema.parse(id)],
  );
  const row = rows[0];
  return row ? decodeCatalogDocument(row) : null;
}

/** One bounded seek on the existing committed-media index. Audio contributes a
 * cursor, not a payload; only medical metadata is returned to the caller.
 * Reconciliation still owns the separate complete inventory for file cleanup. */
export async function readMedicalDocumentCatalogPage(
  sql: SqlExecutor,
  before?: string,
): Promise<{ documents: CatalogDocument[]; nextCursor?: string }> {
  const { rows } = await sql.execute(
    `SELECT id, (${sourceKey}) AS seek_key,
      CASE WHEN ${catalogMedicalKind} THEN payload_json END AS document,
      CASE WHEN ${catalogMedicalKind} THEN ${catalogIdentityKeys} END AS identity_keys
    FROM source_records INDEXED BY source_records_recent_page_idx
    WHERE ${sourceTypes} AND (${sourceKey}) IS NOT NULL
      AND ${catalogNotDeleted}
      ${before === undefined ? '' : `AND (${sourceKey}) < ?`}
    ORDER BY (${sourceKey}) DESC LIMIT ${PAGE_SIZE}`,
    before === undefined ? [] : [before],
  );
  const documents: CatalogDocument[] = [];
  for (const row of rows) {
    const source = decodeCatalogDocument(row);
    if (source) documents.push(source);
  }
  if (rows.length < PAGE_SIZE) return { documents };
  const nextCursor = rows[rows.length - 1]?.seek_key;
  if (typeof nextCursor !== 'string' || nextCursor === before)
    throw new Error('The medical document catalog cursor did not advance.');
  return { documents, nextCursor };
}

/** Seek exact audio metadata only; a second row is sufficient to reject ambiguity. */
export async function findExactRecordingTime(
  sql: SqlExecutor,
  zonedTimestamp: string,
): Promise<readonly string[]> {
  const lower = localQueryTimestampKey(TimestampSchema.parse(zonedTimestamp));
  // The next ASCII character after the key terminator '!' is '"'.
  const upper = lower.slice(0, -1) + '"';
  const result = await sql.execute(
    `SELECT id FROM source_records INDEXED BY source_records_recent_page_idx
     WHERE ${eligible} AND ${sourceKind} = 'audio_recording'
       AND json_extract(payload_json, '$.recordedAt') = recorded_at
       AND (${sourceKey}) >= ? AND (${sourceKey}) < ?
       AND NOT EXISTS (SELECT 1 FROM ${SOURCE_DELETION_TOMBSTONES_TABLE} WHERE source_id=source_records.id)
     ORDER BY (${sourceKey}) LIMIT 2`,
    [lower, upper],
  );
  return result.rows.map((row) => RecordIdSchema.parse(row.id));
}
