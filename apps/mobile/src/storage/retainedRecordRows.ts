import {
  STORAGE_TABLES,
  type SqlExecutor,
  type SqlResult,
} from '@orot/storage';
import { currentEvidenceCondition } from '../healthEvidence/evidenceCandidateScope';
import type { SavedRecordSummarySource } from '../diseaseHypotheses/savedSummaries';
import { recordMarkedDeleted } from './typedDeletionMarkers';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

type Reference = SavedRecordSummarySource['records'][number];
export const retainedRecordKey = (record: Pick<Reference, 'kind' | 'id'>) =>
  JSON.stringify([record.kind, record.id]);

export function orderedRetainedRecords(records: readonly Reference[]) {
  const unique = new Map<string, Reference>();
  for (const record of records) {
    const key = retainedRecordKey(record);
    const previous = unique.get(key);
    if (previous && previous.revision !== record.revision)
      throw new RetainedSourceInvalidError(
        'A cited source has conflicting saved revisions.',
        'changed',
      );
    if (previous) continue;
    unique.set(key, record);
  }
  return [...unique.values()];
}

export function checkedRetainedRow(row: SqlResult['rows'][number]) {
  if (
    typeof row.id !== 'string' ||
    typeof row.source_json !== 'string' ||
    (row.stale !== 0 && row.stale !== 1) ||
    (row.superseded !== undefined &&
      row.superseded !== 0 &&
      row.superseded !== 1)
  )
    throw new RetainedSourceInvalidError('A cited source is invalid.');
  return {
    id: row.id,
    serialized: row.source_json,
    stale: row.stale === 1,
    ...(row.superseded === 1 ? { superseded: true as const } : {}),
  };
}

type CurrentRow = Omit<ReturnType<typeof checkedRetainedRow>, 'id'>;
type TypedRows = {
  rows: Map<string, CurrentRow>;
  bytes: number;
};
const typedProofs = new WeakMap<SqlExecutor, TypedRows>();

/** A final owned proof shares row bytes only. Each reference still uses the
 * original checks on its own order, revisions, and policy. */
export async function withFinalTypedRows(
  tx: SqlExecutor,
  validate: () => Promise<void>,
) {
  typedProofs.set(tx, { rows: new Map(), bytes: 0 });
  try {
    await validate();
  } finally {
    typedProofs.delete(tx);
  }
}

export function isReusableTypedKind(kind: Reference['kind']) {
  return kind === 'health_observation' || kind === 'source_record';
}

/** Fetch every selected record and its stale marker inside the caller's transaction.
 * One bound JSON ID set per kind avoids per-sample bridge round trips and SQLite's
 * variable limit. Reuse is confined to an owned final proof. Rows outside its
 * memory budget are read normally. */
export async function readRetainedRecordRows(
  tx: SqlExecutor,
  records: readonly Reference[],
) {
  const ordered = orderedRetainedRecords(records);
  const groups = new Map<Reference['kind'], string[]>();
  for (const record of ordered) {
    const ids = groups.get(record.kind) ?? [];
    ids.push(record.id);
    groups.set(record.kind, ids);
  }
  const rows = new Map<string, CurrentRow>();
  for (const [kind, ids] of groups) {
    // These two have their own current-row check in the freshness pass.
    if (kind === 'manual_history' || kind === 'meal_record') continue;
    const proof = isReusableTypedKind(kind) ? typedProofs.get(tx) : undefined;
    const missing = proof
      ? ids.filter(id => {
          const key = retainedRecordKey({ kind, id });
          const current = proof.rows.get(key);
          if (!current) return true;
          rows.set(key, current);
          return false;
        })
      : ids;
    if (!missing.length) continue;
    const memory = kind === 'reviewed_memory';
    const table = memory ? 'agent_memory_records' : STORAGE_TABLES[kind].table;
    const column = memory ? 'record_json' : 'payload_json';
    // Keep ordinary invalidation separate from the latest revision bit. A
    // current excerpt can retain immutable predecessors as lineage only.
    const latest =
      kind === 'transcript_segment'
        ? `, NOT (${currentEvidenceCondition(kind)}) AS superseded`
        : '';
    // A record that is marked as deleted is missing, not superseded.
    const unmarked = memory
      ? ''
      : ` AND NOT (${recordMarkedDeleted('r.id', `'${kind}'`)})`;
    const result = await tx.execute(
      `SELECT r.id, r.${column} AS source_json,
        EXISTS (SELECT 1 FROM transcript_artifact_staleness s
          WHERE s.artifact_kind = ? AND s.artifact_id = r.id) AS stale${latest}
       FROM ${table} r WHERE r.id IN (SELECT value FROM json_each(?))${unmarked}`,
      [kind, JSON.stringify(missing)],
    );
    for (const row of result.rows) {
      if (latest && row.superseded === undefined)
        throw new RetainedSourceInvalidError('A cited transcript is invalid.');
      const { id, ...current } = checkedRetainedRow(row);
      const key = retainedRecordKey({ kind, id });
      rows.set(key, current);
      // Missing rows are never cached. Bound retained UTF-16 bytes and entry count.
      const bytes = 2 * (key.length + current.serialized.length);
      if (proof && proof.rows.size < 256 && proof.bytes + bytes <= 256 * 1024) {
        proof.rows.set(key, current);
        proof.bytes += bytes;
      }
    }
  }
  return { records: ordered, rows };
}
