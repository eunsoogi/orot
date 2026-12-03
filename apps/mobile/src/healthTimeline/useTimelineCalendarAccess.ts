import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { CalendarBridge } from '../calendar/types';
import {
  TimelineReadRetired,
  type readProtectedTimeline,
} from './timelineReadAccess';

type CalendarGrant = {
  readonly id: number;
  readonly bridge: CalendarBridge;
  readonly current: () => boolean;
};

/** Admission needs a fresh EventKit result for this foreground and route.
 * Schedule's retained snapshot can still describe an earlier permission. */
export function useTimelineCalendarAccess(
  active: boolean,
  bridge: CalendarBridge,
) {
  const [grant, setGrant] = useState<CalendarGrant | null>(null);
  const grantId = useRef(0);

  useLayoutEffect(() => {
    if (!active) return;
    let revision = 0;
    const retire = () => {
      revision++;
      setGrant(null);
    };
    const refresh = () => {
      retire();
      const request = revision;
      if (AppState.currentState !== 'active' || !bridge.listUpcomingEvents)
        return;
      bridge.listUpcomingEvents().then(
        result => {
          if (
            request === revision &&
            AppState.currentState === 'active' &&
            result.access === 'fullAccess'
          )
            setGrant({
              id: ++grantId.current,
              bridge,
              current: () =>
                request === revision && AppState.currentState === 'active',
            });
        },
        () => {
          // A failed recheck leaves linked records withheld.
        },
      );
    };
    const phase = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
      else retire();
    });
    const events = bridge.addEventStoreListener(refresh);
    refresh();
    return () => {
      revision++;
      phase.remove();
      events.remove();
      setGrant(null);
    };
  }, [active, bridge]);

  return active && grant?.bridge === bridge && grant.current() ? grant : null;
}

/** A queued tap or query may outlive the last committed React render. */
export function useCalendarCheckedTimelineReader(
  grant: CalendarGrant | null,
  read: typeof readProtectedTimeline,
): typeof readProtectedTimeline {
  return useMemo(() => {
    if (!grant) return read;
    const assertCurrent = () => {
      if (!grant.current()) throw new TimelineReadRetired();
    };
    return async (operation, session) => {
      assertCurrent();
      const result = await read(
        sql =>
          operation({
            execute(query, parameters) {
              assertCurrent();
              return sql.execute(query, parameters);
            },
          }),
        session,
      );
      assertCurrent();
      return result;
    };
  }, [grant, read]);
}
