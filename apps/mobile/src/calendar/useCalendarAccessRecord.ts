import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import {
  observeCalendarAccess,
  observeFirstCalendarAccess,
  storeCalendarAccess,
} from '../storage/calendarAccessRecord';
import type { CalendarAccessState, CalendarBridge } from './types';

// An observation hides or shows at once; its write is queued in order and
// never delays the next observation.
let queue: Promise<void> = Promise.resolve();
const store = (access: CalendarAccessState) => {
  observeCalendarAccess(access);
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

/** The permission path for saved calendar-built reports. The access the
 * app-wide calendar sync owner observes is stored, and every return to the
 * foreground probes the access status (never calendar events) and stores it,
 * whatever the date, so a withdrawal in Settings is applied on return. */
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
  // Not runtime work: the access status alone, at mount, so the first
  // At a Glance display reads with this launch's access.
  useEffect(() => {
    const read = probe.current;
    if (read) observeFirstCalendarAccess(async () => (await read()).access);
  }, []);
  useEffect(() => {
    if (!active) return;
    let previous = AppState.currentState;
    let live = true;
    const subscription = AppState.addEventListener('change', state => {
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
