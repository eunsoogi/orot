/** Typed import errors shared by the native bridge and the import screen copy. */
import { medicalDocumentOriginalPhotoErrorCodes } from './medicalDocumentOriginalPhotoTypes';
import type { MedicalDocumentOriginalPhotoErrorCode } from './medicalDocumentOriginalPhotoTypes';

export type MedicalDocumentImportErrorCode =
  | 'PDF_PAGES_UNREADABLE'
  | 'UNSUPPORTED_DOCUMENT'
  | 'UNSUPPORTED_TEXT_ENCODING'
  | 'EMPTY_DOCUMENT'
  | 'FILE_PROTECTION_UNAVAILABLE'
  | 'CLEANUP_FAILED'
  | 'SAVE_FAILED'
  | 'STALE_DOCUMENT'
  | 'DUPLICATE_RECOVERY_FAILED'
  | 'NATIVE_UNAVAILABLE'
  | MedicalDocumentOriginalPhotoErrorCode
  | 'IMPORT_FAILED';

export class MedicalDocumentImportError extends Error {
  constructor(
    readonly code: MedicalDocumentImportErrorCode,
    readonly originalError?: unknown,
    /** One-based PDF pages that on-device OCR could not read; set only for `PDF_PAGES_UNREADABLE`. */
    readonly unreadablePageNumbers: readonly number[] = [],
  ) {
    super(code);
    this.name = 'MedicalDocumentImportError';
  }
}

const nativeCodes = new Set<MedicalDocumentImportErrorCode>([
  'PDF_PAGES_UNREADABLE',
  'UNSUPPORTED_DOCUMENT',
  'UNSUPPORTED_TEXT_ENCODING',
  'EMPTY_DOCUMENT',
  'FILE_PROTECTION_UNAVAILABLE',
  'CLEANUP_FAILED',
  'STALE_DOCUMENT',
  ...medicalDocumentOriginalPhotoErrorCodes,
  'NATIVE_UNAVAILABLE',
  'IMPORT_FAILED',
]);

/** Reads native page numbers and rejects anything that is not a nonempty list of page numbers. */
function readUnreadablePageNumbers(error: unknown): number[] | null {
  const userInfo =
    error && typeof error === 'object' && 'userInfo' in error
      ? (error as { userInfo?: unknown }).userInfo
      : undefined;
  const pages =
    userInfo && typeof userInfo === 'object'
      ? (userInfo as { unreadablePageNumbers?: unknown }).unreadablePageNumbers
      : undefined;
  return Array.isArray(pages) &&
    pages.length > 0 &&
    pages.every(page => Number.isInteger(page) && page > 0)
    ? (pages as number[])
    : null;
}

/** Maps a native rejection to a known code, keeping only page numbers as extra detail. */
export function normalizeMedicalDocumentImportError(
  error: unknown,
): MedicalDocumentImportError {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  if (code === 'PDF_PAGES_UNREADABLE') {
    // Without valid page numbers the refusal cannot name pages, so it stays a generic failure.
    const pages = readUnreadablePageNumbers(error);
    return pages
      ? new MedicalDocumentImportError(code, undefined, pages)
      : new MedicalDocumentImportError('IMPORT_FAILED');
  }
  return new MedicalDocumentImportError(
    typeof code === 'string' &&
      nativeCodes.has(code as MedicalDocumentImportErrorCode)
      ? (code as MedicalDocumentImportErrorCode)
      : 'IMPORT_FAILED',
  );
}
