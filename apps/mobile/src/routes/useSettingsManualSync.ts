import { useLayoutEffect, useRef, useState } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { createSettingsPermissionContinuation } from './settingsPermissionContinuation';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';

/** Both controllers retain their own outcomes. This screen only coordinates a
 * single explicit press and never schedules a sync from a lifecycle effect. */
export function useSettingsManualSync({
  calendar,
  canDispatch,
  canContinue,
  ownership,
  runHealth,
  recoverHealthStatus,
}: {
  readonly calendar: CalendarAutoSyncActions;
  readonly canDispatch: () => boolean;
  readonly canContinue: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly runHealth?: (
    onAuthorizationSettled: () => void,
    awaitPermissionDismissal: () => Promise<boolean>,
  ) => Promise<void>;
  readonly recoverHealthStatus?: () => void;
}) {
  const inFlight = useRef(false);
  const pending = useRef<
    ReturnType<typeof createSettingsPermissionContinuation> | undefined
  >(undefined);
  useLayoutEffect(() => () => pending.current?.dispose(), []);
  const [busy, setBusy] = useState(false);
  const [calendarBusy, setCalendarBusy] = useState(false);

  // Existing known denial is resolved through the iOS Settings link.
  // Serialize only interactive permission sheets, never the actual imports.
  const runCalendar =
    calendar.access === 'denied' ||
    calendar.access === 'restricted' ||
    calendar.access === 'writeOnly'
      ? undefined
      : (calendar.syncFromSettings ??
        (!calendar.loading && calendar.access === 'fullAccess'
          ? calendar.refresh
          : !calendar.loading && calendar.access === 'notDetermined'
            ? calendar.requestAccess
            : undefined));

  async function run() {
    if (
      !canDispatch() ||
      inFlight.current ||
      (!runHealth && !recoverHealthStatus && !runCalendar)
    )
      return;
    // Set the latch before invoking either owner, including same-frame taps.
    inFlight.current = true;
    setBusy(true);
    const jobs: Promise<unknown>[] = [];
    const continuation = createSettingsPermissionContinuation({
      ownership,
      canContinue,
    });
    pending.current = continuation;
    let authorized!: () => void;
    const healthAuthorization = new Promise<void>(resolve => {
      authorized = resolve;
    });
    const healthSettled = Promise.race([
      healthAuthorization,
      continuation.aborted,
    ]);
    if (runHealth) {
      jobs.push(
        Promise.resolve()
          .then(() => runHealth(authorized, continuation.ready))
          .catch(authorized),
      );
      // UI wait can finish before the native callback. Keep the explicit
      // permission transaction alive while a bounded dismissal is pending.
      jobs.push(healthSettled.then(continuation.ready));
    } else if (recoverHealthStatus)
      jobs.push(Promise.resolve().then(recoverHealthStatus));
    if (runCalendar) {
      setCalendarBusy(true);
      jobs.push(
        Promise.resolve()
          .then(async () => {
            if (runHealth && calendar.access !== 'fullAccess') {
              await healthSettled;
              if ((await continuation.ready()) && canContinue())
                await runCalendar(continuation);
            } else if (calendar.syncFromSettings || canContinue())
              await runCalendar(continuation);
          })
          .finally(() => setCalendarBusy(false)),
      );
    }
    try {
      await Promise.allSettled(jobs);
    } finally {
      continuation.dispose();
      if (pending.current === continuation) pending.current = undefined;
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
