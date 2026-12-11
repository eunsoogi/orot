import { calendarEventsEqual } from './calendarSnapshot';
import type { ScheduleUpcomingAuthority } from './scheduleUpcomingAuthority';
import type {
  CalendarAccessState,
  CalendarBridge,
  CalendarEvent,
  CalendarQueryCoverage,
  UpcomingCalendarEvents,
} from './types';

export interface CalendarAutoSyncState {
  readonly access: CalendarAccessState | null;
  readonly events: readonly CalendarEvent[];
  readonly query: CalendarQueryCoverage | null;
  readonly loading: boolean;
  readonly error: boolean;
  readonly updatedAt: string | null;
  /** Window start the last read requested, fixed when the read began. */
  readonly requestedFrom?: string;
  readonly timelineAuthority?: ScheduleUpcomingAuthority;
}

export const emptyCalendarAutoSyncState: CalendarAutoSyncState = {
  access: null,
  events: [],
  query: null,
  loading: false,
  error: false,
  updatedAt: null,
};

/** Full local days include the anniversary even when returning later today. */
export function scheduleUpcomingWindow(now: Date) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const anniversary = Math.min(day, new Date(year + 1, month + 1, 0).getDate());
  return {
    from: new Date(year, month, day).toISOString(),
    to: new Date(year + 1, month, anniversary + 1).toISOString(),
  };
}

/** A settled full-access view needs no bridge read on return unless the
 * local day moved its window or the earlier read really failed. Store edits
 * arrive through the EventKit change listener instead. */
export function calendarWindowStaleOnReturn(
  snapshot: CalendarAutoSyncState,
  bridge: CalendarBridge,
): boolean {
  const query = snapshot.query;
  const window = scheduleUpcomingWindow(new Date());
  const windowChanged = bridge.listScheduleUpcomingEvents
    ? !query ||
      Date.parse(query.fromInclusive) !== Date.parse(window.from) ||
      Date.parse(query.toExclusive) !== Date.parse(window.to)
    : // Without range metadata, the local day the last read began (not when
      // it completed) decides whether the window moved past midnight.
      new Date(
        snapshot.requestedFrom ??
          query?.fromInclusive ??
          snapshot.updatedAt ??
          0,
      ).toDateString() !== new Date(window.from).toDateString();
  return (
    windowChanged ||
    snapshot.error ||
    !snapshot.timelineAuthority?.getSnapshot()
  );
}

export function settledCalendarState(
  snapshot: CalendarAutoSyncState,
  result: UpcomingCalendarEvents,
  requestedFrom?: string,
): CalendarAutoSyncState {
  return {
    ...snapshot,
    ...(requestedFrom ? { requestedFrom } : {}),
    access: result.access,
    events: result.access === 'fullAccess' ? result.events : [],
    query: result.access === 'fullAccess' ? (result.query ?? null) : null,
    loading: false,
    error: false,
    updatedAt: result.access === 'fullAccess' ? new Date().toISOString() : null,
  };
}

export function withheldCalendarState(
  snapshot: CalendarAutoSyncState,
  access: CalendarAccessState | null,
): CalendarAutoSyncState {
  return {
    ...snapshot,
    access,
    events: [],
    query: null,
    loading: false,
    updatedAt: null,
    error: access === null,
  };
}

export function sameCalendarEvents(
  previous: readonly CalendarEvent[],
  current: readonly CalendarEvent[],
): boolean {
  return (
    previous.length === current.length &&
    previous.every((event, index) => calendarEventsEqual(event, current[index]))
  );
}

export function requestedCalendarAccessState(
  snapshot: CalendarAutoSyncState,
  access: CalendarAccessState,
): CalendarAutoSyncState {
  return {
    ...snapshot,
    access,
    events: access === 'fullAccess' ? snapshot.events : [],
    query: access === 'fullAccess' ? snapshot.query : null,
    updatedAt: access === 'fullAccess' ? snapshot.updatedAt : null,
    error: false,
  };
}
