import { useEffect, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import { useDietSession } from './dietSession';
import { createMealCardStampBatch } from './mealCardStampBatch';
import type {
  MealPhotoStampRequest,
  MealPhotoStampResult,
} from './mealPhotoNative';
import type { StampedDietRepository } from './stampedDietRepository';
import type { createRecentDietDays } from './useRecentDietDays';
import type { MealPhotoStamps } from './useMealPhotoStamps';

const batches = new WeakMap<
  DietRepository,
  ReturnType<typeof createMealCardStampBatch>
>();

export function useMealCardStamp(
  repository: DietRepository,
  {
    request,
    enabled,
    current,
    retention,
  }: {
    request?: MealPhotoStampRequest;
    enabled: boolean;
    current: () => boolean;
    retention?: ReturnType<typeof createRecentDietDays>;
  },
): MealPhotoStamps {
  const [{ revision }] = useDietSession();
  const id = request?.id;
  const key = request?.key;
  const [settled, setSettled] = useState<{
    repository: DietRepository;
    key: string;
    revision: number;
    result: MealPhotoStampResult;
  }>();
  const stamp = (repository as Partial<StampedDietRepository>)
    .stampedCardPhotos;
  const cached = key ? retention?.stamp(key) : undefined;
  const match =
    cached ??
    (settled?.repository === repository &&
    settled.key === key &&
    settled.revision === revision
      ? settled.result
      : undefined);
  const live = useRef({ current, request, repository, revision });
  live.current = { current, request, repository, revision };
  useEffect(() => {
    const exact = live.current.request;
    if (!exact || !enabled || !key || match || !stamp) return;
    let active = true;
    const owns = () =>
      active &&
      live.current.repository === repository &&
      live.current.request?.key === key &&
      live.current.revision === revision &&
      live.current.current();
    let batch = batches.get(repository);
    if (!batch) {
      batch = createMealCardStampBatch(stamp);
      batches.set(repository, batch);
    }
    batch({
      request: exact,
      current: owns,
      deliver: (result) => {
        retention?.putStamp(key, result);
        setSettled({ repository, key, revision, result });
      },
    });
    return () => {
      active = false;
    };
  }, [enabled, key, match, repository, retention, revision, stamp]);
  return {
    results: id && match ? { [id]: match } : null,
    pending: enabled && !!stamp && !match,
    slow: false,
    failed: enabled && !stamp,
  };
}
