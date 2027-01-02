import { t } from '../i18n';
import type { DayReviewIncomplete } from './dietSession';

/** The original review shows one notice; only known provider/model causes use
 * the existing day-card reason sentence. */
export function dayReviewIncompleteMessage({
  count,
  reason,
}: DayReviewIncomplete) {
  return [
    t('diet.day.uncheckedCount', { count }),
    ...(reason ? [t(`diet.day.${reason}`)] : []),
    t('diet.day.uncheckedRetry'),
  ].join(' ');
}
