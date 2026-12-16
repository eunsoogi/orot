import { useLayoutEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { dietDayOwnerCurrent } from './dietDayHandoff';
import type { DietRepository } from './dietRepository';
import {
  invalidateMealPhotoCardDecodes,
  type MealPhotoStampResult,
} from './mealPhotoNative';
import type { MealPhotoFiles } from './mealPhotoNative';
import type { DietDayState } from './useDietDay';

const retainedDayCount = 5;
const retainedStampCount = 48;
let nextScope = 0;
type ReadyDay = Extract<DietDayState, { status: 'ready' }>;

/** Screen-private LRU. No database or file access is ever initiated by lookup. */
export function createRecentDietDays() {
  const days = new Map<string, ReadyDay>();
  const photos = new Map<string, Record<string, MealPhotoFiles>>();
  const stamps = new Map<
    string,
    Extract<MealPhotoStampResult, { status: 'ready' }>
  >();
  let retired = false;
  let pressure = 0;
  return {
    scope: String(++nextScope),
    prefetchCurrent() {
      const exact = pressure;
      return () => !retired && pressure === exact;
    },
    stamp(key: string) {
      return retired ? undefined : stamps.get(key);
    },
    putStamp(key: string, result: MealPhotoStampResult) {
      if (retired || result.status !== 'ready') return;
      stamps.delete(key);
      stamps.set(key, result);
      if (stamps.size > retainedStampCount)
        stamps.delete(stamps.keys().next().value!);
    },
    get(date: string) {
      const entry = !retired ? days.get(date) : undefined;
      return entry && dietDayOwnerCurrent(entry.day) ? entry : undefined;
    },
    put(entry: ReadyDay) {
      if (retired || !dietDayOwnerCurrent(entry.day)) return;
      days.delete(entry.date);
      days.set(entry.date, entry);
      if (days.size > retainedDayCount) {
        const oldest = days.keys().next().value!;
        days.delete(oldest);
        photos.delete(oldest);
      }
    },
    files(date: string) {
      const entry = days.get(date);
      return !retired && entry && dietDayOwnerCurrent(entry.day)
        ? photos.get(date)
        : undefined;
    },
    putFiles(date: string, files: Record<string, MealPhotoFiles>) {
      if (!retired && days.has(date)) photos.set(date, files);
    },
    drop(date: string) {
      days.delete(date);
      photos.delete(date);
    },
    trim() {
      pressure += 1;
      days.clear();
      photos.clear();
      stamps.clear();
    },
    retire() {
      retired = true;
      days.clear();
      photos.clear();
      stamps.clear();
    },
  };
}

export function useRecentDietDays(
  repository: DietRepository,
  revision: number,
  enabled: boolean,
) {
  // Writes and repository replacement get empty generations. App phase never does.
  // The render identity check avoids a layout-effect gap on generation replacement.
  const cache = useMemo(
    () => ({ repository, revision, days: createRecentDietDays() }),
    [repository, revision],
  );
  useLayoutEffect(() => {
    if (!enabled) return;
    const retire = () => {
      cache.days.retire();
      invalidateMealPhotoCardDecodes();
    };
    const clear = subscribeLocalDataClear(retire);
    const deleted = subscribeLocalSourceDeletion(retire, 'local');
    const memory = AppState.addEventListener('memoryWarning', cache.days.trim);
    return () => {
      memory.remove();
      clear();
      deleted();
    };
  }, [cache, enabled]);
  return enabled ? cache.days : undefined;
}
