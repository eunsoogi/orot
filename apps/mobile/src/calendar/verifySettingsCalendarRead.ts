import type { SettingsCalendarAuthority } from './settingsCalendarSync';
import {
  withheldCalendarState,
  type CalendarAutoSyncState,
} from './calendarAutoSyncState';
import type { CalendarBridge, UpcomingCalendarEvents } from './types';

/** Native snapshots capture their source just before listing occurrences.
 * EventKit notices have no origin, so only a fresh source comparison can
 * admit the first result without querying again. Replay at most once. */
export async function verifySettingsCalendarRead(
  bridge: CalendarBridge,
  window: { from: string; to: string },
  settings?: SettingsCalendarAuthority,
): Promise<UpcomingCalendarEvents | null> {
  const readSource = settings && bridge.readEventSourceState;
  const authorized = async () =>
    !settings ||
    (settings.isCurrent() && (await settings.ready()) && settings.isCurrent());
  for (let attempt = 0; attempt < 2; attempt++) {
    if (settings?.isCurrent() === false) return null;
    const query = bridge.listScheduleUpcomingEvents
      ? bridge.listScheduleUpcomingEvents(window.from, window.to)
      : bridge.listUpcomingEvents!();
    const result = settings
      ? await query.catch(error => {
          if (!settings.isCurrent()) return null;
          throw error;
        })
      : await query;
    if (!result || (settings && !(await authorized()))) return null;
    if (!readSource || result.access !== 'fullAccess') return result;
    const latest = await readSource().catch(() => null);
    if (!(await authorized())) return null;
    if (!latest) return null;
    if (latest.access !== 'fullAccess')
      return { access: latest.access, events: [], sourceState: latest };
    const receipt = result.sourceState;
    if (!receipt || receipt.access !== 'fullAccess') return null;
    if (receipt.generation === latest.generation) return result;
  }
  return null;
}

/** A retired Settings press cannot retry. A same-route active cleanup can
 * report retryability, and must clear stored events if access was revoked. */
export async function finishInterruptedSettingsRead(
  bridge: CalendarBridge,
  settings: SettingsCalendarAuthority,
  snapshot: () => CalendarAutoSyncState,
  current: () => boolean,
  commit: (state: CalendarAutoSyncState) => void,
) {
  const canReport = () => current() && settings.canReportInterruption?.();
  if (canReport()) {
    const source = await bridge.readEventSourceState?.().catch(() => null);
    if (canReport()) {
      const next =
        source !== undefined && source?.access !== 'fullAccess'
          ? withheldCalendarState(snapshot(), source?.access ?? null)
          : { ...snapshot(), loading: false, error: true };
      commit(next);
      return;
    }
  }
  if (current()) commit({ ...snapshot(), loading: false });
}
