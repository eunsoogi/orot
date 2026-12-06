import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { medicalAppointmentCopy as copy } from './copy.ko';
import type { ClassificationCalendarSync } from './medicalAppointmentClassificationScreenProps';
import type { ClassificationFailure } from './classificationFailure';

/**
 * Calendar availability for the classification screen. Shared sync state is
 * the source of truth, but a run's own re-read can see lost access or changed
 * events before the shared view refreshes. Those run-local observations apply
 * immediately and clear when the shared sync state settles again.
 *
 * Notice priority: access the run itself saw lost, then a shared read error,
 * then access missing from the shared view, then changed events. A known
 * permission loss is more specific than a read error and matches the Settings
 * action shown for both. Lost access retires the run; changed events wait for
 * a reload, which reuses the app's existing calendar refresh.
 */
export function useCalendarRunAvailability(
  calendarSync: ClassificationCalendarSync,
) {
  const [accessLostInRun, setAccessLostInRun] = useState(false);
  const [changedInRun, setChangedInRun] = useState(false);
  useEffect(() => {
    setAccessLostInRun(false);
    setChangedInRun(false);
  }, [calendarSync.access, calendarSync.updatedAt]);
  const refresh = calendarSync.refresh;
  // The shared refresh queues another read when one is running, so repeated
  // presses are dropped here until the pending reload settles.
  const reloading = useRef(false);
  const revoked =
    accessLostInRun ||
    calendarSync.access === 'denied' ||
    calendarSync.access === 'restricted' ||
    calendarSync.access === 'writeOnly';
  const accessMissing =
    accessLostInRun ||
    (!calendarSync.loading && calendarSync.access !== 'fullAccess');
  const unavailable =
    accessLostInRun ||
    (!calendarSync.loading &&
      (calendarSync.error || calendarSync.access !== 'fullAccess'));
  const reloadRequired = changedInRun && !unavailable;
  return {
    revoked,
    unavailable,
    reloadRequired,
    unavailableMessage: accessLostInRun
      ? copy.permissionUnavailable
      : calendarSync.error
        ? copy.calendarSyncError
        : accessMissing
          ? copy.permissionUnavailable
          : reloadRequired
            ? t('medicalAppointments.status.calendarChangedReload')
            : '',
    /**
     * Retires a run whose calendar recheck failed. Lost access shows the
     * Settings notice; changed events show the reload action when the app can
     * reload. Returns false when the caller should publish the run's own
     * outcome message instead (a failed read, or no reload available).
     */
    retireRun: (failure: ClassificationFailure | undefined) => {
      if (failure?.calendarCheck === 'access_lost') {
        setAccessLostInRun(true);
        return true;
      }
      if (failure?.calendarCheck !== 'changed' || !refresh) return false;
      setChangedInRun(true);
      return true;
    },
    reloadCalendar: refresh
      ? () => {
          if (reloading.current) return;
          reloading.current = true;
          // The sync owner settles its own failures into shared state.
          refresh()
            .catch(() => undefined)
            .finally(() => {
              reloading.current = false;
            });
        }
      : undefined,
  };
}
