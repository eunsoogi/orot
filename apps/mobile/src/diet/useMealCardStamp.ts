import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import { useDietSession } from './dietSession';
import { createMealCardStampBatch } from './mealCardStampBatch';
import type {
  MealPhotoStampRequest,
  MealPhotoStampResult,
} from './mealPhotoNative';
import type { StampedDietRepository } from './stampedDietRepository';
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
    retainSettled,
  }: {
    request?: MealPhotoStampRequest;
    enabled: boolean;
    current: () => boolean;
    retainSettled?: () => boolean;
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
  const match =
    settled?.repository === repository &&
    settled.key === key &&
    settled.revision === revision
      ? settled.result
      : undefined;
  const eligible = enabled && current();
  const canRetain = retainSettled?.() === true;
  const committed = useRef<typeof settled>(undefined);
  const live = useRef({ current, request, repository, revision, eligible });
  live.current = { current, request, repository, revision, eligible };
  useLayoutEffect(() => {
    // A ready callback received on the same React commit as loss of visibility
    // is not a previously presented image.
    if (!match || !canRetain || retainSettled?.() !== true) {
      committed.current = undefined;
    } else if (eligible && current()) {
      committed.current = settled;
    }
  });
  useEffect(() => {
    const exact = live.current.request;
    if (!exact || !eligible || !key || match || !stamp) return;
    let active = true;
    const owns = () =>
      active &&
      live.current.eligible &&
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
      deliver: result => setSettled({ repository, key, revision, result }),
    });
    return () => {
      active = false;
    };
  }, [eligible, key, match, repository, revision, stamp]);
  const retained = canRetain && committed.current === settled;
  return {
    results: id && match && (eligible || retained) ? { [id]: match } : null,
    pending: eligible && !!stamp && !match,
    slow: false,
    failed: eligible && !stamp,
  };
}
