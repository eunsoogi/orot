import { RecordIdSchema } from '@orot/domain';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';

export type DailyParentClass = 'opaque' | 'audio' | 'restricted' | 'removed';
export type DailyParentClassification = readonly [
  id: string,
  classification: DailyParentClass,
];

const MAX_DAILY_PARENT_REFERENCES = 4096;
// This storage migration's table is identity-only; it intentionally does not
// retain a deleted source's kind or payload.
const SOURCE_DELETION_MARKERS = 'source_deletion_tombstones';

// An ID can name another canonical record outside the day's snapshot. Do
// not confuse that record (which may be derived) or a transcript family
// with genuinely unbound metadata. Each individual test is an indexed key.
const knownParentExists = [
  ...Object.values(STORAGE_TABLES)
    .filter(
      ({ table }) =>
        table !== STORAGE_TABLES.source_record.table &&
        table !== STORAGE_TABLES.evidence_span.table,
    )
    .map(
      ({ table }) =>
        `EXISTS (SELECT 1 FROM ${table} AS known WHERE known.id = requested.value)`,
    ),
  `EXISTS (SELECT 1 FROM ${STORAGE_TABLES.transcript_segment.table} AS transcript
    WHERE json_extract(transcript.payload_json, '$.transcriptId') = requested.value)`,
].join(' OR ');

const isParentClass = (value: unknown): value is DailyParentClass =>
  value === 'opaque' ||
  value === 'audio' ||
  value === 'restricted' ||
  value === 'removed';

/** Read only the egress classification of already-bound provenance IDs, in the
 * same protected transaction as the Daily evidence. Missing opaque metadata
 * can be distinguished from a live or deleted document without loading text. */
export async function classifyDailyParentSources(
  tx: SqlExecutor,
  input: Iterable<string>,
  signal?: AbortSignal,
): Promise<readonly DailyParentClassification[]> {
  signal?.throwIfAborted();
  const unique = new Set<string>();
  for (const id of input) {
    if (RecordIdSchema.parse(id) !== id)
      throw new Error('Daily report provenance identity is invalid.');
    unique.add(id);
    if (unique.size > MAX_DAILY_PARENT_REFERENCES)
      throw new Error('Daily report provenance exceeds its metadata limit.');
  }
  if (!unique.size) return [];
  const ids = [...unique].sort();
  // LEFT JOIN keeps one result per requested ID; all three joins use primary
  // keys; the closed canonical table checks are indexed EXISTS expressions.
  // Tombstones or ambiguity always take priority over a coincident audio row.
  const { rows } = await tx.execute(
    `SELECT requested.value AS id,
      CASE
        WHEN removed.source_id IS NOT NULL THEN 'removed'
        WHEN span.id IS NOT NULL OR ${knownParentExists} THEN 'restricted'
        WHEN json_extract(source.payload_json, '$.sourceKind') = 'audio_recording' THEN 'audio'
        WHEN source.id IS NOT NULL THEN 'restricted'
        ELSE 'opaque'
      END AS classification
    FROM json_each(?) AS requested
    LEFT JOIN ${SOURCE_DELETION_MARKERS} AS removed ON removed.source_id = requested.value
    LEFT JOIN ${STORAGE_TABLES.source_record.table} AS source ON source.id = requested.value
    LEFT JOIN ${STORAGE_TABLES.evidence_span.table} AS span ON span.id = requested.value`,
    [JSON.stringify(ids)],
  );
  signal?.throwIfAborted();
  const result = new Map<string, DailyParentClass>();
  for (const { id, classification } of rows) {
    if (
      typeof id !== 'string' ||
      !unique.has(id) ||
      !isParentClass(classification) ||
      result.has(id)
    )
      throw new Error('Daily report provenance classification is invalid.');
    result.set(id, classification);
  }
  if (result.size !== unique.size)
    throw new Error('Daily report provenance classification is incomplete.');
  return ids.map(id => [id, result.get(id)!] as const);
}
