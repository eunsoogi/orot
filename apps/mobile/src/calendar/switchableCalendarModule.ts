import {
  isCalendarImportOff,
  turnCalendarImportOn,
} from './calendarImportSwitch';
import type { NativeCalendarModule } from './calendarBridge';

const generation = 'import-off';
const access = 'notDetermined' as const;
const nothing = () => ({
  access,
  events: [],
  sourceState: { access, generation },
});

/** While the import is off, reads answer as before the person was first asked,
 * and nothing is read from the Calendar. Only a request for access turns the
 * import on; iOS answers it without asking again when it still has access. */
export function switchableCalendarModule(
  native: NativeCalendarModule | undefined,
): NativeCalendarModule | undefined {
  if (!native) return undefined;
  const unless =
    <A extends unknown[], R>(
      offValue: () => NoInfer<R>,
      read: (...args: A) => Promise<R>,
    ) =>
    async (...args: A): Promise<R> => {
      if (isCalendarImportOff()) return offValue();
      const value = await read.apply(native, args);
      // A read that was running when the import went off is not shown.
      return isCalendarImportOff() ? offValue() : value;
    };
  const requesting =
    <R>(request: () => Promise<R>) =>
    async () => {
      await turnCalendarImportOn();
      return request.call(native);
    };
  return {
    addListener: name => native.addListener(name),
    removeListeners: count => native.removeListeners(count),
    requestEventAccess: requesting(native.requestEventAccess),
    requestAccessAndListUpcomingEvents: requesting(
      native.requestAccessAndListUpcomingEvents,
    ),
    listUpcomingEvents: unless(nothing, native.listUpcomingEvents),
    findEvent: unless(() => ({ access, event: null }), native.findEvent),
    ...(native.readEventSourceState && {
      readEventSourceState: unless(
        () => ({ access, generation }),
        native.readEventSourceState,
      ),
    }),
    ...(native.areScheduleTimelineSourceReceiptsCurrent && {
      areScheduleTimelineSourceReceiptsCurrent: unless(
        () => 'denied' as const,
        native.areScheduleTimelineSourceReceiptsCurrent,
      ),
    }),
    ...(native.listScheduleEventsInRange && {
      listScheduleEventsInRange: unless(
        nothing,
        native.listScheduleEventsInRange,
      ),
    }),
    ...(native.listEventsInRange && {
      listEventsInRange: unless(nothing, native.listEventsInRange),
    }),
    ...(native.listScheduleUpcomingEvents && {
      listScheduleUpcomingEvents: unless(
        nothing,
        native.listScheduleUpcomingEvents,
      ),
    }),
  };
}
