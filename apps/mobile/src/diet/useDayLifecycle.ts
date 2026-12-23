import { useEffect, useRef } from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { DietRouteActions } from './dietRouteActions';
import { useDayJobAccess } from './useDayJobAccess';

/**
 * Owns the abort controller, re-entry lock, and background/route-leave halt
 * lifecycle for inline day-photo classification on Diet home.
 */
export function useDayLifecycle(
  actions: DietRouteActions,
  active: () => boolean,
  onHalt: () => void,
) {
  const controller = useRef(new AbortController());
  const locked = useRef(false);
  const haltRef = useRef(onHalt);
  const activeRef = useRef(active);
  haltRef.current = onHalt;
  activeRef.current = active;
  const halt = useRef(() => {
    controller.current.abort();
    haltRef.current();
  }).current;
  const access = useDayJobAccess(actions, halt);
  const holdsPhotos = useRef(access.holdsPhotos).current;

  useEffect(() => {
    const sub = subscribeToAppStateChanges(state => {
      // A route exit owns disposal. Backgrounding only cancels work still
      // running, preserving consent, retry choices and staged photos. Copying
      // the found photos is not cancelled: it pauses and continues on return.
      if (state === 'background' && locked.current && !holdsPhotos())
        controller.current.abort();
    });
    const off = actions.ownership?.subscribe(() => {
      if (
        (actions.ownership?.isRouteActive?.() ?? activeRef.current()) === false
      )
        halt();
    });
    return () => {
      controller.current.abort();
      sub.remove();
      off?.();
    };
  }, [actions.ownership, halt, holdsPhotos]);

  async function withJob(
    work: (job: AbortController) => Promise<void>,
    onError: (job: AbortController) => void,
  ) {
    if (locked.current || !activeRef.current()) return;
    locked.current = true;
    controller.current.abort();
    const job = new AbortController();
    controller.current = job;
    try {
      await work(job);
    } catch {
      if (activeRef.current()) onError(job);
    } finally {
      locked.current = false;
    }
  }

  return { controller, locked, withJob, access };
}
