import { t } from '../i18n';
import type { runDayPhotoBatches } from './dayClassificationSteps';
import type { scanDay } from './dayPhotoLibrary';
import type { DayReviewIncomplete } from './dietSession';
export type DayPhotoVerdict = 'food' | 'other' | 'unsure' | 'notSent';
export type DayClassificationPhase =
  'idle' | 'loading' | 'sending' | 'result' | 'saving';
export type DayInlineKind =
  | 'none'
  | 'model'
  | 'denied'
  | 'empty'
  | 'allRegistered'
  | 'noFresh'
  | 'noFood'
  | 'cancelled'
  | 'error';
export type DayErrorReason =
  | 'unselected'
  | 'unsupported'
  | 'unavailable'
  | 'offline'
  | 'auth'
  | 'quota'
  | 'accessChanged'
  | 'scanError'
  | 'invalidResponse'
  | 'refused';
export type DayScanInfo = Awaited<ReturnType<typeof scanDay>>;
export type DayInlineOutcome = {
  readonly kind: DayInlineKind;
  readonly message: string;
  readonly reason?: DayErrorReason;
};
export type DayUiState = {
  readonly phase: DayClassificationPhase;
  readonly sheetOpen: boolean;
  readonly inline: DayInlineOutcome;
  readonly sheetMessage: string;
};
export const emptyInline: DayInlineOutcome = { kind: 'none', message: '' };
export const phaseUi = (
  phase: DayClassificationPhase,
  sheetOpen = false,
  sheetMessage = '',
): DayUiState => ({ phase, sheetOpen, inline: emptyInline, sheetMessage });
export const idleUi = phaseUi('idle');
export const cancelledInline: DayInlineOutcome = {
  kind: 'cancelled',
  message: t('diet.day.cancelled'),
};
/** Only the consent of the saved model does not count. */
export const consentMissingInline: DayInlineOutcome = {
  kind: 'error',
  message: t('diet.day.unavailable'),
  reason: 'unavailable',
};
export const dayProblems: Record<string, string> = {
  accessChanged: t('diet.day.accessChanged'),
  scanError: t('diet.day.scanError'),
  unselected: t('diet.day.unselected'),
  unsupported: t('diet.day.unsupported'),
  // The account, the model or its answer, which choosing the model again may not change.
  unavailable: t('diet.day.modelUnavailable'),
  offline: t('diet.day.offline'),
  auth: t('diet.day.auth'),
  quota: t('diet.day.quota'),
  cancelled: t('diet.day.cancelled'),
  invalidResponse: t('diet.day.invalidResponse'),
  refused: t('diet.day.refused'),
  complete: '',
};
export function inlineOutcomeForScan(
  info: DayScanInfo,
  isToday: boolean,
): DayInlineOutcome | null {
  if (info.access === 'denied' || info.access === 'restricted')
    return { kind: 'denied', message: t('diet.day.denied') };
  if (!info.ids?.length) {
    return {
      kind: 'empty',
      message: isToday ? t('diet.day.emptyToday') : t('diet.day.empty'),
    };
  }
  if (info.fresh.length) return null;
  if (info.failed === 0 && (info.skipped > 0 || info.registered > 0))
    return noFreshOutcome(info.skipped, isToday);
  return inlineOutcomeWithoutFood('scanError');
}

function noFreshOutcome(skipped: number, isToday: boolean): DayInlineOutcome {
  if (skipped > 0) return { kind: 'noFresh', message: t('diet.day.noFresh') };
  return {
    kind: 'allRegistered',
    message: t(
      isToday ? 'diet.day.allRegisteredToday' : 'diet.day.allRegistered',
    ),
  };
}
export function inlineOutcomeWithoutFood(reason: string): DayInlineOutcome {
  if (reason === 'cancelled')
    return { kind: 'cancelled', message: t('diet.day.cancelled') };
  if (reason !== 'complete') {
    return {
      kind: 'error',
      message: dayProblems[reason] ?? dayProblems.unavailable!,
      reason: reason as DayErrorReason,
    };
  }
  return { kind: 'noFood', message: t('diet.day.noFood') };
}

/** Only actual provider or selection failures have a reason sentence. An
 * unreadable answer or preview supplies the count without a reason sentence. */
function incompleteReview(
  count: number,
  reason: string,
): DayReviewIncomplete | undefined {
  if (!count) return undefined;
  switch (reason) {
    case 'offline':
    case 'quota':
    case 'auth':
    case 'unavailable':
    case 'refused':
      return { count, reason };
    default:
      return { count };
  }
}

export function resolveDayBatchOutcome(
  batch: Awaited<ReturnType<typeof runDayPhotoBatches>>,
  isToday: boolean,
) {
  if (batch.status === 'aborted')
    return { kind: 'inline' as const, outcome: cancelledInline };
  if (batch.status === 'emptyAfterFilter')
    return {
      kind: 'inline' as const,
      outcome:
        batch.failed > 0
          ? inlineOutcomeWithoutFood('scanError')
          : noFreshOutcome(batch.skipped, isToday),
    };
  const { outcome } = batch;
  if (outcome.reason === 'accessChanged') {
    return {
      kind: 'accessChanged' as const,
      outcome: {
        kind: 'error' as const,
        message: dayProblems.accessChanged!,
        reason: 'accessChanged' as const,
      },
    };
  }
  const verdicts = new Map<string, DayPhotoVerdict>(outcome.results);
  const foodIds = [...verdicts]
    .filter(([, v]) => v === 'food')
    .map(([id]) => id);
  if (foodIds.length > 0) {
    return {
      kind: 'sheet' as const,
      verdicts,
      foodIds,
      incompleteClassification: incompleteReview(
        batch.unchecked,
        outcome.reason,
      ),
    };
  }
  return {
    kind: 'inline' as const,
    verdicts,
    outcome: inlineOutcomeWithoutFood(outcome.reason),
  };
}
