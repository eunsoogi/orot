import { defaultObservationEvidence } from './defaultObservationEvidence';
import { visitPeriodEvidenceAvailable } from '../storage/visitPeriodEvidencePolicy';
import { STORAGE_TABLES } from '@orot/storage';
import type {
  RecordKind,
  RecordMap,
  SqlDatabase,
  SqlExecutor,
} from '@orot/storage';
import {
  chunkEvidenceSpan,
  chunkStructuredRecord,
  chunkTranscriptSegment,
  STRUCTURED_RECORD_KINDS,
} from '@orot/rag';
import type {
  EvidenceChunk,
  EvidenceSpanDocumentContext,
  StructuredRecordKind,
} from '@orot/rag';
import { currentEvidenceCondition } from './evidenceCandidateScope';
import {
  checkHealthEvidenceAbort,
  decodeHealthEvidenceRecord,
} from './localEvidenceQueries';

export interface EvidenceRecordIdentity {
  readonly kind: RecordKind;
  readonly id: string;
}

const observationBatchSize = 8;
const observationBatchBytes = 64 * 1024;
const observationKind = 'health_observation' as const;

/** The batch carries only previously selected same-kind keys. Gate the aggregate
 * bytes before returning bodies; large rows keep the original per-ID path. */
async function readObservationPayloadBatch(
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

/**
 * Reads the parent document's title and import time so each excerpt keeps its
 * source identity. Non-document parents (for example recordings) add no header.
 */
async function readMedicalDocumentContext(
  transaction: SqlExecutor,
  sourceRecordId: string,
): Promise<EvidenceSpanDocumentContext | undefined> {
  const row = (
    await transaction.execute(
      `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes
       FROM ${STORAGE_TABLES.source_record.table} r WHERE r.id = ?`,
      [sourceRecordId],
    )
  ).rows[0];
  if (!row) return undefined;
  const source = decodeHealthEvidenceRecord('source_record', row);
  if (
    source.kind !== 'source_record' ||
    source.record.sourceKind !== 'medical_document'
  )
    return undefined;
  return {
    ingestedAt: source.record.ingestedAt,
    ...(source.record.title ? { title: source.record.title } : {}),
  };
}

/**
 * Rebuilds exact selected records only. Deleted rows, corrected transcript revisions,
 * and invalidated derived artifacts disappear from the result, invalidating citations.
 */
export async function readCurrentEvidenceChunks(
  database: SqlDatabase,
  identities: readonly EvidenceRecordIdentity[],
  signal?: AbortSignal,
  batchInitialObservationPayloads = false,
): Promise<EvidenceChunk[]> {
  checkHealthEvidenceAbort(signal);
  const chunks: EvidenceChunk[] = [];
  const seen = new Set<string>();
  await database.transaction(async transaction => {
    let observationEnd = 0;
    let observationRows: Awaited<
      ReturnType<typeof readObservationPayloadBatch>
    >;
    for (const [position, { kind, id }] of identities.entries()) {
      if (!Object.hasOwn(STORAGE_TABLES, kind))
        throw new Error('Unsupported evidence kind.');
      const identity = `${kind}\u0000${id}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (
        kind !== 'transcript_segment' &&
        kind !== 'evidence_span' &&
        !(STRUCTURED_RECORD_KINDS as readonly string[]).includes(kind)
      )
        continue;
      checkHealthEvidenceAbort(signal);
      if (
        batchInitialObservationPayloads &&
        kind === observationKind &&
        position >= observationEnd
      ) {
        const ids = [id];
        observationEnd = position + 1;
        while (
          observationEnd < identities.length &&
          observationEnd < position + observationBatchSize &&
          identities[observationEnd]?.kind === observationKind
        ) {
          const nextId = identities[observationEnd]!.id;
          if (
            !seen.has(`${observationKind}\u0000${nextId}`) &&
            !ids.includes(nextId)
          )
            ids.push(nextId);
          observationEnd++;
        }
        observationRows =
          ids.length > 1
            ? await readObservationPayloadBatch(transaction, ids, signal)
            : undefined;
      }
      const row =
        kind === observationKind && observationRows
          ? observationRows.get(id)
          : (
              await transaction.execute(
                `SELECT r.id,
          r.payload_json,
          length(CAST(r.payload_json AS BLOB)) AS payload_bytes
          FROM ${STORAGE_TABLES[kind].table} r WHERE r.id = ? AND ${currentEvidenceCondition(kind)} ${defaultObservationEvidence(kind)}`,
                [id],
              )
            ).rows[0];
      checkHealthEvidenceAbort(signal);
      if (!row) continue;
      const entry = decodeHealthEvidenceRecord(kind, row);
      if (!(await visitPeriodEvidenceAvailable(transaction, entry))) continue;
      if (entry.kind === 'transcript_segment') {
        const revision = await transaction.execute(
          "SELECT count(*) AS total FROM transcript_segments WHERE json_extract(payload_json, '$.transcriptId') = ? AND json_extract(payload_json, '$.revision') = ?",
          [entry.record.transcriptId, entry.record.revision],
        );
        if (revision.rows[0]?.total !== 1)
          throw new Error('A transcript revision is ambiguous.');
        chunks.push(chunkTranscriptSegment(entry.record));
      } else if (entry.kind === 'evidence_span') {
        chunks.push(
          chunkEvidenceSpan(
            entry.record,
            await readMedicalDocumentContext(
              transaction,
              entry.record.sourceRecordId,
            ),
          ),
        );
      } else {
        chunks.push(
          chunkStructuredRecord(
            entry.kind as StructuredRecordKind,
            entry.record as RecordMap[StructuredRecordKind],
          ),
        );
      }
    }
  });
  checkHealthEvidenceAbort(signal);
  return chunks;
}

const selectedStalenessPageSize = 16;

/** Revalidates only selected derived identities, without scanning unrelated transcript history. */
export async function readSelectedStaleArtifacts(
  database: SqlDatabase,
  identities: readonly EvidenceRecordIdentity[],
  signal?: AbortSignal,
): Promise<readonly EvidenceRecordIdentity[]> {
  const stale: EvidenceRecordIdentity[] = [];
  for (
    let offset = 0;
    offset < identities.length;
    offset += selectedStalenessPageSize
  ) {
    checkHealthEvidenceAbort(signal);
    const page = identities.slice(offset, offset + selectedStalenessPageSize);
    if (page.length === 1) {
      const [identity] = page;
      const result = await database.execute(
        'SELECT 1 AS present FROM transcript_artifact_staleness WHERE artifact_kind = ? AND artifact_id = ? LIMIT 1',
        [identity.kind, identity.id],
      );
      if (result.rows.length) stale.push(identity);
      continue;
    }

    // One bridge call per bounded page; EXISTS uses the typed covering key and
    // never duplicates a requested identity across several invalidated revisions.
    // Bind raw identifiers, unlike JSON extraction, which can alter unusual text.
    const positions = page
      .map((_, index) => '(' + index + ', ?, ?)')
      .join(', ');
    const result = await database.execute(
      `SELECT column1 AS position FROM (VALUES ${positions})
       WHERE EXISTS (SELECT 1 FROM transcript_artifact_staleness stale
         WHERE stale.artifact_kind = column2 AND stale.artifact_id = column3)`,
      page.flatMap(({ kind, id }) => [kind, id]),
    );
    checkHealthEvidenceAbort(signal);
    const matched = new Set<number>();
    for (const row of result.rows) {
      const position = row.position;
      if (
        typeof position !== 'number' ||
        !Number.isSafeInteger(position) ||
        position < 0 ||
        position >= page.length ||
        matched.has(position)
      ) {
        throw new Error('Invalid selected evidence staleness result.');
      }
      matched.add(position);
    }
    // Preserve original registration order and repeated inputs, independent of SQL row order.
    page.forEach((identity, index) => {
      if (matched.has(index)) stale.push(identity);
    });
  }
  checkHealthEvidenceAbort(signal);
  return stale;
}
