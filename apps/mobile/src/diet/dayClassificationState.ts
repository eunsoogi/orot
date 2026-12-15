import { t } from '../i18n';
import { classifyDay, dayConsent, dayModel } from './classifyDayPhotos';
import { filterDay, scanDay } from './dayPhotoLibrary';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { mealPhotoNative } from './mealPhotoNative';
export type DayPhotoVerdict = 'food' | 'other' | 'unsure' | 'notSent';
export type DayClassificationPhase =
  'idle' | 'loading' | 'consent' | 'sending' | 'result' | 'saving';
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
export const unavailableInline: DayInlineOutcome = {
  kind: 'error',
  message: t('diet.day.unavailable'),
  reason: 'unavailable',
};
export const dayProblems: Record<string, string> = {
  accessChanged: t('diet.day.accessChanged'),
  unselected: t('diet.day.unselected'),
  unsupported: t('diet.day.unsupported'),
  unavailable: t('diet.day.unavailable'),
  offline: t('diet.day.offline'),
  auth: t('diet.day.auth'),
  quota: t('diet.day.quota'),
  cancelled: t('diet.day.cancelled'),
  invalidResponse: t('diet.day.invalidResponse'),
  refused: t('diet.day.refused'),
  complete: '',
};
/** Maps a completed day scan to an inline stop outcome, or null when fresh photos are ready. */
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
  if (info.skipped > 0)
    return { kind: 'noFresh', message: t('diet.day.noFresh') };
  if (info.registered > 0) {
    return {
      kind: 'allRegistered',
      message: isToday
        ? t('diet.day.allRegisteredToday')
        : t('diet.day.allRegistered'),
    };
  }
  return {
    kind: 'error',
    message: t('diet.day.scanError'),
    reason: 'scanError',
  };
}
/** Maps a classification outcome with zero food candidates to its Diet home inline outcome. */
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

/** Formats the partial-completion notice shown when some food candidates arrived before a stop. */
export function partialClassificationNotice(
  reason: string,
  resultCount: number,
): string {
  const notice = dayProblems[reason] ?? dayProblems.unavailable!;
  return notice && resultCount > 0 ? t('diet.day.partial', { notice }) : notice;
}

/** Filters freshly scanned photos and runs batched classification with live access re-checks. */
export async function runDayPhotoBatches(input: {
  readonly day: string;
  readonly model: SupportedPhotoInput;
  readonly info: DayScanInfo;
  readonly again: boolean;
  readonly signal: AbortSignal;
  readonly active: () => boolean;
  readonly onTotal: (total: number) => void;
  readonly onCount: (count: number) => void;
}) {
  const { fresh } = await filterDay(input.info.fresh, input.again);
  if (input.signal.aborted || !input.active())
    return { status: 'aborted' as const };
  if (!fresh.length) return { status: 'allRegistered' as const };
  input.onTotal(fresh.length);
  // Coalesce concurrent per-wave Photos access checks while re-checking each wave.
  let pending: Promise<{ access: string; ids?: string[] }> | null = null;
  const readAllowed = () =>
    (pending ??= mealPhotoNative()
      .dayPhotos(input.day)
      .finally(() => (pending = null)));
  const outcome = await classifyDay(
    fresh,
    input.model,
    input.signal,
    input.onCount,
    dayModel,
    dayConsent(),
    async batch => {
      const allowed = await readAllowed();
      const ids = new Set(allowed.ids ?? []);
      return (
        input.active() &&
        (allowed.access === 'full' || allowed.access === 'limited') &&
        batch.every(p => ids.has(p.assetLocalId))
      );
    },
  );
  return { status: 'done' as const, outcome };
}

/**
 * Resolves the classification model, scans the requested day's library photos,
 * and checks remembered consent before sending. Returns either an inline stop
 * outcome or the ready-to-send model, scan, and consent status.
 */
export async function prepareDayClassification(input: {
  readonly day: string;
  readonly isToday: boolean;
  readonly again: boolean;
  readonly extend: boolean;
  readonly signal: AbortSignal;
}) {
  if (input.extend) await mealPhotoNative().extendDayAccess();
  const model = await dayModel();
  if (input.signal.aborted) return { status: 'aborted' as const };
  if (model.status !== 'supported') {
    return {
      status: 'stop' as const,
      stop: {
        kind: 'model' as const,
        message: dayProblems[model.status] ?? dayProblems.unavailable!,
        reason: model.status as DayErrorReason,
      },
    };
  }
  const info = await scanDay(input.day, input.again, input.signal);
  if (input.signal.aborted) return { status: 'aborted' as const };
  const stop = inlineOutcomeForScan(info, input.isToday);
  if (stop) return { status: 'stop' as const, model, info, stop };
  const hasConsent = await dayConsent().has(model);
  if (input.signal.aborted) return { status: 'aborted' as const };
  return { status: 'ready' as const, model, info, hasConsent };
}

/** Converts a finished batch run into either candidate sheet data or an inline outcome. */
export function resolveDayBatchOutcome(
  batch: Awaited<ReturnType<typeof runDayPhotoBatches>>,
  isToday: boolean,
) {
  if (batch.status === 'aborted')
    return { kind: 'inline' as const, outcome: cancelledInline };
  if (batch.status === 'allRegistered') {
    return {
      kind: 'inline' as const,
      outcome: {
        kind: 'allRegistered' as const,
        message: isToday
          ? t('diet.day.allRegisteredToday')
          : t('diet.day.allRegistered'),
      },
    };
  }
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
      message: partialClassificationNotice(
        outcome.reason,
        outcome.results.size,
      ),
    };
  }
  return {
    kind: 'inline' as const,
    verdicts,
    outcome: inlineOutcomeWithoutFood(outcome.reason),
  };
}
