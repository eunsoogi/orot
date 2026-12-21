/** Serialized protected-file lifecycle and incarnation-bound deletion bridge. */
import {
  canUseMedicalDocumentGeneration,
  confirmMedicalDocumentReconciliation,
  currentMedicalDocumentGeneration,
  medicalDocumentReconciliationIds,
} from './medicalDocumentLifecycle';
import { MedicalDocumentImportError } from './medicalDocumentImportError';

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

export interface MedicalDocumentDeletionNativeModule {
  reconcileMedicalDocumentFiles(sourceIds: string[]): Promise<void>;
  stageMedicalDocumentDeletion(sourceId: string): Promise<void>;
  restoreMedicalDocumentDeletion(sourceId: string): Promise<void>;
  commitMedicalDocumentDeletion(sourceId: string): Promise<void>;
  stageMedicalDocumentIncarnationDeletion(
    sourceId: string,
    expectedContentHash: string,
  ): Promise<string>;
  restoreMedicalDocumentIncarnationDeletion(receiptId: string): Promise<void>;
  commitMedicalDocumentIncarnationDeletion(receiptId: string): Promise<void>;
  ensureMedicalDocumentOriginal(
    retainedSourceId: string,
    stagedSourceId: string,
    expectedContentHash: string,
  ): Promise<void>;
}

/** Builds serialized file-deletion operations without a circular bridge import. */
export function createMedicalDocumentFileDeletion({
  callNative,
  serialize,
  discard,
}: {
  callNative: <T>(
    operation: (module: MedicalDocumentDeletionNativeModule) => Promise<T>,
  ) => Promise<T>;
  serialize: <T>(operation: () => Promise<T>) => Promise<T>;
  discard: (sourceId: string) => Promise<void>;
}): MedicalDocumentFileDeletion {
  return {
    reconcile: (
      sourceIds,
      generation = currentMedicalDocumentGeneration(),
      selected,
    ) =>
      serialize(async () => {
        if (selected?.() === false) return;
        const retainedIds = medicalDocumentReconciliationIds(
          sourceIds,
          generation,
        );
        if (retainedIds === null) return;
        await callNative(module =>
          module.reconcileMedicalDocumentFiles(retainedIds),
        );
        if (selected?.() !== false)
          confirmMedicalDocumentReconciliation(sourceIds, generation);
      }),
    stage: sourceId =>
      serialize(() =>
        callNative(module => module.stageMedicalDocumentDeletion(sourceId)),
      ),
    restore: sourceId =>
      serialize(() =>
        callNative(module => module.restoreMedicalDocumentDeletion(sourceId)),
      ),
    /** Native cleanup runs after the database owner has retired its entire source batch. */
    commit: sourceId =>
      serialize(() =>
        callNative(module => module.commitMedicalDocumentDeletion(sourceId)),
      ),
    stageIncarnation: (sourceId, expectedContentHash, selected) =>
      serialize(async () => {
        if (selected?.() === false)
          throw new MedicalDocumentImportError('STALE_DOCUMENT');
        const receipt = await callNative(module =>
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
      serialize(() =>
        callNative(module =>
          module.restoreMedicalDocumentIncarnationDeletion(receiptId),
        ),
      ),
    commitIncarnation: receiptId =>
      serialize(() =>
        callNative(module =>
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
      serialize(() => {
        if (selected?.() === false)
          throw new MedicalDocumentImportError('STALE_DOCUMENT');
        if (!canUseMedicalDocumentGeneration(generation)) {
          throw new MedicalDocumentImportError('IMPORT_FAILED');
        }
        return callNative(module =>
          module.ensureMedicalDocumentOriginal(
            retainedSourceId,
            stagedSourceId,
            expectedContentHash,
          ),
        );
      }),
    discard,
  };
}
