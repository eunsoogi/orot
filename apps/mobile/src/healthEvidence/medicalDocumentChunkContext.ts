import { STORAGE_TABLES } from '@orot/storage';
import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import type { SqlExecutor } from '@orot/storage';
import type { EvidenceSpanDocumentContext } from '@orot/rag';
import { decodeHealthEvidenceRecord } from './localEvidenceQueries';

/**
 * Reads the parent document's title and import time so each excerpt keeps its
 * source identity. Non-document parents (for example recordings) add no header.
 */
export async function readMedicalDocumentContext(
  transaction: SqlExecutor,
  sourceRecordId: string,
): Promise<EvidenceSpanDocumentContext | undefined> {
  const row = (
    await transaction.execute(
      `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes
       FROM ${STORAGE_TABLES.source_record.table} r WHERE r.id = ? AND NOT (${recordMarkedDeleted('r.id', "'source_record'")})`,
      [sourceRecordId],
    )
  ).rows[0];
  return row ? decodeMedicalDocumentContext(row) : undefined;
}

export function decodeMedicalDocumentContext(
  row: Record<string, unknown>,
): EvidenceSpanDocumentContext | undefined {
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
