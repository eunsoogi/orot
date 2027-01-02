import { useContext, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  RootTabPresentationAction,
  rootVisitActionCurrent,
} from '../routes/RetainedRootTabPresentation';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { DietRouteActions } from './dietRouteActions';
import { waitForAlbumSignal } from './albumImportOperation';

/** A phase-free check that the press still owns its screen, date and repository. */
type Owned = () => boolean;

const always: Owned = () => true;
const inBackground = () => AppState.currentState === 'background';
const outsideForeground = () =>
  inBackground() ||
  AppState.currentState === 'inactive' ||
  AppState.currentState === 'extension';

export type DietJobAccess = ReturnType<typeof useDietJobAccess>;

/**
 * Lets work that one press started outlast inactivity, backgrounding and a
 * lock. An interruption only makes it wait; it ends when its own visit ends:
 * another tab, screen or owner, or an unmount. Each render returns the access
 * of its own tab visit, so a job must keep the object from the render that was
 * pressed. `end` retires a job whose visit is over.
 */
export function useDietJobAccess(
  actions: DietRouteActions,
  end: () => void = () => {},
) {
  const authority = useContext(RootTabPresentationAction);
  const latest = useRef({ actions, authority });
  latest.current = { actions, authority };
  const witness =
    useRef<ReturnType<typeof createNativeProtectedDataWitness>>(null);
  const locked = useRef(false);
  const disposed = useRef(false);
  // `changes` counts every signal that can admit or end a waiting job.
  // `interruptions` counts only those that can break a step in progress.
  const changes = useRef(0);
  const interruptions = useRef(0);
  const waiting = useRef(new Set<() => void>());
  const notify = useRef(() => {
    changes.current++;
    const ready = [...waiting.current];
    waiting.current.clear();
    for (const wake of ready) wake();
  }).current;

  // The authority, the date and the owner all change through a commit.
  useEffect(() => notify());
  useEffect(() => {
    disposed.current = false;
    witness.current = createNativeProtectedDataWitness();
    const phase = subscribeToAppStateChanges(() => {
      if (inBackground()) interruptions.current++;
      notify();
    });
    const protection = witness.current?.subscribeToLoss(
      () => {
        locked.current = true;
        interruptions.current++;
        notify();
      },
      () => {
        locked.current = false;
        notify();
      },
    );
    const owner = actions.ownership?.subscribe(notify);
    return () => {
      disposed.current = true;
      phase.remove();
      protection?.();
      owner?.();
      notify();
    };
  }, [actions.ownership, notify]);

  const nextChange = (signal: AbortSignal) =>
    new Promise<void>(resolve => {
      const wake = () => {
        signal.removeEventListener('abort', wake);
        waiting.current.delete(wake);
        resolve();
      };
      signal.addEventListener('abort', wake, { once: true });
      waiting.current.add(wake);
    });

  const visitEnded = (owned: Owned) => {
    const { ownership } = latest.current.actions;
    return (
      authority?.presentationCurrent?.() === false ||
      (ownership?.isRouteActive?.() ?? ownership?.isCurrent()) === false ||
      !owned()
    );
  };

  /** Resolves true once `allowed` holds with readable files, false once the job is over. */
  const admit = async (
    signal: AbortSignal,
    allowed: () => boolean,
    owned: Owned,
  ) => {
    for (;;) {
      if (signal.aborted || disposed.current) return false;
      if (visitEnded(owned)) {
        end();
        return false;
      }
      const seen = changes.current;
      if (allowed()) {
        // Only a definite "no" waits. An unknown answer lets the step itself
        // report the failure, so the person gets a retry and not an endless wait.
        const available = await waitForAlbumSignal(
          Promise.resolve(witness.current?.readAvailability()),
          signal,
        );
        if (available === false) interruptions.current++;
        else if (changes.current === seen && !signal.aborted) return true;
      }
      if (changes.current === seen && !signal.aborted) await nextChange(signal);
    }
  };
  const canWork = () => !locked.current && !inBackground();
  const canAct = () =>
    !locked.current &&
    !outsideForeground() &&
    latest.current.actions.ownership?.isCurrent() !== false &&
    (!authority || rootVisitActionCurrent(authority, latest.current.authority));

  return {
    /** Runs one step and repeats it only when a background or lock broke it. */
    async run<T>(
      signal: AbortSignal,
      task: (interrupted: () => boolean) => Promise<T>,
      settled: (value: T) => boolean = () => true,
    ): Promise<T> {
      for (;;) {
        if (!(await admit(signal, canWork, always)))
          throw new Error('Cancelled');
        const before = interruptions.current;
        let finish: () => T;
        try {
          const value = await task(() => interruptions.current !== before);
          if (settled(value)) return value;
          finish = () => value;
        } catch (error) {
          finish = () => {
            throw error;
          };
        }
        // Files can become unreadable before the lock event arrives, so ask
        // again before deciding. A failure without an interruption is final.
        const admitted = await admit(signal, canWork, always);
        if (!admitted || interruptions.current === before) return finish();
      }
    },
    /** Checks only the existing visit ownership, independent of the app phase. */
    isOwned: (owned: Owned = always) => !disposed.current && !visitEnded(owned),
    /** Resolves true when the screen can act again, false when the visit ended. */
    ready: (signal: AbortSignal, owned: Owned = always) =>
      admit(signal, canAct, owned),
    /** Acts once with the actions the screen has at that moment. */
    async open(
      signal: AbortSignal,
      action: (actions: DietRouteActions) => void,
      owned: Owned = always,
    ) {
      while (await admit(signal, canAct, owned))
        // Native events only run between turns; this check and the action share one.
        if (canAct()) {
          action(latest.current.actions);
          return true;
        }
      return false;
    },
    /** Resolves when the visit ends or the caller no longer waits for it. */
    async untilEnded(signal: AbortSignal, owned: Owned) {
      while (!signal.aborted && !disposed.current && !visitEnded(owned))
        await nextChange(signal);
    },
    /** The data itself went away under this screen, unlike leaving the screen. */
    dataRevoked: () => latest.current.authority?.dataRevoked?.() === true,
  };
}
