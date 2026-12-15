import type { PeriodMeal } from '@orot/storage';
import { formatMealTimestamp, slotLabel } from '../diet/dietFormat';
import type { GeneratedReportKind } from '../generatedReports/types';
import { t } from '../i18n';
import type { readConversationPhotoPresence } from '../storage/conversationStoredPhotoLinks';

/** App presentation only. Check the result before reading the archive so a
 * saved result or a pattern comparison never gains a new line from live data.
 * Neither the notice nor its attachment metadata belongs in a model request. */
export async function conversationPhotoExclusion(
  target: {
    readonly kind: GeneratedReportKind | 'health_pattern_finder';
    readonly mode: 'new' | 'saved';
  },
  readPresence: () => ReturnType<typeof readConversationPhotoPresence>,
) {
  if (
    target.mode !== 'new' ||
    (target.kind !== 'daily_report' &&
      target.kind !== 'visit_questions' &&
      target.kind !== 'possibilities')
  )
    return undefined;
  const presence = await readPresence();
  if (!presence.count || !presence.attachmentDates.length) return undefined;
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
