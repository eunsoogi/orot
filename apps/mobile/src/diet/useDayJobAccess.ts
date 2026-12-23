import { useContext, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  RootTabPresentationAction,
  rootVisitActionCurrent,
} from '../routes/RetainedRootTabPresentation';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { DietRouteActions } from './dietRouteActions';

export type DayJobAccess = {
  /** True while photos are prepared or wait to open; backgrounding then pauses instead of cancelling. */
  readonly holdsPhotos: () => boolean;
  readonly hold: (work: () => Promise<void>) => Promise<void>;
  readonly run: <T>(signal: AbortSignal, task: () => Promise<T>) => Promise<T>;
  readonly open: (
    signal: AbortSignal,
    action: (actions: DietRouteActions) => void,
  ) => Promise<void>;
};

const inBackground = () => AppState.currentState === 'background';
const outsideForeground = () =>
  inBackground() ||
  AppState.currentState === 'inactive' ||
  AppState.currentState === 'extension';

/**
 * Lets one press finish preparing photos across inactivity, backgrounding and a
 * lock. It waits for access instead of failing, then navigates with the actions
 * the screen has at that moment. Each render returns the access of its own tab
 * visit, so a job must keep the object from the render that was pressed: when
 * that visit is over, even if the same tab is back, `end` retires the job.
 */
export function useDayJobAccess(
  actions: DietRouteActions,
  end: () => void,
): DayJobAccess {
  const authority = useContext(RootTabPresentationAction);
  const latest = useRef({ actions, authority });
  latest.current = { actions, authority };
  const witness =
    useRef<ReturnType<typeof createNativeProtectedDataWitness>>(null);
  const locked = useRef(false);
  const holds = useRef(0);
  // `changes` counts every signal that can admit a waiting job. `interruptions`
  // counts only those that can break a photo copy already in progress.
  const changes = useRef(0);
  const interruptions = useRef(0);
  const waiting = useRef(new Set<() => void>());
  const notify = useRef(() => {
    changes.current++;
    const ready = [...waiting.current];
    waiting.current.clear();
    for (const wake of ready) wake();
  }).current;

  // A phase change replaces the root authority in a later commit.
  useEffect(() => notify(), [actions, authority, notify]);
  useEffect(() => {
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
      phase.remove();
      protection?.();
      owner?.();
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

  /** Resolves true once `allowed` holds with readable files, false once the job is over. */
  const admit = async (signal: AbortSignal, allowed: () => boolean) => {
    for (;;) {
      if (signal.aborted) return false;
      if (authority?.presentationCurrent?.() === false) {
        end();
        return false;
      }
      const seen = changes.current;
      if (allowed()) {
        // Only a definite "no" waits. An unknown answer lets the copy itself
        // report the failure, so the person gets a retry and not an endless wait.
        const available = await witness.current?.readAvailability();
        if (available === false) interruptions.current++;
        else if (changes.current === seen && !signal.aborted) return true;
      }
      if (changes.current === seen && !signal.aborted) await nextChange(signal);
    }
  };
  const canWork = () => !locked.current && !inBackground();
  const canOpen = () =>
    !locked.current &&
    !outsideForeground() &&
    latest.current.actions.ownership?.isCurrent() !== false &&
    (!authority || rootVisitActionCurrent(authority, latest.current.authority));

  return {
    holdsPhotos: () => holds.current > 0,
    async hold(work) {
      holds.current++;
      try {
        await work();
      } finally {
        holds.current--;
      }
    },
    async run(signal, task) {
      for (;;) {
        if (!(await admit(signal, canWork))) throw new Error('Cancelled');
        const before = interruptions.current;
        try {
          return await task();
        } catch (error) {
          // Files can become unreadable before the lock event arrives, so ask
          // again first. Repeat only an interrupted task, never a real failure.
          if (!(await admit(signal, canWork))) throw error;
          if (interruptions.current === before) throw error;
        }
      }
    },
    async open(signal, action) {
      while (await admit(signal, canOpen))
        // Native events can only run between turns; this check and the action share one.
        if (canOpen()) return action(latest.current.actions);
    },
  };
}
