import type { Appointment } from '@orot/storage';
import { calendarEventDayRange } from './calendarMonth';
import {
  calendarOccurrenceKey,
  projectCalendarMonthEvents,
} from './calendarMonthEvents';
import type { CalendarEvent } from './types';

/** Merge bounded native range samples with current candidates, preserving the
 * exact latter occurrence where both snapshots have the same native identity. */
export function projectScheduleContinuousEvents(
  ranged: readonly CalendarEvent[],
  events: readonly CalendarEvent[],
  linkedAppointment: Appointment | null,
) {
  return projectCalendarMonthEvents(
    [
      ...new Map(
        [...ranged, ...events].map(event => [
          calendarOccurrenceKey(event),
          event,
        ]),
      ).values(),
    ],
    linkedAppointment,
  ).flatMap(item => {
    const range = calendarEventDayRange(item.event);
    return range ? [{ ...item, ...range }] : [];
  });
}
