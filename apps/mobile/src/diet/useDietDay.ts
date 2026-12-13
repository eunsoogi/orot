import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { DietSession } from './dietSession';
import { prepareDietDayOffer, takeDietDay } from './dietDayHandoff';
import type { DietDay, DietRepository } from './dietRepository';
import { weekOf } from './dietFormat';
import { recoverMealMenuRecognitionOnce } from './mealMenuRecognitionStore';

export type DietDayState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready';
      readonly day: DietDay;
      readonly date: string;
    };

const loadingDay: DietDayState = { status: 'loading' };

const recoveries = new WeakMap<
  DietRepository,
  {
    files: Promise<void>;
    all: Promise<void>;
  }
>();

/** Committed metadata can load before either maintenance stage. Thumbnails
 * need file recovery only, before a staged copy can be called missing. */
function dietRecovery(repository: DietRepository) {
  let recovery = recoveries.get(repository);
  if (!recovery) {
    const files = repository
      .recover(new Date().toISOString())
      .catch(() => undefined);
    const all = files.then(() => recoverMealMenuRecognitionOnce());
    recovery = { files, all };
    recoveries.set(repository, recovery);
  }
  return recovery;
}

/** Creation and recognition keep their full recovery fence so new work is
 * not mistaken for an orphan or for an interrupted recognition from launch. */
export function recoverDietOnce(repository: DietRepository): Promise<void> {
  return dietRecovery(repository).all;
}

/** Loads one day's meals and the week's record dots; reloads after every session write. */
export function useDietDay(
  repository: DietRepository,
  date: string,
  revision: number,
  { offer, adopt }: { offer?: DietSession; adopt?: DietSession } = {},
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
  const [photosRecovered, setPhotosRecovered] = useState<DietRepository>();
  const [recovered, setRecovered] = useState<DietRepository>();
  const [attempt, setAttempt] = useState(0);
  const first = useRef(true);
  useLayoutEffect(() => {
    let current = true;
    const day =
      first.current && adopt && takeDietDay(adopt, repository, date, revision);
    first.current = false;
    if (day) {
      setSettled({
        repository,
        date,
        state: { status: 'ready', day, date },
      });
      return;
    }
    const source =
      offer && prepareDietDayOffer(offer, repository, date, revision);
    const week = weekOf(date);
    // All day queries exclude pending-deletion rows before recovery commits them.
    repository
      .loadDay(date, { from: week[0]!, to: week[6]! })
      .then(day => {
        if (current) source?.publish(day);
        if (current)
          setSettled({
            repository,
            date,
            state: { status: 'ready', day, date },
          });
      })
      .catch(() => {
        source?.end();
        if (current)
          setSettled({ repository, date, state: { status: 'error' } });
      });
    return () => {
      current = false;
      source?.end();
    };
  }, [repository, date, revision, attempt, adopt, offer]);
  // Enqueue the first visible read before launch cleanup can take the same
  // writer. Neither effect waits for the other to finish.
  useEffect(() => {
    let current = true;
    const recovery = dietRecovery(repository);
    recovery.files.then(() => {
      if (current) setPhotosRecovered(repository);
    });
    recovery.all.then(() => {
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
  return {
    state,
    retry,
    photoRecoverySettled: photosRecovered === repository,
    recoverySettled: recovered === repository,
  };
}
