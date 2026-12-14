import { dailyReportCalendarInterval } from '@orot/domain';

/**
 * Converts a user-confirmed exam calendar date into the stored timestamp.
 *
 * The value is the start of that local day written with the device offset, for
 * example `2035-02-20T00:00:00+09:00`. It parses to the exact local-day start
 * instant (so period filters compare it like any other record), and its first
 * ten characters stay the chosen calendar date in every later time zone. A day
 * that starts at a daylight-saving gap keeps the same instant with an adjusted
 * offset. Returns undefined for an invalid date or time zone.
 */
export function medicalDocumentExamTimestamp(
  localDate: string,
  timeZone: string,
): string | undefined {
  const interval = dailyReportCalendarInterval(localDate, timeZone);
  if (!interval) return undefined;
  const start = Date.parse(interval.fromInclusive);
  const wallClock = Date.parse(`${localDate}T00:00:00.000Z`);
  const offsetMinutes = Math.round((wallClock - start) / 60_000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  return `${localDate}T00:00:00${sign}${hours}:${minutes}`;
}

/** Reads back the confirmed exam date; documents without one have no date. */
export function medicalDocumentExamDate(record: {
  readonly effectiveAt?: string;
}): string | null {
  return record.effectiveAt
    ? medicalDocumentExamDatePrefix(record.effectiveAt)
    : null;
}

/** Reads the stored calendar prefix without converting the offset or validating it. */
export function medicalDocumentExamDatePrefix(timestamp: string): string {
  return timestamp.slice(0, 10);
}
