import { useLayoutEffect, useMemo } from 'react';
import { subscribeToMemoryWarnings } from '../appEntry/appForeground';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { dietDayOwnerCurrent } from './dietDayHandoff';
import type { DietRepository } from './dietRepository';
import { mealPhotoStampKey } from './mealPhotoStamps';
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
export function createRecentDietDays(owner?: {
  readonly repository: DietRepository;
  readonly revision: number;
}) {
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
    warmStamp(input: {
      readonly repository: DietRepository;
      readonly revision: number;
      readonly date: string;
      readonly mealId: string;
      readonly photoId: string;
      readonly stamp: string;
      current(): boolean;
    }) {
      // A warm receipt is subordinate to the active route and the exact cached
      // day. It is not permission to query SQLite or decode a missing image.
      if (
        retired ||
        !owner ||
        owner.repository !== input.repository ||
        owner.revision !== input.revision ||
        !input.current()
      )
        return;
      const day = days.get(input.date);
      if (!day || !dietDayOwnerCurrent(day.day)) return;
      if (!photos.get(input.date)?.[input.photoId]) return;
      const meal = day.day.meals.find(entry => entry.meal.id === input.mealId);
      const photo = meal?.photos.find(({ id }) => id === input.photoId);
      if (
        !meal ||
        !photo ||
        mealPhotoStampKey(photo, meal.meal) !== input.stamp
      )
        return;
      return input.current() ? stamps.get(input.stamp) : undefined;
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
    () => ({
      repository,
      revision,
      days: createRecentDietDays({ repository, revision }),
    }),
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
    const memory = subscribeToMemoryWarnings(cache.days.trim);
    return () => {
      memory.remove();
      clear();
      deleted();
    };
  }, [cache, enabled]);
  return enabled ? cache.days : undefined;
}

/** Route-bound input to the current card's warm-only lookup. */
export type MealCardCacheScope = Readonly<{
  day: string;
  revision: number;
  cache: ReturnType<typeof createRecentDietDays>;
}>;
