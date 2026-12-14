import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { t } from '../i18n';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { acknowledgeMealExport } from './dietExportAcknowledgement';
import type { DietNoticeContent } from './DietNotice';
import {
  planMealExport,
  type MealExportPlan,
  type MealExportChoice,
} from './mealPhotoExport';
import { mealPhotoNative, type MealPhotoExportItem } from './mealPhotoNative';

/** How long preparing may take before the progress banner appears (DESIGN_SPEC 6.1). */
export const MEAL_EXPORT_PROGRESS_DELAY_MS = 1000;

/** `completed` ends a selection; every other result keeps it. */
export type MealExportRunResult =
  'completed' | 'cancelled' | 'failed' | 'skipped';

/**
 * One meal photo export at a time, shared by the list and the detail (SPEC 4.4-4.6): the
 * once-only notice, the stamped copies of usable photos, progress after one second, and the
 * share sheet. Leaving the foreground while preparing cancels it and native code removes the
 * temporary copies. Results that need words go to `onNotice`; a stamping failure opens no
 * sheet and offers "다시 시도".
 */
export function useMealPhotoExport(
  onNotice: (notice: DietNoticeContent | null) => void,
) {
  const running = useRef(false);
  /** Set when the app leaves the foreground while an export runs. */
  const interrupted = useRef(false);
  const mounted = useRef(true);
  const nativePending = useRef(false);
  const cancel = useCallback(() => {
    interrupted.current = true;
    if (!nativePending.current) return;
    try {
      mealPhotoNative()
        .cancelStampedPhotoExport()
        .catch(() => undefined);
    } catch {
      // Without the module nothing is preparing.
    }
  }, []);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  useEffect(() => {
    mounted.current = true;
    const subscription = subscribeToAppStateChanges(state => {
      if (state === 'active' || !running.current) return;
      cancel();
    });
    return () => {
      mounted.current = false;
      if (running.current) cancel();
      subscription.remove();
    };
  }, [cancel]);

  const run = async (
    choices: readonly MealExportChoice[],
    anchor: string,
    onCompleted?: () => void,
    isAdmitted: () => boolean = () => true,
    subscribeOwner?: (onChange: () => void) => () => void,
    preview?: () => MealExportPlan,
    onRetryPreview?: () => void,
  ): Promise<MealExportRunResult> => {
    // A second press while the first one runs does nothing (SPEC 4.6).
    if (running.current || !isAdmitted()) return 'skipped';
    running.current = true;
    interrupted.current = false;
    setBusy(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (notice: DietNoticeContent | null) => {
      if (mounted.current && isAdmitted()) onNotice(notice);
    };
    const stopOwner = subscribeOwner?.(() => {
      if (!isAdmitted()) cancel();
    });
    const stopClear = subscribeLocalDataClear(cancel);
    const stopDeletion = subscribeLocalSourceDeletion(cancel, 'local');
    try {
      if (
        !(await acknowledgeMealExport()) ||
        !isAdmitted() ||
        interrupted.current
      )
        return 'skipped';
      show(null);
      const plan = preview?.() ?? planMealExport(choices);
      if (!plan.items.length) {
        show({ message: t('diet.export.allMissing'), tone: 'danger' });
        return 'failed';
      }
      timer = setTimeout(
        () => mounted.current && setPreparing(true),
        MEAL_EXPORT_PROGRESS_DELAY_MS,
      );
      await prepareStampedCopies(plan.items);
      if (interrupted.current || !isAdmitted()) return 'cancelled';
      // The sheet resolves only when it closes, so the banner ends here while busy stays.
      clearTimeout(timer);
      if (mounted.current) setPreparing(false);
      nativePending.current = true;
      const result = await mealPhotoNative().exportStampedPhotos(
        plan.items,
        anchor,
      );
      if (interrupted.current || !isAdmitted()) return 'cancelled';
      const missing = plan.missing + result.missing;
      if (missing > 0 && result.status === 'completed')
        show({ message: t('diet.export.partlyMissing', { count: missing }) });
      if (result.status === 'completed' && mounted.current && isAdmitted())
        onCompleted?.();
      return result.status;
    } catch (error) {
      // Leaving the foreground stops quietly, whatever native code reports (SPEC 4.6).
      if (interrupted.current || leftForeground()) return 'cancelled';
      const notice = exportFailureNotice(error);
      if (!notice) return 'skipped';
      show(
        'retryPreview' in notice
          ? {
              message: notice.retryPreview,
              tone: 'danger',
              // Re-render the failed preview instead of re-entering export with the same stale state.
              onRetry: onRetryPreview
                ? () => {
                    show(null);
                    onRetryPreview();
                  }
                : undefined,
            }
          : 'retry' in notice
            ? {
                message: notice.retry,
                tone: 'danger',
                onRetry: () => {
                  run(
                    choices,
                    anchor,
                    onCompleted,
                    isAdmitted,
                    subscribeOwner,
                    preview,
                    onRetryPreview,
                  ).catch(() => undefined);
                },
              }
            : notice,
      );
      return 'failed';
    } finally {
      stopDeletion();
      stopClear();
      stopOwner?.();
      clearTimeout(timer);
      nativePending.current = false;
      running.current = false;
      if (mounted.current) {
        setPreparing(false);
        setBusy(false);
      }
    }
  };

  return { busy, preparing, run, isRunning: () => running.current };
}

/**
 * Draws the stamped copies before the share sheet so the progress banner covers only the slow
 * part. A copy that cannot be drawn stops the export with the code the export itself would use.
 */
async function prepareStampedCopies(
  items: readonly MealPhotoExportItem[],
): Promise<void> {
  const stamps = await mealPhotoNative().ensureStampedPhotos(
    items.map(({ id, text, key }) => ({ id, text, key })),
  );
  for (const stamp of Object.values(stamps))
    if (stamp.status === 'failed')
      throw {
        code:
          stamp.reason === 'storage_full'
            ? 'MEAL_PHOTO_STORAGE_FULL'
            : 'MEAL_PHOTO_EXPORT_STAMP_FAILED',
      };
}

/** Closed native codes to words; a cancelled or concurrent export says nothing. */
function exportFailureNotice(
  error: unknown,
): DietNoticeContent | { retry: string } | { retryPreview: string } | null {
  switch ((error as { code?: unknown } | null)?.code) {
    case 'MEAL_PHOTO_PREVIEW_UNAVAILABLE':
      return { retryPreview: t('diet.export.stampFailed') };
    // Native code removes the copies again on the next export after a failed cleanup.
    case 'MEAL_PHOTO_EXPORT_CANCELLED':
    case 'MEAL_PHOTO_EXPORT_BUSY':
    case 'MEAL_PHOTO_EXPORT_CLEANUP_FAILED':
      return null;
    // An activity in the sheet failed; iOS may not say so, so say it once, without a retry.
    case 'MEAL_PHOTO_EXPORT_FAILED':
      return { message: t('diet.export.activityFailed') };
    case 'MEAL_PHOTO_EXPORT_UNAVAILABLE':
      return { retry: t('diet.export.shareUnavailable') };
    case 'MEAL_PHOTO_MISSING':
      return { message: t('diet.export.allMissing'), tone: 'danger' };
    case 'MEAL_PHOTO_STORAGE_FULL':
      return { message: t('diet.error.storageFull'), tone: 'danger' };
    case 'MEAL_PHOTO_PROTECTION_UNAVAILABLE':
      return { message: t('diet.error.locked'), tone: 'danger' };
    default:
      return { retry: t('diet.export.stampFailed') };
  }
}

/** The app state may change before its event reaches the listener above. */
function leftForeground(): boolean {
  const state: unknown = AppState.currentState;
  return state === 'background' || state === 'inactive';
}
