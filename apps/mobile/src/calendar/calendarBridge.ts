import { NativeEventEmitter, NativeModules } from 'react-native';
import type { EmitterSubscription } from 'react-native';
import type {
  CalendarAccessState,
  EventKitCalendarBridge,
  CalendarEventLookup,
  UpcomingCalendarEvents,
  CalendarRangeBridge,
  CalendarRangeEvents,
  ScheduleCalendarRangeEvents,
} from './types';

interface NativeCalendarModule {
  areScheduleTimelineSourceReceiptsCurrent?: (
    sourceOwner: string,
    receipts: string[],
  ) => Promise<boolean>;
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
  nativeModule:
    NativeCalendarModule | undefined = NativeModules.EventKitCalendarModule,
): EventKitCalendarBridge & CalendarRangeBridge {
  const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;
  const reproveSchedule =
    nativeModule?.areScheduleTimelineSourceReceiptsCurrent;
  const listScheduleEventsInRange = nativeModule?.listScheduleEventsInRange;
  return {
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
      if (!emitter) return { remove: () => undefined };
      const subscription: EmitterSubscription = emitter.addListener(
        'eventStoreChanged',
        listener,
      );
      return subscription;
    },
  };
}

export const eventKitCalendarBridge: EventKitCalendarBridge &
  CalendarRangeBridge = createCalendarBridge();
