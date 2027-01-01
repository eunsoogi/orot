import { answerNotice } from '../ragConversation/answerNotices';
import type { PeriodMeal } from '@orot/storage';
import { formatMealTimestamp, slotLabel } from '../diet/dietFormat';
import type { GeneratedReportKind } from '../generatedReports/types';
import { t } from '../i18n';
import type { readConversationPhotoPresence } from '../storage/conversationStoredPhotoLinks';

export type PhotoAnalysisTarget = {
  readonly kind: GeneratedReportKind | 'health_pattern_finder';
  readonly mode: 'new' | 'saved';
};

export type PhotoOmissionReason =
  | 'missing'
  | 'permission'
  | 'unsupported'
  | 'unavailable'
  | 'budget'
  | 'unreadable';

/** Gate access before any protected archive or Settings lookup. */
export function newPhotoAnalysisKind({ kind, mode }: PhotoAnalysisTarget) {
  return mode === 'new' &&
    (kind === 'daily_report' ||
      kind === 'visit_questions' ||
      kind === 'possibilities')
    ? kind
    : undefined;
}

type Presence = ReturnType<typeof readConversationPhotoPresence>;

/** Count only omissions. Source dates and reasons are for local display and
 * stay out of the image instruction and the feature's text input. */
export async function conversationPhotoExclusion(
  target: PhotoAnalysisTarget,
  readOmitted: () => Presence | Awaited<Presence>,
  reasons: readonly PhotoOmissionReason[],
) {
  if (!newPhotoAnalysisKind(target) || !reasons.length) return undefined;
  const presence = await readOmitted();
  if (!presence.count || !presence.attachmentDates.length) return undefined;
  return answerNotice(
    presence.unit === 'photos'
      ? 'evidenceSource.conversationPhotos'
      : 'evidenceSource.conversationAttachments',
    {
      count: presence.count,
      dates: omittedDates(presence.attachmentDates),
      reason: [...new Set(reasons)]
        .map(reason => t(`evidenceSource.photoOmitted.${reason}`))
        .join(', '),
    },
  );
}

/** Up to three distinct local attachment dates, else the first and last as a
 * range, so a long reviewed period never puts dozens of dates on one line.
 * Dates are `YYYY-MM-DD`, so text order is calendar order. */
function omittedDates(dates: readonly string[]) {
  const sorted = [...new Set(dates)].sort();
  return sorted.length > 3
    ? `${sorted[0]}~${sorted[sorted.length - 1]}`
    : sorted.join(', ');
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
