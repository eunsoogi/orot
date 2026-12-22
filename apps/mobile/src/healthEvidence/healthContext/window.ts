import { compareTimestamps, TimestampSchema } from '@orot/domain';
import {
  civilDateTime,
  dateKey,
  dayFormatter,
  dayStart,
  shiftDate,
} from './calendarDate';
import type { HealthContextDay, HealthContextWindow } from './types';
import { deviceTimeZone } from '../../i18n/civilTime';

/** Validate every calendar read, including cache hits, without enumerating days. */
export function validateHealthContextWindow(window: HealthContextWindow) {
  const from = Date.parse(TimestampSchema.parse(window.fromInclusive));
  const to = Date.parse(TimestampSchema.parse(window.toExclusive));
  if (window.dataAvailableThrough !== undefined) {
    TimestampSchema.parse(window.dataAvailableThrough);
    if (compareTimestamps(window.dataAvailableThrough, window.toExclusive) < 0)
      throw new RangeError(
        'The data availability cutoff must cover the requested occurrence window.',
      );
  }
  if (compareTimestamps(window.fromInclusive, window.toExclusive) >= 0)
    throw new RangeError('The health context window must advance.');
  const formatter = dayFormatter(window.timeZone);
  return { from, to, formatter };
}

/** Preserve the caller-selected local-calendar period without an arbitrary day ceiling. */
export function healthContextDays(
  window: HealthContextWindow,
): HealthContextDay[] {
  const { from, to, formatter } = validateHealthContextWindow(window);
  const endDate = dateKey(formatter, to);
  const endDateStart = dayStart(endDate, formatter);
  // Date.parse truncates sub-millisecond digits. Only an exact midnight excludes that local day.
  const lastDate =
    to === endDateStart &&
    compareTimestamps(
      window.toExclusive,
      new Date(endDateStart).toISOString(),
    ) === 0
      ? shiftDate(endDate, -1)
      : endDate;
  const lastCivilTime = civilDateTime(lastDate);
  const days: HealthContextDay[] = [];
  let date = dateKey(formatter, from);
  let startTime = dayStart(date, formatter);
  let start = new Date(startTime).toISOString();
  while (civilDateTime(date) <= lastCivilTime) {
    const next = shiftDate(date, 1);
    const endTime = dayStart(next, formatter);
    const end = new Date(endTime).toISOString();
    // Compare already parsed milliseconds except for ties, which still need
    // the caller's exact sub-millisecond interval for SQL.
    const partialStart =
      from > startTime ||
      (from === startTime &&
        compareTimestamps(window.fromInclusive, start) > 0);
    const partialEnd =
      to < endTime ||
      (to === endTime && compareTimestamps(window.toExclusive, end) < 0);
    const clippedFrom = partialStart ? window.fromInclusive : start;
    const clippedTo = partialEnd ? window.toExclusive : end;
    const clippedFromTime = partialStart ? from : startTime;
    const clippedToTime = partialEnd ? to : endTime;
    if (
      clippedFromTime < clippedToTime ||
      (clippedFromTime === clippedToTime &&
        compareTimestamps(clippedFrom, clippedTo) < 0)
    )
      days.push({
        date,
        fromInclusive: clippedFrom,
        toExclusive: clippedTo,
        partial: partialStart || partialEnd,
      });
    date = next;
    startTime = endTime;
    start = end;
  }
  return days;
}

/** Defaults count local days, rather than assuming every day lasts 24 hours. */
export function recentHealthContextWindow(
  days: number,
  endAt = new Date().toISOString(),
  timeZone = deviceTimeZone(),
): HealthContextWindow {
  if (!Number.isSafeInteger(days) || days < 1)
    throw new RangeError(
      'The calendar-day count must be a positive safe integer.',
    );
  const to = Date.parse(TimestampSchema.parse(endAt));
  const formatter = dayFormatter(timeZone);
  const current = dateKey(formatter, to);
  const last =
    compareTimestamps(
      endAt,
      new Date(dayStart(current, formatter)).toISOString(),
    ) === 0
      ? shiftDate(current, -1)
      : current;
  return {
    fromInclusive: new Date(
      dayStart(shiftDate(last, 1 - days), formatter),
    ).toISOString(),
    toExclusive: endAt,
    timeZone,
  };
}
