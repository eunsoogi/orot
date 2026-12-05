import { useEffect } from 'react';
import { recordCalendarAccess } from '../storage/calendarAccessRecord';
import type { CalendarAccessState } from './types';

/** The app-wide calendar sync owner is the permission path: whatever access
 * it observes is stored so saved calendar-built reports follow it without
 * reading the calendar when they are shown. */
export function useCalendarAccessRecord(
  access: CalendarAccessState | null,
  active: boolean,
) {
  useEffect(() => {
    if (!active || access === null) return;
    let cancelled = false;
    (async () => {
      try {
        // Loaded lazily, like other app entry storage, so the native
        // database module is only required once runtime work runs.
        const { openLocalAgentMemoryDatabase } =
          require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
        const database = await openLocalAgentMemoryDatabase();
        if (!cancelled) await recordCalendarAccess(database, access);
      } catch {
        // A locked or unavailable database keeps the last stored value.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [access, active]);
}
