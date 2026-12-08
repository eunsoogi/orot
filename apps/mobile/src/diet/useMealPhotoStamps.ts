import type { StoredMeal } from '@orot/storage';
import { useEffect, useState } from 'react';
import type { DietRepository } from './dietRepository';
import type { MealPhotoStampResult } from './mealPhotoNative';
import { mealPhotoStampKey } from './mealPhotoStamps';
import { hasMealPhotoStamps } from './stampedDietRepository';

/** How long making stamped copies may take before the detail shows "시각 표시 준비 중". */
export const STAMP_PREPARING_DELAY_MS = 300;

export interface MealPhotoStamps {
  /** Per photo id; null while the copies are being made or when they cannot be made. */
  readonly results: Record<string, MealPhotoStampResult> | null;
  /** True once making the copies has taken longer than the preparing delay. */
  readonly slow: boolean;
}

/**
 * Stamped copies for the meal shown in the detail. Photos saved before stamping existed,
 * restored photos, and copies made for an earlier time or app language are drawn again here
 * (SPEC 3.1, 3.6). Results belong to one stamp key: when the time changes, the old results
 * are dropped at once, so a stale copy is never shown while new ones are made. A failure
 * leaves `results` null and the detail keeps the clean photo with the on-screen capsule.
 */
export function useMealPhotoStamps(
  repository: DietRepository,
  stored: StoredMeal,
): MealPhotoStamps {
  const ids = stored.photos.map(photo => photo.id).join(',');
  const request = `${mealPhotoStampKey(stored.meal)}|${ids}`;
  const [state, setState] = useState<{
    readonly request: string;
    readonly results: Record<string, MealPhotoStampResult> | null;
    readonly slow: boolean;
  }>({ request: '', results: null, slow: false });
  const canStamp = hasMealPhotoStamps(repository);
  useEffect(() => {
    if (!canStamp) return;
    let current = true;
    // A reload of the same meal keeps what is shown; a new time or photo set starts over.
    setState(previous =>
      previous.request === request
        ? previous
        : { request, results: null, slow: false },
    );
    const timer = setTimeout(() => {
      if (current)
        setState(previous =>
          previous.request === request && previous.results === null
            ? { ...previous, slow: true }
            : previous,
        );
    }, STAMP_PREPARING_DELAY_MS);
    repository
      .stampedPhotos(stored)
      .then(results => current && setState({ request, results, slow: false }))
      .catch(() => current && setState({ request, results: null, slow: false }))
      .finally(() => clearTimeout(timer));
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [repository, canStamp, request, stored]);
  return state.request === request
    ? { results: state.results, slow: state.slow }
    : { results: null, slow: false };
}
