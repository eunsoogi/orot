import { NativeModules, Platform } from 'react-native';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';
import { isSavedMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoUtils';

const nativeId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const savedHash = /^sha256:[0-9a-f]{64}$/u;
let lastRevision = 0;

export type MedicalDocumentThumbnailScope = Readonly<{
  protectionGeneration: string;
  admits(row: MedicalDocumentSourceRecord): boolean;
}>;

/** This is only presentation identity. Native independently verifies protection,
 * the visible UIKit owner and the stored source bytes before painting. */
export function nextMedicalDocumentThumbnailRevision() {
  lastRevision = Math.max(lastRevision + 1, Date.now());
  return lastRevision;
}

export function medicalDocumentThumbnailCandidate(
  document: MedicalDocumentSourceRecord,
) {
  return (
    isSavedMedicalDocumentPhoto(document.title) &&
    nativeId.test(document.id) &&
    typeof document.contentHash === 'string' &&
    savedHash.test(document.contentHash)
  );
}

/** Capture the exact app-native sticky protection epoch, without staging file IO. */
export async function readMedicalDocumentThumbnailProtection(): Promise<
  string | undefined
> {
  const bridge = NativeModules.ConversationExecutionModule as
    { encounterProtectedDataGeneration?: () => Promise<unknown> } | undefined;
  if (
    Platform.OS !== 'ios' ||
    typeof bridge?.encounterProtectedDataGeneration !== 'function'
  )
    return undefined;
  try {
    const result = await bridge.encounterProtectedDataGeneration();
    if (
      NativeModules.ConversationExecutionModule === bridge &&
      typeof result === 'string' &&
      nativeId.test(result)
    )
      return result;
  } catch {
    // Keep only file metadata if the native receipt cannot be established.
  }
}

/** Mint a view-only snapshot from one admitted catalog, never from just a
 * mounted cell or filename. No metadata from a replaced row may qualify. */
export async function prepareMedicalDocumentThumbnailScope(
  rows: readonly MedicalDocumentSourceRecord[],
  current: () => boolean,
  stillMounted = current,
): Promise<MedicalDocumentThumbnailScope | undefined> {
  if (!current() || !rows.some(medicalDocumentThumbnailCandidate)) return;
  const protectionGeneration = await readMedicalDocumentThumbnailProtection();
  if (protectionGeneration && current())
    return Object.freeze({
      protectionGeneration,
      admits: row =>
        stillMounted() &&
        rows.includes(row) &&
        medicalDocumentThumbnailCandidate(row),
    });
}
