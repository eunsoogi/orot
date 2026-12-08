import { useCallback, useEffect, useState } from 'react';
import type { DietDay, DietRepository } from './dietRepository';
import { weekOf } from './dietFormat';
import { recoverMealMenuRecognitionOnce } from './mealMenuRecognitionStore';

export type DietDayState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly day: DietDay };

const recoveries = new WeakMap<DietRepository, Promise<void>>();

/**
 * Launch cleanup runs once per repository (one per app process) before the first read: deletions left without
 * an undo control are committed and orphan photo files are removed (SPEC 10.2). An AI menu lookup left
 * `running` by a stopped app is cleared too, and it is never sent again automatically.
 */
export function recoverDietOnce(repository: DietRepository): Promise<void> {
  let recovery = recoveries.get(repository);
  if (!recovery) {
    // A failed cleanup must not hide meals; it runs again on the next launch.
    recovery = repository
      .recover(new Date().toISOString())
      .catch(() => undefined)
      .then(() => recoverMealMenuRecognitionOnce());
    recoveries.set(repository, recovery);
  }
  return recovery;
}

/** Loads one day's meals and the week's record dots; reloads after every session write. */
export function useDietDay(
  repository: DietRepository,
  date: string,
  revision: number,
) {
  const [state, setState] = useState<DietDayState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    const week = weekOf(date);
    recoverDietOnce(repository)
      .then(() => repository.loadDay(date, { from: week[0]!, to: week[6]! }))
      .then(day => current && setState({ status: 'ready', day }))
      .catch(() => current && setState({ status: 'error' }));
    return () => {
      current = false;
    };
  }, [repository, date, revision, attempt]);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt(value => value + 1);
  }, []);
  return { state, retry };
}
