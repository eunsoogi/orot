import { albumFailureNotice, albumRetryActions } from './albumRetryNotice';
import { t } from '../i18n';
import type { DietNoticeContent } from './DietNotice';
import type { DietRouteActions } from './dietRouteActions';
import type { DietReview, DietSession } from './dietSession';

/** Hands the review to its route. Returns false when navigation refused it; the
 * caller then still owns the photo files and the session holds no review. */
export function openDietReview(
  session: DietSession,
  actions: DietRouteActions,
  review: DietReview,
): boolean {
  let accepted = false;
  try {
    session.update({ review });
    accepted = Boolean(actions.push('diet-review'));
  } finally {
    if (!accepted && session.getState().review === review)
      session.update({ review: null });
  }
  return accepted;
}

/** The photos are safe and only the screen did not open, so offer that step again. */
export function reviewNotOpenedNotice(
  review: DietReview,
  onOpen: () => void,
  onRetry?: (ids: readonly string[], origin: string) => void,
): DietNoticeContent {
  const count = review.drafts.reduce((sum, d) => sum + d.photos.length, 0);
  return {
    message: [
      t('diet.day.reviewNotOpened', { count }),
      onRetry ? albumFailureNotice(review.albumRetry) : null,
    ]
      .filter(Boolean)
      .join('\n'),
    ...(onRetry
      ? { retryActions: albumRetryActions(review.albumRetry, onRetry) }
      : {}),
    action: {
      title: t('diet.day.reviewCandidates', { count }),
      onPress: onOpen,
      testID: 'diet-open-prepared-review',
    },
  };
}
