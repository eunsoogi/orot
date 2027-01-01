import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import type {
  DietDayOptions,
  DietDayState,
  SettledDietDay,
} from './dietDayState';
import { prepareDietDayOffer, takeDietDay } from './dietDayHandoff';
import type { DietRepository } from './dietRepository';
import { recoverDietFilesOnce } from './dietFileRecovery';
import { prepareDietDayPresentation } from './dietDayPresentation';
import { useRecentDietDays } from './useRecentDietDays';
import { weekOf } from './dietFormat';
import { recoverMealMenuRecognitionOnce } from './mealMenuRecognitionStore';

export type { DietDayState } from './dietDayState';
const loadingDay: DietDayState = { status: 'loading' };
const refusedDay: DietDayState = { status: 'error' };
const defaultSubscribe = () => () => {};
const defaultCurrent = () => true;

const recoveries = new WeakMap<
  DietRepository,
  { files: Promise<void>; all: Promise<void> }
>();

/** Committed metadata can load before either maintenance stage. Thumbnails
 * need file recovery only, before a staged copy can be called missing. */
function dietRecovery(repository: DietRepository) {
  let recovery = recoveries.get(repository);
  if (!recovery) {
    const files = recoverDietFilesOnce(repository).catch(() => undefined);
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
    protectReady = false,
    remember = false,
  }: DietDayOptions = {},
) {
  const recent = useRecentDietDays(repository, revision, remember);
  const [settled, setSettled] = useState<SettledDietDay>();
  const matching =
    settled?.repository === repository &&
    settled.date === date &&
    (!remember || settled.revision === revision)
      ? settled
      : undefined;
  // A cached date is a new presentation, unlike an already-committed view.
  const cached =
    matching || canPresent?.() === false ? undefined : recent?.get(date);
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
      : (cached ?? matching?.state ?? loadingDay);
  useLayoutEffect(() => {
    if (admission?.current()) matching?.admission?.didPresent();
    else if (admission) {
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
  }, [admission, admitted, matching]);
  // The committed receipt belongs to the screen. Superseding a read must
  // not withdraw it while the replacement is still pending.
  useLayoutEffect(() => () => admission?.end(), [admission]);
  useLayoutEffect(() => {
    if (
      matching?.revision === revision &&
      matching.state.status === 'ready' &&
      admission?.current() !== false
    )
      recent?.put(matching.state);
  }, [recent, matching, admission, revision]);
  const live = useRef(canPresent);
  live.current = canPresent;
  const [photosRecovered, setPhotosRecovered] = useState<DietRepository>();
  const [recovered, setRecovered] = useState<DietRepository>();
  const [attempt, setAttempt] = useState(0);
  const first = useRef(true);
  useLayoutEffect(() => {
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
      return;
    }
    const warmed = recent?.get(date);
    if (warmed && live.current?.() !== false) {
      const presentation = prepareDietDayPresentation().bind(warmed.day);
      setSettled({ repository, date, revision, state: warmed, presentation });
      return;
    }
    let source: ReturnType<typeof prepareDietDayOffer>;
    let presentation: ReturnType<typeof prepareDietDayPresentation> | undefined;
    const week = weekOf(date);
    const finish = () => {
      source?.end();
      presentation?.end();
    };
    const stop = pendingPresentationRead(
      async signal => {
        source =
          offer && prepareDietDayOffer(offer, repository, date, revision);
        presentation =
          protectReady || adopt || remember
            ? prepareDietDayPresentation()
            : undefined;
        signal.addEventListener('abort', finish, { once: true });
        const day = await repository.loadDay(date, {
          from: week[0]!,
          to: week[6]!,
        });
        if (signal.aborted) return;
        // The Today card and one-use offer share the same positive native sample.
        const availability = protectReady
          ? presentation?.confirmAvailable()
          : undefined;
        source?.publish(day, availability);
        const allowed =
          !availability || (await availability.catch(() => false));
        if (signal.aborted) return;
        if (!allowed) presentation?.end();
        const published = presentation?.bind(day);
        presentation = undefined;
        setSettled({
          repository,
          date,
          revision,
          state: { status: 'ready', day, date },
          presentation: published,
        });
      },
      () => {
        finish();
        setSettled({ repository, date, revision, state: refusedDay });
      },
    );
    return stop;
  }, [
    repository,
    date,
    revision,
    attempt,
    adopt,
    offer,
    protectReady,
    remember,
    recent,
  ]);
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
    recent?.drop(date);
    setSettled(undefined);
    setAttempt(value => value + 1);
  }, [recent, date]);
  return {
    state,
    recent,
    settledRevision:
      state.status === 'loading'
        ? undefined
        : cached
          ? revision
          : matching?.revision,
    dayCurrent: admission?.current ?? defaultCurrent,
    retry,
    photoRecoverySettled: photosRecovered === repository,
    recoverySettled: recovered === repository,
  };
}
