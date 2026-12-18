import type { RecordRepository } from '@orot/storage';
import type {
  MedicalDocumentSourceRecord,
  SavedMedicalDocument,
} from './medicalDocumentImportService';
import { compareMedicalDocumentEvidenceSpans } from './medicalDocumentImportRecords';

type CurrentRepository = (records: RecordRepository) => boolean;

export async function loadCurrentMedicalDocumentRepositoryCheck(): Promise<CurrentRepository> {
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
    ? (currentRepository ?? (await loadCurrentMedicalDocumentRepositoryCheck()))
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

const catalogOwners = new WeakMap<MedicalDocumentSourceRecord, () => boolean>();

/** Only the actual list results carry an in-memory database identity to their detail. */
export const medicalDocumentCatalogOwner = (row: MedicalDocumentSourceRecord) =>
  catalogOwners.get(row);

export async function readMedicalDocumentCatalog(
  open: () => Promise<RecordRepository>,
  selected?: () => boolean,
  currentRepository?: CurrentRepository,
  requireCanonicalOwner = false,
): Promise<MedicalDocumentSourceRecord[]> {
  const check =
    currentRepository ??
    (requireCanonicalOwner
      ? await loadCurrentMedicalDocumentRepositoryCheck()
      : undefined);
  if (selected?.() === false)
    throw new Error('Document catalog selection retired.');
  const repository = await open();
  const current = () => !check || check(repository);
  const requireCurrent = () => {
    if (selected?.() === false || !current())
      throw new Error('Document catalog owner retired.');
  };
  requireCurrent();
  const rows = (await repository.list('source_record'))
    .filter(
      (source): source is MedicalDocumentSourceRecord =>
        source.sourceKind === 'medical_document',
    )
    .sort(
      (left, right) =>
        right.ingestedAt.localeCompare(left.ingestedAt) ||
        left.id.localeCompare(right.id),
    );
  requireCurrent();
  if (check) for (const row of rows) catalogOwners.set(row, current);
  return rows;
}
