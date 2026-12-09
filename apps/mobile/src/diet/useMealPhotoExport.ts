import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { t } from '../i18n';
import { acknowledgeMealExport } from './dietExportAcknowledgement';
import type { DietNoticeContent } from './DietNotice';
import { planMealExport, type MealExportChoice } from './mealPhotoExport';
import { mealPhotoNative } from './mealPhotoNative';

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
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' || !running.current) return;
      try {
        mealPhotoNative()
          .cancelStampedPhotoExport()
          .catch(() => undefined);
      } catch {
        // Without the module nothing is preparing.
      }
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, []);

  const run = async (
    choices: readonly MealExportChoice[],
    anchor: string,
    onCompleted?: () => void,
  ): Promise<MealExportRunResult> => {
    // A second press while the first one runs does nothing (SPEC 4.6).
    if (running.current) return 'skipped';
    running.current = true;
    setBusy(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (notice: DietNoticeContent | null) => {
      if (mounted.current) onNotice(notice);
    };
    try {
      if (!(await acknowledgeMealExport())) return 'skipped';
      show(null);
      const plan = planMealExport(choices);
      if (!plan.items.length) {
        show({ message: t('diet.export.allMissing'), tone: 'danger' });
        return 'failed';
      }
      timer = setTimeout(
        () => mounted.current && setPreparing(true),
        MEAL_EXPORT_PROGRESS_DELAY_MS,
      );
      const result = await mealPhotoNative().exportStampedPhotos(
        plan.items,
        anchor,
      );
      const missing = plan.missing + result.missing;
      if (missing > 0)
        show({ message: t('diet.export.partlyMissing', { count: missing }) });
      if (result.status === 'completed' && mounted.current) onCompleted?.();
      return result.status;
    } catch (error) {
      const notice = exportFailureNotice(error);
      if (!notice) return 'skipped';
      show(
        notice === 'retry'
          ? {
              message: t('diet.export.stampFailed'),
              tone: 'danger',
              onRetry: () => {
                run(choices, anchor, onCompleted).catch(() => undefined);
              },
            }
          : notice,
      );
      return 'failed';
    } finally {
      clearTimeout(timer);
      running.current = false;
      if (mounted.current) {
        setPreparing(false);
        setBusy(false);
      }
    }
  };

  return { busy, preparing, run };
}

/** Closed native codes to words; a cancelled or concurrent export says nothing. */
function exportFailureNotice(
  error: unknown,
): DietNoticeContent | 'retry' | null {
  switch ((error as { code?: unknown } | null)?.code) {
    case 'MEAL_PHOTO_EXPORT_CANCELLED':
    case 'MEAL_PHOTO_EXPORT_BUSY':
      return null;
    case 'MEAL_PHOTO_MISSING':
      return { message: t('diet.export.allMissing'), tone: 'danger' };
    case 'MEAL_PHOTO_STORAGE_FULL':
      return { message: t('diet.error.storageFull'), tone: 'danger' };
    case 'MEAL_PHOTO_PROTECTION_UNAVAILABLE':
      return { message: t('diet.error.locked'), tone: 'danger' };
    default:
      return 'retry';
  }
}
