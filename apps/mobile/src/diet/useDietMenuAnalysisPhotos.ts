import { useCallback, useEffect, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import type { DietMenuAnalysisRequest } from './dietSession';
import type {
  MealMenuPhotoProgress,
  MealMenuRecognitionRun,
} from './mealMenuRecognition';

/**
 * Photo numbers of the analysis screen: the photos of the meal analyzed now, and how far
 * its requests got. `stopped` describes a run that the closing screen no longer awaits:
 * names saved before that stay, so the detail can say how many photos were used.
 */
export function useDietMenuAnalysisPhotos(
  repository: Pick<DietRepository, 'readMeal'>,
  request: DietMenuAnalysisRequest | null,
  finished: number,
) {
  const [counts, setCounts] = useState<readonly number[]>([]);
  const [progress, setProgress] = useState<MealMenuPhotoProgress | null>(null);
  const soFar = useRef<MealMenuPhotoProgress['soFar']>(null);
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
        if (current) setCounts(meals.map(meal => meal?.photos.length ?? 0));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [repository, request]);

  const onPhotos = useCallback((next: MealMenuPhotoProgress) => {
    soFar.current = next.soFar;
    if (mounted.current) setProgress(next);
  }, []);
  const stopped = useCallback(
    (): MealMenuRecognitionRun | null =>
      soFar.current ? { status: 'skipped', outcomes: [soFar.current] } : null,
    [],
  );
  const index = Math.min(finished, (request?.mealIds.length ?? 0) - 1);
  return {
    photoCount: counts[index] ?? null,
    reached:
      progress && progress.mealId === request?.mealIds[index]
        ? progress.reached
        : 0,
    onPhotos,
    stopped,
  };
}
