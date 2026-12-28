import { useEffect, useState } from 'react';
import { NativeEventEmitter } from 'react-native';
import { t } from '../i18n';
import { mealPhotoNative } from './mealPhotoNative';
import { useProgressAnnouncements } from './useDayProgressAnnouncements';

type Progress = { readonly done: number; readonly total: number };

function readProgress(event: unknown): Progress | null {
  const { done, total } = (event ?? {}) as Partial<Progress>;
  return typeof done === 'number' && typeof total === 'number'
    ? { done, total }
    : null;
}

/**
 * "선택한 사진을 준비하고 있어요. (30장 중 7장)" while an album selection of several photos is
 * stored one by one, otherwise null. `busy` is the add of this screen: the count belongs to one
 * add only and nothing but its end clears it, so leaving and reopening the app keeps it.
 */
export function useMealPhotoImportProgress(busy: boolean): string | null {
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(() => {
    if (!busy) return;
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
      if (next) setProgress(next);
    });
    return () => {
      subscription.remove();
      setProgress(null);
    };
  }, [busy]);
  const { done = 0, total = 0 } = progress ?? {};
  const message = (value: number) =>
    t('diet.import.progress', { total, done: value });
  useProgressAnnouncements(progress !== null, done, total, message);
  return progress && message(done);
}
