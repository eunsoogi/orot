import { t } from '../../i18n';
import type { SavedQuestionReadFailureReason } from '../../nextVisitQuestions/savedQuestionRecovery';
import type { SavedVisitQuestionsLoadState } from './savedVisitQuestionTypes';

/** Whether reading the same saved list again can succeed. Only transient read
 * failures qualify: a storage error, an unavailable reader, a list changed
 * during the read, or an unknown failure. Incompatible formats are not retryable. Changed, deleted, stale or invalid
 * sources fail the same way on every read, so their copy asks the person to
 * regenerate or review instead of offering a retry. */
export function retryableSavedVisitRead(
  failureReason: SavedQuestionReadFailureReason,
) {
  return (
    failureReason === 'storage_read_failed' ||
    failureReason === 'health_context_reader_unavailable' ||
    failureReason === 'changed_saved_questions' ||
    failureReason === 'unknown_read_failure'
  );
}

/** Returns fixed retry copy and a non-sensitive code for a failed saved-question read. */
export function savedVisitQuestionLoadFailure(
  appointmentId: string,
  failureReason: SavedQuestionReadFailureReason,
): SavedVisitQuestionsLoadState {
  const message =
    failureReason === 'unsupported_saved_question_format'
      ? t('visitQuestions.restore.unsupportedSavedFormat')
      : failureReason === 'unverifiable_legacy_period'
        ? t('visitQuestions.restore.legacyPeriodUnavailable')
        : failureReason === 'missing_citation_source'
          ? t('visitQuestions.restore.missingSource')
          : failureReason === 'changed_generated_source'
            ? t('visitQuestions.restore.changedGeneratedSource')
            : failureReason === 'changed_saved_questions'
              ? t('visitQuestions.restore.changedList')
              : failureReason === 'health_context_reader_unavailable'
                ? t('visitQuestions.restore.readerUnavailable')
                : failureReason === 'changed_health_context'
                  ? t('visitQuestions.restore.changedHealthContext')
                  : failureReason === 'stale_artifact'
                    ? t('visitQuestions.restore.staleTranscript')
                    : failureReason === 'invalid_question'
                      ? t('visitQuestions.restore.invalidQuestion')
                      : t('visitQuestions.restore.retry');
  return {
    status: 'error',
    appointmentId,
    questions: [],
    message,
    failureReason,
  };
}
