import type { SourceRecord } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import type { MedicalDocumentFileDeletion } from './medicalDocumentNativeBridge';
import {
  MedicalDocumentImportError,
  medicalDocumentFileDeletion,
} from './medicalDocumentNativeBridge';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';
import { afterStoppedDeletions } from '../memory/finishStoppedDeletions';
import {
  openStockRepository,
  removeStockSource,
  stageOriginal,
} from './medicalDocumentSourceRemoval';
import {
  startMedicalDocumentDeletion,
  endMedicalDocumentDeletion,
  retireDeletedMedicalDocumentSources,
} from './medicalDocumentLifecycle';

export interface MedicalDocumentDeletionResult {
  readonly cleanupPending: boolean;
}
export interface OwnedMedicalDocumentDeletionTarget {
  readonly document: MedicalDocumentSourceRecord;
  readonly expectedRepository?: RecordRepository;
  readonly owns: () => boolean;
}
interface Dependencies {
  repository: () => Promise<RecordRepository>;
  removeSource: (
    id: string,
    expectedRepository?: RecordRepository,
    verifySource?: (source: SourceRecord) => void,
  ) => Promise<{ sourceDeleted: boolean }>;
  files: MedicalDocumentFileDeletion;
  isCurrentRepository?: (repository: RecordRepository) => boolean;
}

const savedHashPattern = /^sha256:[0-9a-f]{64}$/u;

/** Matches the exact catalog incarnation captured when the user tapped the row. */
export function matchesMedicalDocumentWitness(
  candidate: SourceRecord | null | undefined,
  witness: Pick<
    MedicalDocumentSourceRecord,
    'id' | 'contentHash' | 'ingestedAt' | 'title'
  >,
): boolean {
  return (
    candidate != null &&
    candidate.sourceKind === 'medical_document' &&
    candidate.id === witness.id &&
    candidate.contentHash === witness.contentHash &&
    candidate.ingestedAt === witness.ingestedAt &&
    candidate.title === witness.title
  );
}

/** Stage only the app-owned copy; the source cascade owns RAG, memories and derived records. */
export function createMedicalDocumentDeletion(dependencies: Dependencies) {
  return async (sourceId: string): Promise<MedicalDocumentDeletionResult> => {
    // Exclude concurrent import reconciliation and all-local deletion across service instances.
    startMedicalDocumentDeletion();
    try {
      const repository = await dependencies.repository();
      const source = await repository.sourceRecords.get(sourceId);
      if (!source || source.sourceKind !== 'medical_document') {
        throw new Error('The imported document is unavailable.');
      }
      await dependencies.files.stage(sourceId);
      try {
        await dependencies.removeSource(sourceId);
      } catch (error) {
        // A thrown write may already have committed. Never restore an original unless
        // a fresh database read confirms its source still exists; unknown stays hidden.
        if (await repository.sourceRecords.get(sourceId)) {
          await dependencies.files.restore(sourceId);
          throw error;
        }
      }
      if (await repository.sourceRecords.get(sourceId)) {
        await dependencies.files.restore(sourceId);
        throw new Error('The imported document could not be deleted.');
      }
      retireDeletedMedicalDocumentSources([sourceId]);
      try {
        await dependencies.files.commit(sourceId);
        return { cleanupPending: false };
      } catch {
        // Native staging survives restart; the next import reconciles hidden leftovers.
        return { cleanupPending: true };
      }
    } finally {
      endMedicalDocumentDeletion();
    }
  };
}

