import { Platform } from 'react-native';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';
import { isSavedMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoUtils';

import { isSavedMedicalDocumentPreviewableFile } from './medicalDocumentFilePreviewFormat';

const nativeId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const savedHash = /^sha256:[0-9a-f]{64}$/u;
let lastRevision = 0;

export type MedicalDocumentThumbnailScope = Readonly<{
  admits(row: MedicalDocumentSourceRecord): boolean;
}>;

/** This is only presentation identity. Native verifies the visible UIKit owner
 * and the stored source bytes before its first paint. */
export function nextMedicalDocumentThumbnailRevision() {
  lastRevision = Math.max(lastRevision + 1, Date.now());
  return lastRevision;
}

export function medicalDocumentThumbnailCandidate(
  document: MedicalDocumentSourceRecord,
) {
  return (
    (isSavedMedicalDocumentPhoto(document.title) ||
      isSavedMedicalDocumentPreviewableFile(document.title)) &&
    nativeId.test(document.id) &&
    typeof document.contentHash === 'string' &&
    savedHash.test(document.contentHash)
  );
}

/** Mint a view-only snapshot from one admitted catalog, never from just a
 * mounted cell or filename. No metadata from a replaced row may qualify.
 * No app-side protection generation takes part; the native view reads the
 * stored file once and keeps the image until a real file change. */
export async function prepareMedicalDocumentThumbnailScope(
  rows: readonly MedicalDocumentSourceRecord[],
  current: () => boolean,
  stillMounted = current,
): Promise<MedicalDocumentThumbnailScope | undefined> {
  if (!current() || !rows.some(medicalDocumentThumbnailCandidate)) return;
  if (Platform.OS !== 'ios') return;
  return Object.freeze({
    admits: (row: MedicalDocumentSourceRecord) =>
      stillMounted() &&
      rows.includes(row) &&
      medicalDocumentThumbnailCandidate(row),
  });
}
