import { AccessibilityInfo } from 'react-native';
import {
  VisitAppointmentChangedError,
  VisitReviewOutdatedError,
} from '../agent/visitQuestions/saveRefusal';
import { t } from '../i18n';
import type { StoredSaveOutcome } from './inlineVisitReview';

/** The one line for a save that stored nothing. */
export function failedSaveNotice(error: unknown): string {
  if (error instanceof VisitAppointmentChangedError)
    return t('visitQuestions.save.appointmentChanged');
  return error instanceof VisitReviewOutdatedError
    ? t('visitQuestions.conversation.save.failed')
    : t('visitQuestions.save.storageFailed');
}

/** The one line for a save that stored every selected question. */
export const storedSaveNotice = (outcome: StoredSaveOutcome) =>
  t(
    outcome === 'saved'
      ? 'nextVisit.review.saved'
      : 'visitQuestions.conversation.save.searchPending',
  );

/** iOS does not read a new `alert` text by itself, so the save that shows the
 * line says it, once. Drawing the line again stays silent. */
export function announceSaveNotice(notice: string) {
  AccessibilityInfo.announceForAccessibility(notice);
  return notice;
}
