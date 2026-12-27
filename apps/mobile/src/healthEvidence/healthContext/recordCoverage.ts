/** Days without a record in more separate ranges than this are not listed. */
export const maximumCoverageRanges = 8;

export const everyDayWithoutRecord = 'every day of the period';
export const everyDayRecorded = 'none: every day of the period has a record';

/** An inclusive range of local calendar dates; one day is written once. */
export function datePeriod(dates: readonly string[]): string | null {
  const first = dates[0];
  const last = dates.at(-1);
  if (first === undefined || last === undefined) return null;
  return first === last ? first : `${first}~${last}`;
}

/** Name the wanted days of an ordered calendar as ranges of neighbouring days. */
function namedDays(
  calendar: readonly string[],
  wanted: (date: string) => boolean,
): readonly string[] | string {
  const ranges: string[][] = [];
  let open: string[] | undefined;
  let count = 0;
  for (const date of calendar) {
    if (!wanted(date)) {
      open = undefined;
      continue;
    }
    count++;
    if (open) open.push(date);
    else ranges.push((open = [date]));
  }
  return ranges.length > maximumCoverageRanges
    ? `${count} days, spread over the period and not listed`
    : ranges.map(range => datePeriod(range)!);
}

/** State which local days of the period hold a record of one kind, so that a
 * reader does not have to guess the days behind the two counts. */
export function recordCoverage(
  calendar: readonly string[],
  recorded: ReadonlySet<string>,
) {
  const days = calendar.filter(date => recorded.has(date));
  if (!days.length) return { datesWithoutRecords: everyDayWithoutRecord };
  return {
    firstDate: days[0]!,
    lastDate: days.at(-1)!,
    datesWithoutRecords:
      days.length === calendar.length
        ? everyDayRecorded
        : namedDays(calendar, date => !recorded.has(date)),
  };
}

/** Symptoms are written down by the person. Name the days with an entry; a day
 * without one had no entry made, which says nothing about a symptom. */
export function symptomCoverage(
  calendar: readonly string[],
  entered: ReadonlySet<string>,
) {
  const days = calendar.filter(date => entered.has(date));
  return {
    ...(days.length ? { firstDate: days[0]!, lastDate: days.at(-1)! } : {}),
    datesWithEntry: namedDays(calendar, date => entered.has(date)),
    ...(days.length < calendar.length ? { otherDates: 'no entry' } : {}),
  };
}

/** The period and the number of days that one mean covers. */
export function meanCoverage(calendar: readonly string[], days: number) {
  return days
    ? {
        meanCovers: `${datePeriod(calendar)}, ${days} recorded ${days === 1 ? 'day' : 'days'}`,
      }
    : {};
}
