import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { DietSession } from './dietSession';
import {
  prepareDietDayOffer,
  takeDietDay,
  type DietDayAdmission,
} from './dietDayHandoff';
import type { DietDay, DietRepository } from './dietRepository';
import {
  prepareDietDayPresentation,
  type DietDayPresentation,
} from './dietDayPresentation';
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
const refusedDay: DietDayState = { status: 'error' };
const defaultSubscribe = () => () => {};
const defaultCurrent = () => true;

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
  {
    offer,
    adopt,
    canPresent,
    visible = true,
    protectReady = false,
  }: {
    offer?: DietSession;
    adopt?: DietSession;
    canPresent?: () => boolean;
    visible?: boolean;
    protectReady?: boolean;
  } = {},
) {
  const [settled, setSettled] = useState<{
    repository: DietRepository;
    date: string;
    state: DietDayState;
    revision: number;
    admission?: DietDayAdmission;
    presentation?: DietDayPresentation;
  }>();
  const matching =
    settled?.repository === repository && settled.date === date
      ? settled
      : undefined;
  const admission = matching?.admission ?? matching?.presentation;
  const admitted = useSyncExternalStore(
    admission?.subscribe ?? defaultSubscribe,
    admission?.current ?? defaultCurrent,
    defaultCurrent,
  );
  // Verify at the render boundary too. A concurrent sibling layout can
  // retire this receipt after enqueue and before the next visible frame.
  const state =
    admission && !admitted
      ? refusedDay
      : admission && visible && canPresent?.() === false
        ? loadingDay
        : (matching?.state ?? loadingDay);
  useLayoutEffect(() => {
    if (admission && !admission.current()) {
      admission.end();
      setSettled(previous =>
        previous && (previous.admission ?? previous.presentation) === admission
          ? {
              repository: previous.repository,
              date: previous.date,
              state: refusedDay,
              revision: previous.revision,
            }
          : previous,
      );
    }
  }, [admission, admitted]);
  const live = useRef(canPresent);
  live.current = canPresent;
  const [photosRecovered, setPhotosRecovered] = useState<DietRepository>();
  const [recovered, setRecovered] = useState<DietRepository>();
  const [attempt, setAttempt] = useState(0);
  const first = useRef(true);
  useLayoutEffect(() => {
    let current = true;
    const received =
      first.current &&
      adopt &&
      live.current?.() === true &&
      takeDietDay(adopt, repository, date, revision);
    first.current = false;
    if (received) {
      setSettled({
        repository,
        date,
        state: { status: 'ready', day: received.day, date },
        revision,
        admission: received,
      });
      return received.end;
    }
    const source =
      offer && prepareDietDayOffer(offer, repository, date, revision);
    const presentation = protectReady
      ? prepareDietDayPresentation()
      : undefined;
    const week = weekOf(date);
    // All day queries exclude pending-deletion rows before recovery commits them.
    repository
      .loadDay(date, { from: week[0]!, to: week[6]! })
      .then(async day => {
        if (!current) return;
        // Today and the one-use offer share one native sample, not a second DB read.
        const availability = presentation?.confirmAvailable();
        source?.publish(day, availability);
        if (availability && !(await availability.catch(() => false)))
          presentation?.end();
        if (current)
          setSettled({
            repository,
            date,
            state: { status: 'ready', day, date },
            revision,
            presentation: presentation?.bind(day),
          });
      })
      .catch(() => {
        source?.end();
        presentation?.end();
        if (current)
          setSettled({
            repository,
            date,
            revision,
            state: { status: 'error' },
          });
      });
    return () => {
      current = false;
      source?.end();
      presentation?.end();
    };
  }, [repository, date, revision, attempt, adopt, offer, protectReady]);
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
    settledRevision:
      state.status === 'loading' ? undefined : matching?.revision,
    dayCurrent: admission?.current ?? defaultCurrent,
    retry,
    photoRecoverySettled: photosRecovered === repository,
    recoverySettled: recovered === repository,
  };
}
