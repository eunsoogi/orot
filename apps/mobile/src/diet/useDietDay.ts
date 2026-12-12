import { useCallback, useEffect, useState } from 'react';
import type { DietDay, DietRepository } from './dietRepository';
import { weekOf } from './dietFormat';
import { recoverMealMenuRecognitionOnce } from './mealMenuRecognitionStore';

export type DietDayState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly day: DietDay; readonly date: string };

const loadingDay: DietDayState = { status: 'loading' };

const recoveries = new WeakMap<DietRepository, Promise<void>>();

/**
 * Launch cleanup runs once per repository (one per app process) independently of the visible meal read: deletions left without
 * an undo control are committed and orphan photo files are removed (SPEC 10.2).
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
  const [settled, setSettled] = useState<{
    repository: DietRepository;
    date: string;
    state: DietDayState;
  }>();
  const state =
    settled?.repository === repository && settled.date === date
      ? settled.state
      : loadingDay;
  const [recovered, setRecovered] = useState<DietRepository>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    const week = weekOf(date);
    // All day queries exclude pending-deletion rows before recovery commits them.
    repository
      .loadDay(date, { from: week[0]!, to: week[6]! })
      .then(day => {
        if (current)
          setSettled({
            repository,
            date,
            state: { status: 'ready', day, date },
          });
      })
      .catch(() => {
        if (current)
          setSettled({ repository, date, state: { status: 'error' } });
      });
    return () => {
      current = false;
    };
  }, [repository, date, revision, attempt]);
  // Enqueue the first visible read before launch cleanup can take the same
  // writer. Neither effect waits for the other to finish.
  useEffect(() => {
    let current = true;
    recoverDietOnce(repository).then(() => {
      if (current) setRecovered(repository);
    });
    return () => {
      current = false;
    };
  }, [repository]);
  const retry = useCallback(() => {
    setSettled(undefined);
    setAttempt(value => value + 1);
  }, []);
  return { state, retry, recoverySettled: recovered === repository };
}
