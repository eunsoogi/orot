/** Serialized protected-file lifecycle and incarnation-bound deletion bridge. */
import {
  canUseMedicalDocumentGeneration,
  confirmMedicalDocumentReconciliation,
  currentMedicalDocumentGeneration,
  medicalDocumentReconciliationIds,
} from './medicalDocumentLifecycle';
import { MedicalDocumentImportError } from './medicalDocumentImportError';
import {
  callMedicalDocumentNative,
  medicalDocumentNativeBridge,
  serializeFileOperation,
} from './medicalDocumentNativeBridge';

export interface MedicalDocumentFileDeletion {
  reconcile(
    sourceIds: readonly string[],
    generation?: number,
    selected?: () => boolean,
  ): Promise<void>;
  stage(sourceId: string): Promise<void>;
  restore(sourceId: string): Promise<void>;
  commit(sourceId: string): Promise<void>;
  /** Compare-and-stage by exact byte hash, returning a one-use native receipt. */
  stageIncarnation?(
    sourceId: string,
    expectedContentHash: string,
    selected?: () => boolean,
  ): Promise<string>;
  restoreIncarnation?(receiptId: string): Promise<void>;
  commitIncarnation?(receiptId: string): Promise<void>;
  ensureOriginal(
    retainedSourceId: string,
    stagedSourceId: string,
    expectedContentHash: string,
    generation?: number,
    selected?: () => boolean,
  ): Promise<void>;
  discard(sourceId: string): Promise<void>;
}

export const medicalDocumentFileDeletion: MedicalDocumentFileDeletion = {
  reconcile: (
    sourceIds,
    generation = currentMedicalDocumentGeneration(),
    selected,
  ) =>
    serializeFileOperation(async () => {
      if (selected?.() === false) return;
      const retainedIds = medicalDocumentReconciliationIds(
        sourceIds,
        generation,
      );
      if (retainedIds === null) return;
      await callMedicalDocumentNative(module =>
        module.reconcileMedicalDocumentFiles(retainedIds),
      );
      if (selected?.() !== false)
        confirmMedicalDocumentReconciliation(sourceIds, generation);
    }),
  stage: sourceId =>
    serializeFileOperation(() =>
      callMedicalDocumentNative(module =>
        module.stageMedicalDocumentDeletion(sourceId),
      ),
    ),
  restore: sourceId =>
    serializeFileOperation(() =>
      callMedicalDocumentNative(module =>
        module.restoreMedicalDocumentDeletion(sourceId),
      ),
    ),
  /** Native cleanup runs after the database owner has retired its entire source batch. */
  commit: sourceId =>
    serializeFileOperation(() =>
      callMedicalDocumentNative(module =>
        module.commitMedicalDocumentDeletion(sourceId),
      ),
    ),
  stageIncarnation: (sourceId, expectedContentHash, selected) =>
    serializeFileOperation(async () => {
      if (selected?.() === false)
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      const receipt = await callMedicalDocumentNative(module =>
        module.stageMedicalDocumentIncarnationDeletion(
          sourceId,
          expectedContentHash,
        ),
      );
      if (typeof receipt !== 'string' || receipt.length === 0)
        throw new MedicalDocumentImportError('IMPORT_FAILED');
      return receipt;
    }),
  restoreIncarnation: receiptId =>
    serializeFileOperation(() =>
      callMedicalDocumentNative(module =>
        module.restoreMedicalDocumentIncarnationDeletion(receiptId),
      ),
    ),
  commitIncarnation: receiptId =>
    serializeFileOperation(() =>
      callMedicalDocumentNative(module =>
        module.commitMedicalDocumentIncarnationDeletion(receiptId),
      ),
    ),
  ensureOriginal: (
    retainedSourceId,
    stagedSourceId,
    expectedContentHash,
    generation = currentMedicalDocumentGeneration(),
    selected,
  ) =>
    serializeFileOperation(() => {
      if (selected?.() === false)
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      if (!canUseMedicalDocumentGeneration(generation)) {
        throw new MedicalDocumentImportError('IMPORT_FAILED');
      }
      return callMedicalDocumentNative(module =>
        module.ensureMedicalDocumentOriginal(
          retainedSourceId,
          stagedSourceId,
          expectedContentHash,
        ),
      );
    }),
  discard: sourceId => medicalDocumentNativeBridge.discard(sourceId),
};
