import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { storeCalendarAccess } from '../storage/calendarAccessRecord';
import type { CalendarAccessState, CalendarBridge } from './types';

// Writes are queued in order and never delay the next observation.
let queue: Promise<void> = Promise.resolve();
const store = (access: CalendarAccessState) => {
  queue = queue.then(() => write(access));
};

async function write(access: CalendarAccessState) {
  try {
    // Loaded lazily, like other app entry storage, so the native database
    // module is only required once runtime work runs.
    const { openLocalAgentMemoryDatabase } =
      require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
    await storeCalendarAccess(await openLocalAgentMemoryDatabase(), access);
  } catch {
    // A locked or unavailable database keeps the last stored value.
  }
}

/** Records calendar access. The access the app-wide calendar sync owner
 * observes is stored, and every return to the foreground probes the access
 * status (never calendar events) and stores it. Saved calendar-built reports
 * never follow it: access governs only reading the Calendar again. */
export function useCalendarAccessRecord(
  access: CalendarAccessState | null,
  active: boolean,
  bridge?: Pick<CalendarBridge, 'readEventSourceState'>,
) {
  useEffect(() => {
    if (active && access !== null) store(access);
  }, [access, active]);
  const probe = useRef(bridge?.readEventSourceState);
  probe.current = bridge?.readEventSourceState;
  useEffect(() => {
    if (!active) return;
    let previous = AppState.currentState;
    let live = true;
    const subscription = subscribeToAppStateChanges(state => {
      const returned = previous !== 'active' && state === 'active';
      previous = state;
      const read = probe.current;
      if (!returned || !read) return;
      read().then(
        source => {
          if (live) store(source.access);
        },
        () => undefined,
      );
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [active]);
}
