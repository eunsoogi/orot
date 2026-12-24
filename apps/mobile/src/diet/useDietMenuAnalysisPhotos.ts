import { useCallback, useEffect, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import type { DietMenuAnalysisRequest } from './dietSession';
import type {
  MealMenuFoundOutcome,
  MealMenuPhotoProgress,
  MealMenuRecognitionRun,
} from './mealMenuRecognition';
import { MEAL_MENU_RECOGNITION_PHOTO_LIMIT } from './mealMenuRecognitionPhotos';

/**
 * Photo numbers of the analysis screen: the photos of the meal analyzed now, and how far
 * its requests got. `stopped` describes a run that the closing screen no longer awaits:
 * names saved before that stay, so each detail can say how many photos were used.
 */
export function useDietMenuAnalysisPhotos(
  repository: Pick<DietRepository, 'readMeal'>,
  request: DietMenuAnalysisRequest | null,
  finished: number,
) {
  const [counts, setCounts] = useState<readonly number[]>([]);
  const [progress, setProgress] = useState<MealMenuPhotoProgress | null>(null);
  const soFar = useRef(new Map<string, MealMenuFoundOutcome>());
  const photoTotal = useRef<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!request || request.mealIds.length === 0) return;
    let current = true;
    Promise.all(request.mealIds.map(id => repository.readMeal(id)))
      .then(meals => {
        const photos = meals.map(meal => meal?.photos.length ?? 0);
        photoTotal.current = photos.reduce((sum, count) => sum + count, 0);
        if (current) setCounts(photos);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [repository, request]);

  const onPhotos = useCallback((next: MealMenuPhotoProgress) => {
    if (next.soFar) soFar.current.set(next.mealId, next.soFar);
    if (mounted.current) setProgress(next);
  }, []);
  const stopped = useCallback(
    (): MealMenuRecognitionRun | null =>
      soFar.current.size
        ? { status: 'skipped', outcomes: [...soFar.current.values()] }
        : null,
    [],
  );
  const index = Math.min(finished, (request?.mealIds.length ?? 0) - 1);
  const shown =
    progress && progress.mealId === request?.mealIds[index] ? progress : null;
  const photoCount = shown?.photoCount ?? counts[index] ?? null;
  return {
    photoCount,
    // Until the first photos are ready, the request on its way is the first group.
    reached:
      shown?.reached ||
      Math.min(photoCount ?? 0, MEAL_MENU_RECOGNITION_PHOTO_LIMIT),
    split:
      shown?.split ?? (photoCount ?? 0) > MEAL_MENU_RECOGNITION_PHOTO_LIMIT,
    /** All photos of the request, also of meals the run never reached. */
    photoTotal,
    onPhotos,
    stopped,
  };
}
