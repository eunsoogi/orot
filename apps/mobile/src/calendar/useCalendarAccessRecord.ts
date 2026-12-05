import { useEffect } from 'react';
import { recordCalendarAccess } from '../storage/calendarAccessRecord';
import { openLocalAgentMemoryDatabase } from '../storage/secureDatabase';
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
