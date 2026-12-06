import type { CalendarBridge, CalendarEvent } from '../calendar/types';
import type { CalendarQueryCoverage } from '../calendar/types';
import { calendarEventsMatch } from './calendarEvidence';
import { exactKeys } from './calendarClassificationWitnesses';
import type { CalendarCheckFailure } from './classificationFailure';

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

export type CalendarSnapshotProof =
  | {
      readonly status: 'current';
      readonly liveKeys: ReturnType<typeof exactKeys>;
      readonly complete: boolean;
    }
  | { readonly status: 'cancelled' }
  | { readonly status: CalendarCheckFailure };

/**
 * Builds the freshness proof for one incremental run: each call re-reads the
 * live calendar and reports `current` only when every witnessed input event is
 * still present and unchanged. Otherwise it names why, so the caller can ask
 * for a reload (`changed`), Settings (`access_lost`) or a retry (`read_failed`).
 */
export function createCalendarSnapshotProof(
  input: CalendarSnapshotProofInput,
  keys: ReturnType<typeof exactKeys>,
) {
  const sourceWindow = input.sourceWindow;
  const listSourceWindow = input.bridge.listScheduleUpcomingEvents;
  return async (): Promise<CalendarSnapshotProof> => {
    let live: Awaited<
      ReturnType<CalendarBridge['requestAccessAndListUpcomingEvents']>
    >;
    try {
      // Re-read exactly the window the caller's events came from. The default
      // upcoming read starts at "now", so it omits events from earlier today
      // that a local-midnight window includes.
      live =
        sourceWindow && listSourceWindow
          ? await listSourceWindow(
              sourceWindow.fromInclusive,
              sourceWindow.toExclusive,
            )
          : await input.bridge.listUpcomingEvents!();
    } catch {
      // Native errors carry no user-facing detail; the read can be retried.
      return { status: input.signal.aborted ? 'cancelled' : 'read_failed' };
    }
    if (input.signal.aborted) return { status: 'cancelled' };
    if (live.access !== 'fullAccess') return { status: 'access_lost' };
    const liveKeys = exactKeys(live.events);
    const eventsByKey = new Map(
      live.events.flatMap((event, index) =>
        liveKeys[index] ? [[liveKeys[index]!.occurrence, event] as const] : [],
      ),
    );
    const complete = live.query?.complete === true && liveKeys.every(Boolean);
    // A complete snapshot additionally proves no addressable event appeared or disappeared.
    if (complete && keys.every(Boolean) && liveKeys.length !== keys.length)
      return { status: 'changed' };
    for (const [index, key] of keys.entries()) {
      if (!key) continue;
      const event = eventsByKey.get(key.occurrence);
      if (!event || !calendarEventsMatch(input.events[index]!, event))
        return { status: 'changed' };
    }
    return { status: 'current', liveKeys, complete };
  };
}
