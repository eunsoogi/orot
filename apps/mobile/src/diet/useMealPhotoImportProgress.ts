import { useEffect, useState } from 'react';
import { NativeEventEmitter } from 'react-native';
import { t } from '../i18n';
import { mealPhotoNative } from './mealPhotoNative';
import { useProgressAnnouncements } from './useDayProgressAnnouncements';

type Progress = {
  readonly done: number;
  readonly total: number;
  readonly operationId?: string;
};

function readProgress(event: unknown): Progress | null {
  const { done, total, operationId } = (event ?? {}) as Partial<Progress>;
  return typeof done === 'number' && typeof total === 'number'
    ? { done, total, operationId }
    : null;
}

/**
 * "선택한 사진을 준비하고 있어요. (30장 중 7장)" while an album selection of several photos is
 * stored one by one, otherwise null. `busy` is the add of this screen: the count belongs to one
 * add only and nothing but its end clears it, so leaving and reopening the app keeps it.
 */
export function useMealPhotoImportProgress(
  busy: boolean,
  operationId?: string,
): string | null {
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(() => {
    if (!busy || !operationId) return;
    let native: ReturnType<typeof mealPhotoNative>;
    try {
      native = mealPhotoNative();
    } catch {
      // Without the module nothing is imported.
      return;
    }
    if (!native.addListener || !native.removeListeners) return;
    const subscription = new NativeEventEmitter({
      addListener: native.addListener.bind(native),
      removeListeners: native.removeListeners.bind(native),
    }).addListener('MealPhotoImportProgress', (event: unknown) => {
      const next = readProgress(event);
      if (next?.operationId === operationId && next)
        setProgress(next.total > 1 ? next : null);
    });
    return () => {
      subscription.remove();
      setProgress(null);
    };
  }, [busy, operationId]);
  const current = progress?.operationId === operationId ? progress : null;
  const { done = 0, total = 0 } = current ?? {};
  const message = (value: number) =>
    t('diet.import.progress', { total, done: value });
  useProgressAnnouncements(current !== null, done, total, message);
  return current && message(done);
}
