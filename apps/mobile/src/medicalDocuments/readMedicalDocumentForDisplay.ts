import {
  readMedicalDocumentCatalogPage,
  readMedicalDocumentCatalogSource,
  type RecordRepository,
} from '@orot/storage';
import { readableRecordOwner } from '../storage/readableRecordList';
import {
  isDeletionStopped,
  noteStoppedDeletions,
} from '../storage/stoppedSourceDeletions';
import type {
  MedicalDocumentSourceRecord,
  SavedMedicalDocument,
} from './medicalDocumentImportService';
import { compareMedicalDocumentEvidenceSpans } from './medicalDocumentImportRecords';

type CurrentRepository = (records: RecordRepository) => boolean;
type Selection = () => boolean;
type CatalogClaim = Pick<
  MedicalDocumentSourceRecord,
  'id' | 'ingestedAt' | 'contentHash'
> & {
  repository: RecordRepository;
};
const catalogClaims = new WeakMap<Selection, CatalogClaim>();

/** Preserve catalog provenance when detail additionally binds its own route lifetime. */
export function ownMedicalDocumentDisplaySelection(
  owner: Selection,
  visible: Selection,
): Selection {
  const selected = () => visible() && owner();
  const claim = catalogClaims.get(owner);
  if (claim) catalogClaims.set(selected, claim);
  return selected;
}

export async function loadCurrentMedicalDocumentRepositoryCheck(): Promise<CurrentRepository> {
  const { isCurrentLocalRecordRepository } =
    await import('../storage/secureDatabase');
  return isCurrentLocalRecordRepository;
}

/** Indexed catalog detail additionally binds to the exact selected original. */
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
  const claim = selected && catalogClaims.get(selected);
  const database = claim ? readableRecordOwner(records) : undefined;
  if (
    claim &&
    (claim.repository !== records || claim.id !== sourceId || !database)
  )
    return null;
  const readSource = () =>
    database
      ? readMedicalDocumentCatalogSource(database, sourceId)
      : records.sourceRecords.get(sourceId);
  const matchesClaim = (source: Awaited<ReturnType<typeof readSource>>) =>
    !claim ||
    (source?.sourceKind === 'medical_document' &&
      source.ingestedAt === claim.ingestedAt &&
      source.contentHash === claim.contentHash);
  const source = await readSource();
  if (
    !owns() ||
    !source ||
    source.sourceKind !== 'medical_document' ||
    !matchesClaim(source)
  )
    return null;
  if (selected && source.id !== sourceId) return null;
  // The library offers only a new deletion of such a document, not its text.
  const waiting = { ...source, evidenceSpans: [] };
  await noteStoppedDeletions(records, [waiting]);
  if (!owns()) return null;
  if (isDeletionStopped(waiting)) return waiting;
  const evidenceSpans =
    await records.evidenceSpans.listForSourceRecord(sourceId);
  if (!owns()) return null;
  if (claim && (!matchesClaim(await readSource()) || !owns())) return null;
  // The repository orders by identity; restore source page/offset order.
  evidenceSpans.sort(compareMedicalDocumentEvidenceSpans);
  return { ...source, evidenceSpans };
}

const catalogOwners = new WeakMap<MedicalDocumentSourceRecord, () => boolean>();

/** Only the actual list results carry an in-memory database identity to their detail. */
export const medicalDocumentCatalogOwner = (row: MedicalDocumentSourceRecord) =>
  catalogOwners.get(row);

/** Returns the exact repository and witness captured when this catalog row was loaded. */
export function medicalDocumentCatalogClaim(row: MedicalDocumentSourceRecord) {
  const owner = catalogOwners.get(row);
  const claim = owner ? catalogClaims.get(owner) : undefined;
  return owner && claim ? { ...claim, owner, title: row.title } : undefined;
}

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
  const database = readableRecordOwner(repository);
  if (requireCanonicalOwner && !database)
    throw new Error('Document catalog repository has no protected owner.');
  const rows: MedicalDocumentSourceRecord[] = [];
  if (database) {
    let cursor: string | undefined;
    do {
      const page = await readMedicalDocumentCatalogPage(database, cursor);
      requireCurrent();
      rows.push(...page.documents);
      cursor = page.nextCursor;
    } while (cursor !== undefined);
  } else {
    // Repositories injected by legacy/test callers have no approved SQL owner.
    for (const source of await repository.list('source_record'))
      if (source.sourceKind === 'medical_document') rows.push(source);
    rows.sort(
      (left, right) =>
        right.ingestedAt.localeCompare(left.ingestedAt) ||
        right.id.localeCompare(left.id),
    );
  }
  requireCurrent();
  await noteStoppedDeletions(repository, rows);
  requireCurrent();
  if (check)
    for (const row of rows) {
      const owner = () => current();
      catalogOwners.set(row, owner);
      if (database) {
        const { id, ingestedAt, contentHash } = row;
        catalogClaims.set(owner, { repository, id, ingestedAt, contentHash });
      }
    }
  return rows;
}
