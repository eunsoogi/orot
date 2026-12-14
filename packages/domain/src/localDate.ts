const minuteMilliseconds = 60_000;

function dateKey(year: string, month: string, day: string): string {
  return `${year}-${month}-${day}`;
}

function two(value: number): string {
  return String(value).padStart(2, '0');
}

/** Civil date in the device's current time zone; preserve legacy year spelling by default. */
export function deviceLocalDateKey(
  date: Date = new Date(),
  { padYear = false }: { readonly padYear?: boolean } = {},
): string {
  const year = String(date.getFullYear());
  return dateKey(
    padYear ? year.padStart(4, '0') : year,
    two(date.getMonth() + 1),
    two(date.getDate()),
  );
}

/** Format numeric calendar parts, with a zero-based month. UTC normalizes them, not the device zone. */
export function normalizedCalendarDateKey(
  year: number,
  zeroBasedMonth: number,
  day: number,
): string {
  const date = new Date(Date.UTC(year, zeroBasedMonth, day));
  return dateKey(
    String(date.getUTCFullYear()),
    two(date.getUTCMonth() + 1),
    two(date.getUTCDate()),
  );
}

/** Serialize already-resolved calendar fields. The caller owns its IANA or civil timezone. */
export function calendarDateKeyFromFormattedParts(
  year: string,
  month: string,
  day: string,
): string {
  return dateKey(year.padStart(4, '0'), month, day);
}

/** ISO year spelling (including year zero and expanded years) for already-resolved civil parts. */
export function isoCalendarDateKeyFromParts(year: number, month: string, day: string): string {
  const isoYear =
    year >= 0 && year <= 9999
      ? String(year).padStart(4, '0')
      : `${year < 0 ? '-' : '+'}${String(Math.abs(year)).padStart(6, '0')}`;
  return dateKey(isoYear, month, day);
}

/** Day and minutes at the recorded fixed UTC offset, independent of device time and DST. */
export function localDateAndMinutesAtOffset(instant: string, offsetMinutes: number) {
  const shifted = new Date(Date.parse(instant) + offsetMinutes * minuteMilliseconds);
  return {
    date: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** The date key at a stored fixed UTC offset, not today's device-local time zone. */
export function dateKeyAtStoredOffset(instant: string, offsetMinutes: number): string {
  return localDateAndMinutesAtOffset(instant, offsetMinutes).date;
}
