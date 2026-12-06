import type { CalendarBridge, CalendarEvent } from '../calendar/types';
import type { CalendarQueryCoverage } from '../calendar/types';
import { calendarEventsMatch } from './calendarEvidence';
import { exactKeys } from './calendarClassificationWitnesses';

/** The native query window that produced `events`, as reported by its coverage. */
export type CalendarSourceWindow = Pick<
  CalendarQueryCoverage,
  'fromInclusive' | 'toExclusive'
>;

export interface CalendarSnapshotProofInput {
  readonly bridge: CalendarBridge;
  readonly events: readonly CalendarEvent[];
  readonly signal: AbortSignal;
  readonly sourceWindow?: CalendarSourceWindow | null;
}

/**
 * Builds the freshness proof for one incremental run: each call re-reads the
 * live calendar and resolves only when every witnessed input event is still
 * present and unchanged. It resolves to undefined when access was lost, the
 * run was aborted, or the snapshot differs.
 */
export function createCalendarSnapshotProof(
  input: CalendarSnapshotProofInput,
  keys: ReturnType<typeof exactKeys>,
) {
  const sourceWindow = input.sourceWindow;
  const listSourceWindow = input.bridge.listScheduleUpcomingEvents;
  return async () => {
    // Re-read exactly the window the caller's events came from. The default
    // upcoming read starts at "now", so it omits events from earlier today
    // that a local-midnight window includes.
    const live =
      sourceWindow && listSourceWindow
        ? await listSourceWindow(
            sourceWindow.fromInclusive,
            sourceWindow.toExclusive,
          )
        : await input.bridge.listUpcomingEvents!();
    if (input.signal.aborted || live.access !== 'fullAccess') return;
    const liveKeys = exactKeys(live.events);
    const eventsByKey = new Map(
      live.events.flatMap((event, index) =>
        liveKeys[index] ? [[liveKeys[index]!.occurrence, event] as const] : [],
      ),
    );
    const complete = live.query?.complete === true && liveKeys.every(Boolean);
    // A complete snapshot additionally proves no addressable event appeared or disappeared.
    if (complete && keys.every(Boolean) && liveKeys.length !== keys.length)
      return;
    for (const [index, key] of keys.entries()) {
      if (!key) continue;
      const event = eventsByKey.get(key.occurrence);
      if (!event || !calendarEventsMatch(input.events[index]!, event)) return;
    }
    return { liveKeys, complete };
  };
}
