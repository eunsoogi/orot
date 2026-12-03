import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { CalendarBridge } from '../calendar/types';
import {
  TimelineReadRetired,
  type readProtectedTimeline,
} from './timelineReadAccess';

export type CalendarGrant = {
  readonly id: number;
  readonly bridge: CalendarBridge;
  readonly current: () => boolean;
};

type CalendarAccess =
  | { readonly status: 'checking' | 'restricted'; readonly grant: null }
  | { readonly status: 'allowed'; readonly grant: CalendarGrant };
const checking: CalendarAccess = { status: 'checking', grant: null };
const restricted: CalendarAccess = { status: 'restricted', grant: null };

/** Admission needs a fresh EventKit result for this foreground and route.
 * Schedule's retained snapshot can still describe an earlier permission. */
export function useTimelineCalendarAccess(
  active: boolean,
  bridge: CalendarBridge,
) {
  const [access, setAccess] = useState<CalendarAccess>(checking);
  const grantId = useRef(0);

  useLayoutEffect(() => {
    if (!active) return;
    let revision = 0;
    const retire = () => {
      revision++;
      setAccess(checking);
    };
    const refresh = () => {
      retire();
      const request = revision;
      if (!bridge.listUpcomingEvents) {
        setAccess(restricted);
        return;
      }
      if (AppState.currentState !== 'active') return;
      bridge.listUpcomingEvents().then(
        result => {
          if (request !== revision || AppState.currentState !== 'active')
            return;
          setAccess(
            result.access === 'fullAccess'
              ? {
                  status: 'allowed',
                  grant: {
                    id: ++grantId.current,
                    bridge,
                    current: () =>
                      request === revision &&
                      AppState.currentState === 'active',
                  },
                }
              : restricted,
          );
        },
        () => {
          if (request === revision) setAccess(restricted);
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
      setAccess(checking);
    };
  }, [active, bridge]);

  if (!active) return checking;
  if (
    access.grant &&
    (access.grant.bridge !== bridge || !access.grant.current())
  )
    return checking;
  return access;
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
