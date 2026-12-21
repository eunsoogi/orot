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
  currentMedicalDocumentGeneration,
  discardMedicalDocumentFromLifecycle,
  getMedicalDocumentGeneration,
  isPendingMedicalDocumentGeneration,
  markMedicalDocumentPersistedInLifecycle,
  protectedMedicalDocumentSourceIds,
  trackStagedMedicalDocument,
} from './medicalDocumentLifecycle';
import {
  createMedicalDocumentFileDeletion,
  type MedicalDocumentFileDeletion,
} from './medicalDocumentFileDeletionBridge';
export type { MedicalDocumentFileDeletion };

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
  stageMedicalDocumentIncarnationDeletion(
    sourceId: string,
    expectedContentHash: string,
  ): Promise<string>;
  restoreMedicalDocumentIncarnationDeletion(receiptId: string): Promise<void>;
  commitMedicalDocumentIncarnationDeletion(receiptId: string): Promise<void>;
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

export async function callMedicalDocumentNative<T>(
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
      return callMedicalDocumentNative(async module => {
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
      await callMedicalDocumentNative(module =>
        module.discardMedicalDocument(sourceId),
      );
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
      const photo = await callMedicalDocumentNative(module =>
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

export const medicalDocumentFileDeletion: MedicalDocumentFileDeletion =
  createMedicalDocumentFileDeletion({
    callNative: callMedicalDocumentNative,
    serialize: serializeFileOperation,
    discard: sourceId => medicalDocumentNativeBridge.discard(sourceId),
  });
