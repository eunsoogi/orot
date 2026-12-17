import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

type RecentDays = ReturnType<typeof createRecentDietDays>;
type StampReceipt = Readonly<{
  repository: DietRepository;
  key: string;
  revision: number;
  retention?: RecentDays;
  result: MealPhotoStampResult;
}>;

export function useMealCardStamp(
  repository: DietRepository,
  {
    request,
    enabled,
    current,
    retainSettled,
    retention,
    warmStamp,
    warmCurrent,
  }: {
    request?: MealPhotoStampRequest;
    enabled: boolean;
    current: () => boolean;
    retainSettled?: () => boolean;
    retention?: RecentDays;
    warmStamp?: MealPhotoStampResult;
    warmCurrent?: () => boolean;
  },
): MealPhotoStamps {
  const [{ revision }] = useDietSession();
  const id = request?.id;
  const key = request?.key;
  const [settled, setSettled] = useState<StampReceipt>();
  const stamp = (repository as Partial<StampedDietRepository>)
    .stampedCardPhotos;
  const eligible = enabled && current();
  const canRetain = retainSettled?.() === true;
  const committed = useRef<StampReceipt>(undefined);
  const matches = (receipt: StampReceipt | undefined) =>
    receipt?.repository === repository &&
    receipt.key === key &&
    receipt.revision === revision &&
    receipt.retention === retention;
  const retained =
    canRetain && matches(committed.current) ? committed.current : undefined;
  const match =
    (matches(settled) ? settled?.result : undefined) ??
    warmStamp ??
    retained?.result;
  const live = useRef({
    current,
    request,
    repository,
    revision,
    retention,
    eligible,
  });
  live.current = {
    current,
    request,
    repository,
    revision,
    retention,
    eligible,
  };
  const mayUseWarm = warmStamp && warmCurrent?.() === true;
  useLayoutEffect(() => {
    // A replacement or warm cache item is not a committed image. Keep the
    // last eligible identity through cache pressure without admitting new pixels.
    if (!canRetain || retainSettled?.() !== true) {
      committed.current = undefined;
    } else if (
      key &&
      match &&
      ((eligible && current()) ||
        (mayUseWarm && warmStamp === match && warmCurrent?.() === true))
    ) {
      committed.current = {
        repository,
        key,
        revision,
        retention,
        result: match,
      };
    } else if (!matches(committed.current)) {
      committed.current = undefined;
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
      live.current.retention === retention &&
      live.current.current();
    let batch = batches.get(repository);
    if (!batch) {
      batch = createMealCardStampBatch(stamp);
      batches.set(repository, batch);
    }
    batch({
      request: exact,
      current: owns,
      deliver: result => {
        if (!owns()) return;
        retention?.putStamp(key, result);
        setSettled({ repository, key, revision, retention, result });
      },
    });
    return () => {
      active = false;
    };
  }, [eligible, key, match, repository, revision, retention, stamp]);
  const presentable = eligible
    ? match
    : mayUseWarm
      ? warmStamp
      : retained?.result;
  return {
    results: id && presentable ? { [id]: presentable } : null,
    pending: eligible && !!stamp && !match,
    slow: false,
    failed: eligible && !stamp,
  };
}
