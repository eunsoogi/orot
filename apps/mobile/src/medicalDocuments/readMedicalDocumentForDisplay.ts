import type { RecordRepository } from '@orot/storage';
import type { SavedMedicalDocument } from './medicalDocumentImportService';
import { compareMedicalDocumentEvidenceSpans } from './medicalDocumentImportRecords';

type CurrentRepository = (records: RecordRepository) => boolean;

async function loadCurrentRepositoryCheck(): Promise<CurrentRepository> {
  const { isCurrentLocalRecordRepository } =
    await import('../storage/secureDatabase');
  return isCurrentLocalRecordRepository;
}

/** Only selected indexed Records rows supply a scope. Ordinary catalog reads stay unchanged. */
export async function readMedicalDocumentForDisplay(
  repository: () => Promise<RecordRepository>,
  sourceId: string,
  selected?: () => boolean,
  currentRepository?: CurrentRepository,
): Promise<SavedMedicalDocument | null> {
  if (selected?.() === false) return null;
  const records = await repository();
  const ownsRepository = selected
    ? (currentRepository ?? (await loadCurrentRepositoryCheck()))
    : undefined;
  const owns = () =>
    !selected || (selected() && ownsRepository?.(records) === true);
  if (!owns()) return null;
  const source = await records.sourceRecords.get(sourceId);
  if (!owns() || !source || source.sourceKind !== 'medical_document')
    return null;
  if (selected && source.id !== sourceId) return null;
  const evidenceSpans =
    await records.evidenceSpans.listForSourceRecord(sourceId);
  if (!owns()) return null;
  // The repository orders by identity; restore source page/offset order.
  evidenceSpans.sort(compareMedicalDocumentEvidenceSpans);
  return { ...source, evidenceSpans };
}