/** Compare-and-stage by exact file hash + one-use receipt + in-transaction row witness. */
export function createOwnedMedicalDocumentDeletion(dependencies: Dependencies) {
  return async ({
    document,
    expectedRepository,
    owns,
  }: OwnedMedicalDocumentDeletionTarget): Promise<MedicalDocumentDeletionResult> => {
    if (
      document.sourceKind !== 'medical_document' ||
      !document.contentHash ||
      !savedHashPattern.test(document.contentHash)
    ) {
      throw new MedicalDocumentImportError('STALE_DOCUMENT');
    }
    const { stageIncarnation, restoreIncarnation, commitIncarnation } =
      dependencies.files;
    if (!stageIncarnation || !restoreIncarnation || !commitIncarnation) {
      throw new MedicalDocumentImportError('NATIVE_UNAVAILABLE');
    }
    const expectedHash = document.contentHash;
    startMedicalDocumentDeletion();
    try {
      const stillOwned = (repository?: RecordRepository) =>
        owns() &&
        (!expectedRepository ||
          !repository ||
          repository === expectedRepository) &&
        (!repository ||
          !dependencies.isCurrentRepository ||
          dependencies.isCurrentRepository(repository));
      if (!stillOwned()) throw new MedicalDocumentImportError('STALE_DOCUMENT');
      const repository = await dependencies.repository();
      if (!stillOwned(repository))
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      const current = await repository.sourceRecords.get(document.id);
      if (
        !stillOwned(repository) ||
        !matchesMedicalDocumentWitness(current, document)
      ) {
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      }
      const receipt = await stageOriginal(dependencies.files, document.id, () =>
        stageIncarnation(document.id, expectedHash, () =>
          stillOwned(repository),
        ),
      );
      let receiptSettled = false;
      const restoreReceipt = async () => {
        if (receiptSettled) return;
        receiptSettled = true;
        await restoreIncarnation(receipt);
      };
      if (!stillOwned(repository)) {
        await restoreReceipt();
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      }
      let verifyRejected = false;
      let started = false;
      let removalResult: { sourceDeleted: boolean };
      try {
        removalResult = await dependencies.removeSource(
          document.id,
          expectedRepository ?? repository,
          source => {
            // Once the marks are written, leaving the list must not stop the
            // deletion between its steps; only another document still does.
            if (
              (!started && !stillOwned(repository)) ||
              !matchesMedicalDocumentWitness(source, document)
            ) {
              verifyRejected = true;
              throw new MedicalDocumentImportError('STALE_DOCUMENT');
            }
            started = true;
          },
        );
      } catch (error) {
        // Restore when verification aborted before commit, or when a fresh
        // read proves the witnessed row is still present; unknown stays staged for reconcile.
        if (
          verifyRejected ||
          matchesMedicalDocumentWitness(
            await repository.sourceRecords.get(document.id).catch(() => null),
            document,
          )
        ) {
          await restoreReceipt();
        }
        throw error;
      }
      if (
        !removalResult.sourceDeleted ||
        (stillOwned(repository) &&
          matchesMedicalDocumentWitness(
            await repository.sourceRecords.get(document.id),
            document,
          ))
      ) {
        await restoreReceipt();
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      }
      retireDeletedMedicalDocumentSources([document.id]);
      try {
        receiptSettled = true;
        await commitIncarnation(receipt);
        return { cleanupPending: false };
      } catch {
        // Native staging survives restart; the next import reconciles hidden leftovers.
        return { cleanupPending: true };
      }
    } finally {
      endMedicalDocumentDeletion();
    }
  };
}

const deleteDetail = createMedicalDocumentDeletion({
  repository: openStockRepository,
  files: medicalDocumentFileDeletion,
  removeSource: id => removeStockSource(id),
});

const deleteOwned = createOwnedMedicalDocumentDeletion({
  repository: openStockRepository,
  files: medicalDocumentFileDeletion,
  removeSource: removeStockSource,
});

const removed: MedicalDocumentDeletionResult = { cleanupPending: false };
export const deleteMedicalDocument = (id: string) =>
  afterStoppedDeletions(id, removed, () => deleteDetail(id));

export const deleteOwnedMedicalDocument = (
  target: OwnedMedicalDocumentDeletionTarget,
) =>
  afterStoppedDeletions(target.document.id, removed, () => deleteOwned(target));

/** The confirmed deletion again, for a document whose marks are committed. */
export const finishStoppedMedicalDocument = (
  id: string,
  records: RecordRepository,
  verify: () => void,
) =>
  createMedicalDocumentDeletion({
    repository: async () => records,
    files: medicalDocumentFileDeletion,
    removeSource: source => removeStockSource(source, records, verify),
  })(id);
