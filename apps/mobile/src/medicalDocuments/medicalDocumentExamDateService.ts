import { notifyRecentSourceSaved } from '../storage/recentSourceEvents';
import { STORAGE_TABLES } from '@orot/storage';
import type { RecordRepository } from '@orot/storage';
import { MedicalDocumentImportError } from './medicalDocumentNativeBridge';
import { compareMedicalDocumentEvidenceSpans } from './medicalDocumentImportRecords';
import type { SavedMedicalDocument } from './medicalDocumentImportService';
import { medicalDocumentExamTimestamp } from './medicalDocumentExamDate';

/**
 * Outcome of a committed write. `saved_unconfirmed` means the transaction
 * committed but the follow-up read failed: the date is stored and must not be
 * reported as a save failure. A rejected promise means nothing was written.
 */
export type MedicalDocumentExamDateResult =
  | { readonly status: 'saved'; readonly document: SavedMedicalDocument }
  | { readonly status: 'saved_unconfirmed'; readonly examDate: string | null };

/**
 * Records or clears the user-confirmed exam date of a saved document. The
 * date is never inferred from document text or import time.
 */
export type SetMedicalDocumentExamDate = (
  sourceId: string,
  localDate: string | null,
  timeZone: string,
) => Promise<MedicalDocumentExamDateResult>;

async function openRepository(): Promise<RecordRepository> {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  return openLocalStorage();
}

/**
 * Writes the date to the source and every excerpt in one transaction so each
 * AI chunk and citation sees the same date. Other fields, including the
 * import time, are preserved unchanged.
 */
export function createMedicalDocumentExamDateService(
  loadRepository: () => Promise<RecordRepository> = openRepository,
): SetMedicalDocumentExamDate {
  return async (sourceId, localDate, timeZone) => {
    const effectiveAt =
      localDate === null
        ? undefined
        : medicalDocumentExamTimestamp(localDate, timeZone);
    if (localDate !== null && !effectiveAt)
      throw new MedicalDocumentImportError('SAVE_FAILED');
    const dated = <T extends { effectiveAt?: string }>(record: T): T => {
      const next = { ...record };
      delete next.effectiveAt;
      return effectiveAt ? { ...next, effectiveAt } : next;
    };
    const repository = await loadRepository();
    await repository.transaction(async (writer, sql) => {
      if (!sql) throw new MedicalDocumentImportError('SAVE_FAILED');
      const source = await writer.get('source_record', sourceId);
      if (!source || source.sourceKind !== 'medical_document')
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      await writer.put('source_record', dated(source));
      const spanRows = await sql.execute(
        `SELECT id FROM ${STORAGE_TABLES.evidence_span.table}
         WHERE json_extract(payload_json, '$.sourceRecordId') = ?`,
        [sourceId],
      );
      for (const row of spanRows.rows) {
        const span =
          typeof row.id === 'string'
            ? await writer.get('evidence_span', row.id)
            : null;
        if (!span) throw new MedicalDocumentImportError('SAVE_FAILED');
        await writer.put('evidence_span', dated(span));
      }
    });
    notifyRecentSourceSaved();
    try {
      const updated = await repository.sourceRecords.get(sourceId);
      if (!updated || updated.sourceKind !== 'medical_document')
        throw new Error('The saved document could not be read back.');
      const evidenceSpans =
        await repository.evidenceSpans.listForSourceRecord(sourceId);
      evidenceSpans.sort(compareMedicalDocumentEvidenceSpans);
      return { status: 'saved', document: { ...updated, evidenceSpans } };
    } catch {
      // The transaction already committed; report the requested date as stored.
      return { status: 'saved_unconfirmed', examDate: localDate };
    }
  };
}

export const setMedicalDocumentExamDate =
  createMedicalDocumentExamDateService();
