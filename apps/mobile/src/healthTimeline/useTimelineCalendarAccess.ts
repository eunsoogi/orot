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
  readonly capture: () => () => boolean;
};
type CalendarAccess =
  | { readonly status: 'checking' | 'restricted'; readonly grant: null }
  | { readonly status: 'allowed'; readonly grant: CalendarGrant };
const checking: CalendarAccess = { status: 'checking', grant: null };
const restricted: CalendarAccess = { status: 'restricted', grant: null };

/** A settled Calendar view survives tab moves and app returns with no new
 * EventKit lookup. Only a real EventKit change probes again; a lookup that
 * could not start while away runs once on the next focused, active return. */
export function useTimelineCalendarAccess(
  active: boolean,
  bridge: CalendarBridge,
) {
  const [access, setAccess] = useState<CalendarAccess>(checking);
  const [ready, setReady] = useState(false);
  const grantId = useRef(0);

  const focused = useRef(active);
  focused.current = active;
  const reconcile = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    let revision = 0;
    let admitted = -1;
    let issued = -1;
    let displayed: CalendarAccess = checking;
    let generation: string | undefined;
    let invalidated = false;
    const current = () =>
      admitted === revision &&
      focused.current &&
      AppState.currentState === 'active';
    const publish = (next: CalendarAccess) => {
      displayed = next;
      setAccess(next);
    };
    const retire = () => {
      revision++;
      setReady(false);
    };
    const refresh = () => {
      retire();
      probe();
    };
    const probe = () => {
      const request = revision;
      if (!focused.current || AppState.currentState !== 'active') return;
      issued = request;
      const lookup = async () => {
        if (bridge.readEventSourceState) return bridge.readEventSourceState();
        const result = await bridge.listUpcomingEvents?.();
        return {
          access: result?.access ?? 'restricted',
          generation: result?.sourceState?.generation,
        };
      };
      lookup().then(
        result => {
          if (request !== revision) return;
          if (AppState.currentState !== 'active') {
            // Not delivered while away; the next return still owes this lookup.
            issued = -1;
            return;
          }
          if (result.access !== 'fullAccess') {
            publish(restricted);
          } else if (
            !displayed.grant ||
            invalidated ||
            generation !== result.generation
          ) {
            const id = ++grantId.current;
            const owns = () => displayed.grant?.id === id && current();
            publish({
              status: 'allowed',
              grant: {
                id,
                bridge,
                current: owns,
                capture() {
                  const at = revision;
                  return () => at === revision && owns();
                },
              },
            });
          }
          generation = result.generation;
          invalidated = false;
          admitted = request;
          setReady(true);
        },
        () => {
          if (request !== revision) return;
          if (!displayed.grant || invalidated) {
            publish(restricted);
            setReady(true);
          }
          // An inconclusive probe can retain settled rows but cannot open them.
        },
      );
    };
    // Only a lookup still owed for this revision runs on return.
    const owed = () => {
      if (admitted !== revision && issued !== revision) probe();
    };
    const phase = AppState.addEventListener('change', state => {
      if (state === 'active') owed();
    });
    const events = bridge.addEventStoreListener(() => {
      invalidated = true;
      publish(checking);
      refresh();
    });
    reconcile.current = owed;
    return () => {
      reconcile.current = undefined;
      revision++;
      phase.remove();
      events.remove();
      setAccess(checking);
      setReady(false);
    };
  }, [bridge]);
  useLayoutEffect(() => reconcile.current?.(), [active, bridge]);

  if (access.grant && access.grant.bridge !== bridge)
    return { ...checking, ready: false };
  return { ...access, ready };
}

/** A queued tap or query may outlive the last committed React render. */
export function useCalendarCheckedTimelineReader(
  grant: CalendarGrant | null,
  read: typeof readProtectedTimeline,
): typeof readProtectedTimeline {
  return useMemo(() => {
    if (!grant) return read;
    return async (operation, session) => {
      const current = grant.capture();
      const assertCurrent = () => {
        if (!current()) throw new TimelineReadRetired();
      };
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
