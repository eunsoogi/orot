import type { CalendarAutoSyncController } from './calendarAutoSync';

export interface SettingsCalendarAuthority {
  readonly ready: () => Promise<boolean>;
  readonly isCurrent: () => boolean;
  readonly canReportInterruption?: () => boolean;
}

/** The pending Settings press owns authorizing and reading. A passive read
 * already underway may settle its access first; it does not swallow the tap. */
export function createSettingsCalendarSync(
  controller: CalendarAutoSyncController,
) {
  let pending: Promise<void> | undefined;

  async function run(authority: SettingsCalendarAuthority) {
    const initial = controller.getSnapshot();
    if (!(await authority.ready())) return;

    // A pending startup/EventKit read can prove access and data for this press
    // without a second fetch. A null snapshot without a read gets one attempt.
    const requireAccess = initial.loading || initial.access === null;
    if (requireAccess) {
      await controller.refreshForSettings();
      if (!(await authority.ready())) return;
    }

    const snapshot = controller.getSnapshot();
    if (snapshot.access === 'notDetermined')
      await controller.requestAccess(authority);
    else if (
      snapshot.access === 'fullAccess' &&
      (!requireAccess || snapshot.error)
    )
      await controller.refreshForSettings();
  }

  return (authority: SettingsCalendarAuthority) => {
    if (pending) return pending;
    pending = run(authority).finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
