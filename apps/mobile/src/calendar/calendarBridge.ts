import { NativeEventEmitter } from 'react-native';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { optionalEventKitCalendarModule } from './calendarNativeModule';
import { switchableCalendarModule } from './switchableCalendarModule';
import type {
  CalendarAccessState,
  CalendarBridge,
  CalendarSourceState,
  EventKitCalendarBridge,
  CalendarEventLookup,
  UpcomingCalendarEvents,
  CalendarRangeBridge,
  CalendarRangeEvents,
  ScheduleCalendarRangeEvents,
} from './types';

export interface NativeCalendarModule {
  readEventSourceState?: () => Promise<CalendarSourceState>;
  areScheduleTimelineSourceReceiptsCurrent?: (
    sourceOwner: string,
    receipts: string[],
  ) => Promise<boolean | 'denied'>;
  listScheduleEventsInRange?: (
    fromInclusive: string,
    toExclusive: string,
    sourceOwner: string,
  ) => Promise<ScheduleCalendarRangeEvents>;
  listEventsInRange?: (
    fromInclusive: string,
    toExclusive: string,
  ) => Promise<CalendarRangeEvents>;
  requestEventAccess(): Promise<CalendarAccessState>;
  listUpcomingEvents(): Promise<UpcomingCalendarEvents>;
  listScheduleUpcomingEvents?: CalendarBridge['listScheduleUpcomingEvents'];
  requestAccessAndListUpcomingEvents(): Promise<UpcomingCalendarEvents>;
  findEvent(
    calendarEventIdentifier: string,
    occurrenceDate: string | null,
    floatingOccurrenceAt: string | null,
  ): Promise<CalendarEventLookup>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

function unavailable<T>(): Promise<T> {
  // Keep the bridge fallback independent of the underlying calendar framework name.
  return Promise.reject(new Error('Calendar access is unavailable.'));
}

export function createCalendarBridge(
  nativeModule: NativeCalendarModule | undefined = switchableCalendarModule(
    optionalEventKitCalendarModule<NativeCalendarModule>(),
  ),
): EventKitCalendarBridge & CalendarRangeBridge {
  const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;
  const reproveSchedule =
    nativeModule?.areScheduleTimelineSourceReceiptsCurrent;
  const listScheduleEventsInRange = nativeModule?.listScheduleEventsInRange;
  const readEventSourceState = nativeModule?.readEventSourceState;
  const listScheduleUpcomingEvents = nativeModule?.listScheduleUpcomingEvents;
  return {
    ...(typeof listScheduleUpcomingEvents === 'function'
      ? {
          listScheduleUpcomingEvents: (from: string, to: string) =>
            listScheduleUpcomingEvents.call(nativeModule, from, to),
        }
      : {}),
    ...(typeof readEventSourceState === 'function'
      ? { readEventSourceState: () => readEventSourceState.call(nativeModule) }
      : {}),
    ...(typeof reproveSchedule === 'function'
      ? {
          areScheduleTimelineSourceReceiptsCurrent: (
            owner: string,
            receipts: string[],
          ) => reproveSchedule.call(nativeModule, owner, receipts),
        }
      : {}),
    ...(typeof listScheduleEventsInRange === 'function'
      ? {
          listScheduleEventsInRange: (
            from: string,
            to: string,
            sourceOwner: string,
          ) =>
            listScheduleEventsInRange.call(nativeModule, from, to, sourceOwner),
        }
      : {}),
    listEventsInRange: (fromInclusive, toExclusive) =>
      nativeModule?.listEventsInRange
        ? nativeModule.listEventsInRange(fromInclusive, toExclusive)
        : unavailable(),
    requestEventAccess: () =>
      nativeModule ? nativeModule.requestEventAccess() : unavailable(),
    listUpcomingEvents: () =>
      nativeModule ? nativeModule.listUpcomingEvents() : unavailable(),
    requestAccessAndListUpcomingEvents: () =>
      nativeModule
        ? nativeModule.requestAccessAndListUpcomingEvents()
        : unavailable(),
    findEvent: (identifier, occurrenceDate, floatingOccurrenceAt) =>
      nativeModule
        ? nativeModule.findEvent(
            identifier,
            occurrenceDate,
            floatingOccurrenceAt,
          )
        : unavailable(),
    addEventStoreListener(listener) {
      // Deleting all data turns the import off, which changes every read.
      const stopClear = subscribeLocalDataClear(listener);
      const subscription = emitter?.addListener('eventStoreChanged', listener);
      return {
        remove() {
          stopClear();
          subscription?.remove();
        },
      };
    },
  };
}

export const eventKitCalendarBridge: EventKitCalendarBridge &
  CalendarRangeBridge = createCalendarBridge();
