import { useRef, useState } from 'react';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';

/** Both controllers retain their own outcomes. This screen only coordinates a
 * single explicit press and never schedules a sync from a lifecycle effect. */
export function useSettingsManualSync({
  calendar,
  runHealth,
  recoverHealthStatus,
}: {
  readonly calendar: CalendarAutoSyncActions;
  readonly runHealth?: () => Promise<void>;
  readonly recoverHealthStatus?: () => void;
}) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [calendarBusy, setCalendarBusy] = useState(false);

  // Existing known denial is resolved through the iOS Settings link.
  // The manual Health sync is query-only and never requests authorization,
  // so it can run independently of the one explicit Calendar prompt.
  const runCalendar = calendar.loading
    ? undefined
    : calendar.access === 'fullAccess'
      ? calendar.refresh
      : calendar.access === 'notDetermined'
        ? calendar.requestAccess
        : undefined;

  async function run() {
    if (
      inFlight.current ||
      (!runHealth && !recoverHealthStatus && !runCalendar)
    )
      return;
    // Set the latch before invoking either owner, including same-frame taps.
    inFlight.current = true;
    setBusy(true);
    const jobs: Promise<unknown>[] = [];
    const health = runHealth ?? recoverHealthStatus;
    if (health) jobs.push(Promise.resolve().then(health));
    if (runCalendar) {
      setCalendarBusy(true);
      jobs.push(
        Promise.resolve()
          .then(async () => {
            await runCalendar();
          })
          .finally(() => setCalendarBusy(false)),
      );
    }
    try {
      await Promise.allSettled(jobs);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return {
    run,
    busy,
    calendarBusy,
    disabled: !runHealth && !recoverHealthStatus && !runCalendar,
  };
}
