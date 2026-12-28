import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { chunkEvidenceSpan, type EvidenceChunk } from '@orot/rag';
import { visitPeriodEvidenceAvailable } from '../storage/visitPeriodEvidencePolicy';
import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import { currentEvidenceCondition } from './evidenceCandidateScope';
import {
  checkHealthEvidenceAbort,
  decodeHealthEvidenceRecord,
} from './localEvidenceQueries';
import {
  decodeMedicalDocumentContext,
  readMedicalDocumentContext,
} from './medicalDocumentChunkContext';

const byteLimit = 64 * 1024;

/** Fetch current spans and their exact source projections from one SQLite
 * snapshot, rather than assuming an asynchronous transaction excludes a
 * concurrent statement on the same connection. */
export async function readDocumentEvidencePage(
  tx: SqlExecutor,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, EvidenceChunk>> {
  const span = STORAGE_TABLES.evidence_span.table;
  const source = STORAGE_TABLES.source_record.table;
  if (ids.length === 0 || ids.length > 8)
    throw new RangeError('Invalid document evidence page.');
  const { rows } = await tx.execute(
    `SELECT * FROM (
      WITH spans AS MATERIALIZED (
        SELECT r.id, length(CAST(r.payload_json AS BLOB)) AS size,
          json_extract(r.payload_json, '$.sourceRecordId') AS parent
        FROM ${span} r WHERE r.id IN (${ids.map(() => '?').join(', ')})
          AND ${currentEvidenceCondition('evidence_span')}
      ), parents AS MATERIALIZED (
        SELECT r.id, length(CAST(r.payload_json AS BLOB)) AS size
        FROM (SELECT DISTINCT parent FROM spans) selected
        JOIN ${source} r ON r.id = selected.parent
          AND NOT (${recordMarkedDeleted('r.id', "'source_record'")})
      ), budget(allowed) AS MATERIALIZED (
        SELECT coalesce((SELECT sum(size) FROM spans), 0)
             + coalesce((SELECT sum(size) FROM parents), 0) <= ?
      )
      SELECT 1 AS lane, r.id, r.payload_json, spans.size AS payload_bytes,
        spans.parent AS parent
      FROM budget CROSS JOIN spans JOIN ${span} r ON r.id = spans.id
      WHERE budget.allowed
      UNION ALL
      SELECT 2, r.id, r.payload_json, parents.size, NULL
      FROM budget CROSS JOIN parents JOIN ${source} r ON r.id = parents.id
      WHERE budget.allowed
      UNION ALL SELECT 0, NULL, NULL, NULL, NULL FROM budget WHERE NOT budget.allowed
    )`,
    [...ids, byteLimit],
  );
  checkHealthEvidenceAbort(signal);
  const chunks = new Map<string, EvidenceChunk>();
  if (rows.length === 1 && rows[0]?.lane === 0) {
    // Do not turn an oversized stored record into silent absence. The single
    // oversized item keeps the prior one-body-at-a-time behavior without reuse.
    if (ids.length === 1) {
      const id = ids[0]!;
      const row = (
        await tx.execute(
          `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes
        FROM ${span} r WHERE r.id = ? AND ${currentEvidenceCondition('evidence_span')}`,
          [id],
        )
      ).rows[0];
      checkHealthEvidenceAbort(signal);
      if (!row) return chunks;
      const entry = decodeHealthEvidenceRecord('evidence_span', row);
      if (
        entry.kind !== 'evidence_span' ||
        !(await visitPeriodEvidenceAvailable(tx, entry))
      )
        return chunks;
      const context = await readMedicalDocumentContext(
        tx,
        entry.record.sourceRecordId,
      );
      checkHealthEvidenceAbort(signal);
      chunks.set(id, chunkEvidenceSpan(entry.record, context));
      return chunks;
    }
    for (const id of ids) {
      const one = await readDocumentEvidencePage(tx, [id], signal);
      const chunk = one.get(id);
      if (chunk) chunks.set(id, chunk);
    }
    return chunks;
  }
  const spans = new Map<string, Record<string, unknown>>();
  const parents = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (typeof row.id !== 'string' || (row.lane !== 1 && row.lane !== 2))
      throw new Error('Invalid selected document evidence page.');
    const index = row.lane === 1 ? spans : parents;
    if (index.has(row.id)) throw new Error('Duplicate selected document row.');
    index.set(row.id, row);
  }
  const contexts = new Map<
    string,
    ReturnType<typeof decodeMedicalDocumentContext>
  >();
  for (const id of ids) {
    checkHealthEvidenceAbort(signal);
    const row = spans.get(id);
    if (!row) continue;
    const entry = decodeHealthEvidenceRecord('evidence_span', row);
    if (
      entry.kind !== 'evidence_span' ||
      !(await visitPeriodEvidenceAvailable(tx, entry))
    )
      continue;
    const parent = entry.record.sourceRecordId;
    if (row.parent !== parent) {
      // The legacy decoder can normalize raw stored IDs; keep its exact
      // single-source fallback without sharing any context across statements.
      const context = await readMedicalDocumentContext(tx, parent);
      checkHealthEvidenceAbort(signal);
      chunks.set(id, chunkEvidenceSpan(entry.record, context));
      continue;
    }
    if (!contexts.has(parent)) {
      const sourceRow = parents.get(parent);
      contexts.set(
        parent,
        sourceRow ? decodeMedicalDocumentContext(sourceRow) : undefined,
      );
    }
    chunks.set(id, chunkEvidenceSpan(entry.record, contexts.get(parent)));
  }
  return chunks;
}
