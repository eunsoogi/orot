import { useEffect, useState } from 'react';
import type { CalendarAutoSyncState } from '../calendar/calendarAutoSyncState';
import { medicalAppointmentCopy as copy } from './copy.ko';

/**
 * Calendar availability for the classification screen. Shared sync state is
 * the source of truth, but a run's own re-read can see lost access before the
 * shared view refreshes. That run-local observation counts as revoked access
 * immediately, so the screen retires results and offers Settings, until the
 * shared sync state settles again.
 */
export function useCalendarRunAvailability(
  calendarSync: CalendarAutoSyncState,
) {
  const [accessLostInRun, setAccessLostInRun] = useState(false);
  useEffect(() => {
    setAccessLostInRun(false);
  }, [calendarSync.access, calendarSync.updatedAt]);
  const revoked =
    accessLostInRun ||
    calendarSync.access === 'denied' ||
    calendarSync.access === 'restricted' ||
    calendarSync.access === 'writeOnly';
  const accessMissing =
    accessLostInRun ||
    (!calendarSync.loading && calendarSync.access !== 'fullAccess');
  return {
    revoked,
    unavailable:
      accessLostInRun ||
      (!calendarSync.loading &&
        (calendarSync.error || calendarSync.access !== 'fullAccess')),
    unavailableMessage: calendarSync.error
      ? copy.calendarSyncError
      : accessMissing
        ? copy.permissionUnavailable
        : '',
    markAccessLost: () => setAccessLostInRun(true),
  };
}
