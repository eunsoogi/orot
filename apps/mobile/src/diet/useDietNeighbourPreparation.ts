import { useCallback, useEffect, useRef, useState } from 'react';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import { addDays, weekOf } from './dietFormat';
import type { DietRepository } from './dietRepository';
import type { DietDayState } from './useDietDay';
import type { createRecentDietDays } from './useRecentDietDays';
import { prepareDietNeighbours } from './prepareDietNeighbours';

const neighbourhood = [-1, 1] as const;

function onIdle(work: () => void) {
  const idle = globalThis as typeof globalThis & {
    requestIdleCallback?: (run: () => void) => number;
    cancelIdleCallback?: (task: number) => void;
  };
  if (idle.requestIdleCallback && idle.cancelIdleCallback) {
    const task = idle.requestIdleCallback(work);
    return () => idle.cancelIdleCallback?.(task);
  }
  const task = setTimeout(work, 200);
  return () => clearTimeout(task);
}

export function useDietNeighbourPreparation({
  cache,
  repository,
  date,
  day,
  filesReady,
  canAct,
}: {
  readonly cache?: ReturnType<typeof createRecentDietDays>;
  readonly repository: DietRepository;
  readonly date: string;
  readonly day: DietDayState;
  readonly filesReady: boolean;
  readonly canAct: () => boolean;
}) {
  const viewKey = cache?.scope + '/' + date;
  const [ready, setReady] = useState<{
    key: string;
    meals: ReadonlySet<string>;
  }>();
  const report = useCallback(
    (mealId: string, settled: boolean) => {
      setReady(previous => {
        if (previous?.key !== viewKey && !settled) return previous;
        const meals =
          previous?.key === viewKey ? previous.meals : new Set<string>();
        if (meals.has(mealId) === settled) return previous;
        const updated = new Set(meals);
        if (settled) updated.add(mealId);
        else updated.delete(mealId);
        return { key: viewKey, meals: updated };
      });
    },
    [viewKey],
  );
  const complete =
    day.status === 'ready' &&
    filesReady &&
    day.day.meals.every(
      stored =>
        !stored.photos.length ||
        (ready?.key === viewKey && ready.meals.has(stored.meal.id)),
    );

  // A committed replacement can render before React disposes the prior idle task.
  const live = useRef({ cache, complete, date, repository, canAct });
  live.current = { cache, complete, date, repository, canAct };
  useEffect(() => {
    if (!cache || !complete || !live.current.canAct()) return;
    const admitted = cache.prefetchCurrent();
    const current = () => {
      const next = live.current;
      return (
        admitted() &&
        next.cache === cache &&
        next.complete &&
        next.date === date &&
        next.repository === repository &&
        next.canAct()
      );
    };
    return prepareDietNeighbours(
      neighbourhood.map(offset => addDays(date, offset)),
      onIdle,
      work => pendingPresentationRead(work, () => {}, true),
      current,
      async (next, signal) => {
        const held = cache.get(next);
        const week = weekOf(next);
        const data =
          held?.day ??
          (await repository.loadDay(next, { from: week[0]!, to: week[6]! }));
        if (signal.aborted || !current()) return;
        cache.put({ status: 'ready', day: data, date: next });
        if (cache.files(next)) return;
        const files = await repository.photoFiles(
          data.meals.flatMap(stored => stored.photos.map(photo => photo.id)),
        );
        if (!signal.aborted && current()) cache.putFiles(next, files);
      },
    );
  }, [cache, complete, date, repository]);
  return report;
}
