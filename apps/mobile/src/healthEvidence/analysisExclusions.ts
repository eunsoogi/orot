import type { PeriodMeal } from '@orot/storage';
import { formatMealTimestamp, slotLabel } from '../diet/dietFormat';
import { t } from '../i18n';
import type { readConversationPhotoPresence } from '../storage/conversationStoredPhotoLinks';

/** Format only verified attachment days. This local line never describes exam
 * dates or travels with evidence for a model. */
export function conversationPhotoExclusion(
  presence: Awaited<ReturnType<typeof readConversationPhotoPresence>>,
) {
  if (!presence.count) return undefined;
  return t(
    presence.unit === 'photos'
      ? 'evidenceSource.conversationPhotos'
      : 'evidenceSource.conversationAttachments',
    { count: presence.count, dates: presence.attachmentDates.join(', ') },
  );
}

/** Only name individual meals that were in scope but lacked usable menu text. */
export function excludedMealNotice(meals: readonly PeriodMeal[]) {
  if (!meals.length) return undefined;
  const items = meals.map(meal => {
    const state = meal.recognition;
    const reason =
      state?.status === 'failed'
        ? state.reason
        : state?.status === 'running'
          ? 'running'
          : 'empty';
    return t('evidenceSource.mealReason', {
      time: formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes),
      slot: slotLabel(meal.slot),
      reason: t(`evidenceSource.meal.${reason}`),
    });
  });
  return t('evidenceSource.excludedMeals', {
    count: meals.length,
    items: items.join(', '),
  });
}
