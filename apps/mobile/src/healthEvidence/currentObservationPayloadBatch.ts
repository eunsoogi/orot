import { STORAGE_TABLES } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import { currentEvidenceCondition } from './evidenceCandidateScope';
import { defaultObservationEvidence } from './defaultObservationEvidence';
import { checkHealthEvidenceAbort } from './localEvidenceQueries';

const observationBatchBytes = 64 * 1024;
const observationKind = 'health_observation' as const;

/** The batch carries only previously selected same-kind keys. Gate the aggregate
 * bytes before returning bodies; large rows keep the original per-ID path. */
export async function readObservationPayloadBatch(
  tx: SqlExecutor,
  ids: readonly string[],
  signal?: AbortSignal,
) {
  const table = STORAGE_TABLES[observationKind].table;
  const { rows } = await tx.execute(
    `SELECT * FROM (WITH admitted AS MATERIALIZED (
       SELECT r.id, length(CAST(r.payload_json AS BLOB)) AS payload_bytes
       FROM ${table} r WHERE r.id IN (${ids.map(() => '?').join(', ')})
         AND ${currentEvidenceCondition(observationKind)} ${defaultObservationEvidence(observationKind)}
     ), budget(allowed) AS MATERIALIZED (
       SELECT coalesce(sum(payload_bytes), 0) <= ? FROM admitted
     )
     SELECT r.id, r.payload_json, admitted.payload_bytes, 1 AS within_budget
     FROM budget CROSS JOIN admitted JOIN ${table} r ON r.id = admitted.id
     WHERE budget.allowed = 1
     UNION ALL SELECT NULL, NULL, NULL, 0 FROM budget WHERE budget.allowed = 0)`,
    [...ids, observationBatchBytes],
  );
  checkHealthEvidenceAbort(signal);
  if (rows.length === 1 && rows[0]?.within_budget === 0) return;
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (
      row.within_budget !== 1 ||
      typeof row.id !== 'string' ||
      !ids.includes(row.id) ||
      byId.has(row.id)
    )
      throw new Error('Invalid selected observation batch.');
    byId.set(row.id, row);
  }
  return byId;
}
