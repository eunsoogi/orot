import { useEffect, useRef } from 'react';
import type { DietRouteActions } from './dietRouteActions';
import { useDietJobAccess } from './useDietJobAccess';

/**
 * Owns the abort controller, re-entry lock and route-leave halt for inline
 * day-photo classification on Diet home. An app switch or a lock is not an
 * exit: running steps wait through it with `access` and are never cancelled.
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
  const access = useDietJobAccess(actions, halt);

  useEffect(() => {
    const off = actions.ownership?.subscribe(() => {
      if (
        (actions.ownership?.isRouteActive?.() ?? activeRef.current()) === false
      )
        halt();
    });
    return () => {
      controller.current.abort();
      off?.();
    };
  }, [actions.ownership, halt]);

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

  return { controller, locked, withJob, access, halt };
}
