import { RecordIdSchema, TimestampSchema } from '@orot/domain';
import { localQueryTimestampKey, localQueryTimestampKeyExpression } from './localQueryTimestamp';
import { SOURCE_DELETION_TOMBSTONES_TABLE } from './sourceDeletionReferences';
import type { SqlExecutor } from './sql';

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
