/** Keeps local document extraction and protected-file lifecycle behind one typed native boundary. */
import { optionalNativeModule } from '../native/requireNativeModule';
import type { StoredMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoTypes';
import {
  MedicalDocumentImportError,
  normalizeMedicalDocumentImportError,
} from './medicalDocumentImportError';
export { MedicalDocumentImportError } from './medicalDocumentImportError';
export type { MedicalDocumentImportErrorCode } from './medicalDocumentImportError';
export type { StoredMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoTypes';
import {
  canUseMedicalDocumentGeneration,
  confirmMedicalDocumentReconciliation,
  currentMedicalDocumentGeneration,
  discardMedicalDocumentFromLifecycle,
  getMedicalDocumentGeneration,
  isPendingMedicalDocumentGeneration,
  markMedicalDocumentPersistedInLifecycle,
  medicalDocumentReconciliationIds,
  protectedMedicalDocumentSourceIds,
  trackStagedMedicalDocument,
} from './medicalDocumentLifecycle';

export interface MedicalDocumentTextSection {
  readonly id: string;
  readonly text: string;
  readonly pageNumber?: number;
  readonly startOffset: number;
  readonly endOffset: number;
}

export interface StagedMedicalDocument {
  readonly id: string;
  readonly displayName: string;
  readonly contentHash: `sha256:${string}`;
  readonly sections: readonly MedicalDocumentTextSection[];
  readonly previewData?: string;
}

export interface MedicalDocumentFileDeletion {
  reconcile(
    sourceIds: readonly string[],
    generation?: number,
    selected?: () => boolean,
  ): Promise<void>;
  stage(sourceId: string): Promise<void>;
  restore(sourceId: string): Promise<void>;
  commit(sourceId: string): Promise<void>;
  ensureOriginal(
    retainedSourceId: string,
    stagedSourceId: string,
    expectedContentHash: string,
    generation?: number,
    selected?: () => boolean,
  ): Promise<void>;
  discard(sourceId: string): Promise<void>;
}

interface MedicalDocumentNativeModule {
  readonly pickConversationImage?: () => Promise<unknown>;
  pickMedicalDocument(): Promise<StagedMedicalDocument | null>;
  pickMedicalDocumentPhoto(): Promise<StagedMedicalDocument | null>;
  loadMedicalDocumentOriginalPhoto(
    sourceId: string,
    expectedContentHash: string | null,
  ): Promise<StoredMedicalDocumentPhoto>;
  discardMedicalDocument(sourceId: string): Promise<void>;
  ensureMedicalDocumentOriginal(
    retainedSourceId: string,
    stagedSourceId: string,
    expectedContentHash: string,
  ): Promise<void>;
  reconcileMedicalDocumentFiles(sourceIds: string[]): Promise<void>;
  stageMedicalDocumentDeletion(sourceId: string): Promise<void>;
  restoreMedicalDocumentDeletion(sourceId: string): Promise<void>;
  commitMedicalDocumentDeletion(sourceId: string): Promise<void>;
}

let fileOperationTail: Promise<void> = Promise.resolve();

export function serializeFileOperation<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const result = fileOperationTail.then(operation);
  fileOperationTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export async function getProtectedMedicalDocumentSourceIds(): Promise<
  string[]
> {
  await fileOperationTail;
  return protectedMedicalDocumentSourceIds();
}

export function markMedicalDocumentPersisted(
  sourceId: string,
  generation = currentMedicalDocumentGeneration(),
): boolean {
  return markMedicalDocumentPersistedInLifecycle(sourceId, generation);
}

export function optionalMedicalDocumentImportModule() {
  return optionalNativeModule<MedicalDocumentNativeModule>(
    'MedicalDocumentImportModule',
  );
}

function nativeModule(): MedicalDocumentNativeModule {
  const module = optionalMedicalDocumentImportModule();
  if (!module) throw new MedicalDocumentImportError('NATIVE_UNAVAILABLE');
  return module;
}

async function callNative<T>(
  operation: (module: MedicalDocumentNativeModule) => Promise<T>,
): Promise<T> {
  try {
    return await operation(nativeModule());
  } catch (error) {
    throw normalizeMedicalDocumentImportError(error);
  }
}

export const medicalDocumentNativeBridge = {
  pick: (source: 'files' | 'photos' = 'files', selected?: () => boolean) => {
    const generation = currentMedicalDocumentGeneration();
    return serializeFileOperation(async () => {
      if (!canUseMedicalDocumentGeneration(generation)) {
        throw new MedicalDocumentImportError('IMPORT_FAILED');
      }
      if (selected?.() === false) return null;
      return callNative(async module => {
        const document = await (source === 'photos'
          ? module.pickMedicalDocumentPhoto()
          : module.pickMedicalDocument());
        if (!document) return null;
        if (
          !canUseMedicalDocumentGeneration(generation) ||
          selected?.() === false
        ) {
          // Only this callback owns the newly staged original. Do not enqueue a
          // nested discard or let the result join a newer clear/repository epoch.
          if (getMedicalDocumentGeneration(document.id) === undefined)
            await module.discardMedicalDocument(document.id);
          return null;
        }
        trackStagedMedicalDocument(document.id);
        return document;
      });
    });
  },
  discard: (sourceId: string, pendingGeneration?: number) =>
    serializeFileOperation(async () => {
      if (
        pendingGeneration !== undefined &&
        !isPendingMedicalDocumentGeneration(sourceId, pendingGeneration)
      )
        return;
      await callNative(module => module.discardMedicalDocument(sourceId));
      discardMedicalDocumentFromLifecycle(sourceId);
    }),
  loadOriginalPhoto: (
    sourceId: string,
    expectedContentHash: string | null,
    selected?: () => boolean,
  ) =>
    serializeFileOperation(async () => {
      // A queued file operation must still belong to its listing connection.
      if (selected?.() === false)
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      const photo = await callNative(module =>
        module.loadMedicalDocumentOriginalPhoto(sourceId, expectedContentHash),
      );
      if (selected?.() === false)
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      const allowedMimeTypes = new Set([
        'image/jpeg',
        'image/heic',
        'image/png',
      ]);
      if (
        photo.sourceId !== sourceId ||
        !allowedMimeTypes.has(photo.mimeType) ||
        photo.base64Data.length === 0
      ) {
        throw new MedicalDocumentImportError('CORRUPT_ORIGINAL');
      }
      return photo;
    }),
};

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
      await callNative(module =>
        module.reconcileMedicalDocumentFiles(retainedIds),
      );
      if (selected?.() !== false)
        confirmMedicalDocumentReconciliation(sourceIds, generation);
    }),
  stage: sourceId =>
    serializeFileOperation(() =>
      callNative(module => module.stageMedicalDocumentDeletion(sourceId)),
    ),
  restore: sourceId =>
    serializeFileOperation(() =>
      callNative(module => module.restoreMedicalDocumentDeletion(sourceId)),
    ),
  /** Native cleanup runs after the database owner has retired its entire source batch. */
  commit: sourceId =>
    serializeFileOperation(() =>
      callNative(module => module.commitMedicalDocumentDeletion(sourceId)),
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
      return callNative(module =>
        module.ensureMedicalDocumentOriginal(
          retainedSourceId,
          stagedSourceId,
          expectedContentHash,
        ),
      );
    }),
  discard: sourceId => medicalDocumentNativeBridge.discard(sourceId),
};
