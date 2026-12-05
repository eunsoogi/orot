import { t } from '../i18n';
import { MedicalDocumentImportError } from './medicalDocumentImportError';

/** Lists at most five pages so a long unreadable scan keeps the status message short. */
function formatUnreadablePages(pages: readonly number[]): string {
  const shown = pages.slice(0, 5).join(', ');
  return pages.length > 5 ? `${shown} 외 ${pages.length - 5}` : shown;
}

/** Maps file selection and reading failures to user copy; save failures have their own messages. */
export function medicalDocumentImportErrorMessage(error: unknown): string {
  if (!(error instanceof MedicalDocumentImportError)) {
    return t('medicalDocument.error.importFailed');
  }
  switch (error.code) {
    case 'PDF_PAGES_UNREADABLE':
      return t('medicalDocument.error.pdfPagesUnreadable', {
        pages: formatUnreadablePages(error.unreadablePageNumbers),
      });
    case 'UNSUPPORTED_DOCUMENT':
      return t('medicalDocument.error.unsupportedDocument');
    case 'UNSUPPORTED_TEXT_ENCODING':
      return t('medicalDocument.error.unsupportedTextEncoding');
    case 'EMPTY_DOCUMENT':
      return t('medicalDocument.error.emptyDocument');
    case 'FILE_PROTECTION_UNAVAILABLE':
      return t('medicalDocument.error.fileProtectionUnavailable');
    case 'CLEANUP_FAILED':
      return t('medicalDocument.error.cleanupFailed');
    case 'SAVE_FAILED':
      return t('medicalDocument.error.saveFailed');
    case 'STALE_DOCUMENT':
      return t('medicalDocument.error.staleDocument');
    case 'DUPLICATE_RECOVERY_FAILED':
      return t('medicalDocument.error.duplicateRecoveryFailed');
    case 'ORIGINAL_MISSING':
    case 'ORIGINAL_UNAVAILABLE':
    case 'UNSUPPORTED_ORIGINAL':
    case 'CORRUPT_ORIGINAL':
      return t('medicalDocument.error.importFailed');
    case 'NATIVE_UNAVAILABLE':
    case 'IMPORT_FAILED':
      return t('medicalDocument.error.importFailed');
  }
}
