import { useLayoutEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { ConversationExecutionAdapter } from '../ragConversation/conversationExecutionLease';
import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';

export type ScheduleTimelineProtection = Pick<
  ConversationExecutionAdapter,
  'bridgeAvailable' | 'protectedDataAvailable' | 'subscribe'
>;

/** Protected-data loss/route retirement clears old closures synchronously.
 * Reopening requires a new positive native sample, not the old result or an unlock event alone. */
export function useScheduleTimelineProtectedScope(
  route: ScheduleTimelineSourceLease | null,
  injected?: ScheduleTimelineProtection | null,
) {
  const native = useMemo(
    () => (injected === undefined ? conversationExecutionNative() : injected),
    [injected],
  );
  const [record, setRecord] = useState<{
    route: ScheduleTimelineSourceLease;
    native: ScheduleTimelineProtection;
    lease: ScheduleTimelineSourceLease;
  } | null>(null);
  useLayoutEffect(() => {
    if (!route || !native?.bridgeAvailable) return;
    let alive = true;
    let epoch = 0;
    let subscribed = false;
    let attempted = false;
    let confirmed = false;
    let locked = false;
    const allowed = () => alive && !locked && route.current();
    let retireCurrent: () => void = () => undefined;
    const retire = () => {
      epoch += 1;
      attempted = false;
      confirmed = false;
      retireCurrent();
    };
    const probe = async (exact: number) => {
      try {
        const available = await native.protectedDataAvailable();
        if (epoch !== exact || !allowed() || AppState.currentState !== 'active')
          return;
        if (available !== true) {
          // A later verified unlock event or a new focus epoch may try again.
          if (available === false) locked = true;
          reconcile();
          return;
        }
        confirmed = true;
        const listeners = new Set<() => void>();
        let current = true;
        retireCurrent = () => {
          if (!current) return;
          current = false;
          for (const notify of listeners) notify();
        };
        setRecord({
          route,
          native,
          lease: {
            current: () => current && allowed(),
            subscribe(notify) {
              listeners.add(notify);
              return () => {
                listeners.delete(notify);
              };
            },
          },
        });
      } catch {
        // Missing/failed native protection never grants a route lease.
      }
    };
    function reconcile() {
      if (!subscribed) return;
      if (!allowed()) {
        if (attempted || confirmed) retire();
        return;
      }
      if (AppState.currentState !== 'active') {
        // The last positive settled lease may park; a pending read may not.
        if (attempted && !confirmed) retire();
        return;
      }
      if (attempted) return;
      attempted = true;
      probe(epoch).catch(() => undefined);
    }
    // A Schedule scene can attach during navigation while its immutable route
    // owner is still false. Subscribe first, then reconcile the exact readiness.
    const nativeCleanup = native.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      locked = !event.available;
      reconcile();
    });
    const phase = AppState.addEventListener('change', reconcile);
    const routeCleanup = route.subscribe(reconcile);
    subscribed = true;
    reconcile();
    return () => {
      alive = false;
      retire();
      routeCleanup();
      phase.remove();
      nativeCleanup();
    };
  }, [native, route]);
  return record?.route === route &&
    record.native === native &&
    record.lease.current()
    ? record.lease
    : null;
}
