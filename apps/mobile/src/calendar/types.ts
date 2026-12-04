import type {
  CalendarAppointmentInput,
  CalendarClassificationWitness,
} from '@orot/storage';

export type CalendarEvent = CalendarAppointmentInput & {
  /** Native opaque witness: exact calendar/account and occurrence, plus classified input revision. */
  readonly classificationWitness?: CalendarClassificationWitness;
};

/** Calendar confirmation is a plan status, never evidence of attendance. */
export type CalendarRangeEvent = CalendarEvent & {
  calendarStatus?: 'none' | 'confirmed' | 'tentative' | 'canceled';
};

export type CalendarAccessState =
  'fullAccess' | 'writeOnly' | 'notDetermined' | 'denied' | 'restricted';

/** Native query covers starts in this interval, not the user's entire Calendar history. */
export interface CalendarQueryCoverage {
  readonly fromInclusive: string;
  readonly toExclusive: string;
  readonly horizonYears: 1;
  readonly resultLimit: null;
  readonly complete: boolean;
  readonly omittedEventCount: number;
}

/** Access and native change identity can be checked without reading event data. */
export interface CalendarSourceState {
  readonly access: CalendarAccessState;
  readonly generation: string;
}

export interface UpcomingCalendarEvents {
  readonly sourceState?: CalendarSourceState;
  access: CalendarAccessState;
  events: CalendarEvent[];
  /** Older injected adapters may omit coverage; absence never proves completeness. */
  query?: CalendarQueryCoverage;
}

export interface CalendarEventLookup {
  access: CalendarAccessState;
  event: CalendarEvent | null;
}

export interface CalendarBridge {
  readEventSourceState?: () => Promise<CalendarSourceState>;
  requestEventAccess?: () => Promise<CalendarAccessState>;
  listUpcomingEvents?: () => Promise<UpcomingCalendarEvents>;
  listScheduleUpcomingEvents?: (
    fromInclusive: string,
    toExclusive: string,
  ) => Promise<UpcomingCalendarEvents>;
  requestAccessAndListUpcomingEvents(): Promise<UpcomingCalendarEvents>;
  findEvent(
    calendarEventIdentifier: string,
    occurrenceDate: string | null,
    floatingOccurrenceAt: string | null,
  ): Promise<CalendarEventLookup>;
  addEventStoreListener(listener: () => void): { remove: () => void };
}

/** Required split consent/query surface for selected-provider imports. */
export interface EventKitImportBridge {
  requestEventAccess(): Promise<CalendarAccessState>;
  listUpcomingEvents(): Promise<UpcomingCalendarEvents>;
}

export type EventKitCalendarBridge = CalendarBridge & EventKitImportBridge;

/** Read-only live-calendar boundary; missing/incomplete coverage never means no events. */
export interface CalendarRangeEvents {
  access: CalendarAccessState;
  events: CalendarRangeEvent[];
  query?: Omit<CalendarQueryCoverage, 'horizonYears'>;
}

export interface ScheduleCalendarRangeEvents extends CalendarRangeEvents {
  readonly sourceReceipt?: string;
}

export interface CalendarRangeBridge {
  /** `'denied'` means Calendar access is no longer full; `false` means the
   * prepared receipts are stale while access remains. */
  readonly areScheduleTimelineSourceReceiptsCurrent?: (
    sourceOwner: string,
    receipts: string[],
  ) => Promise<boolean | 'denied'>;
  readonly listScheduleEventsInRange?: (
    fromInclusive: string,
    toExclusive: string,
    sourceOwner: string,
  ) => Promise<ScheduleCalendarRangeEvents>;
  listEventsInRange(
    fromInclusive: string,
    toExclusive: string,
  ): Promise<CalendarRangeEvents>;
  addEventStoreListener(listener: () => void): { remove(): void };
}
