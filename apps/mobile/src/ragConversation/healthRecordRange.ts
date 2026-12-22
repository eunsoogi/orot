import {
  dateKey,
  dayFormatter,
  dayStart,
  shiftDate,
} from '../healthEvidence/healthContext/calendarDate';
import { subtractCalendarMonths } from '../healthkit/healthRecordsLibraryModel';

export const healthRecordRangePresets = [
  'today',
  'week',
  'month',
  'year',
  'all',
] as const;
type Preset = (typeof healthRecordRangePresets)[number];

/** Civil `YYYY-MM-DD` dates; both days belong to a custom range. */
export type HealthRecordRange =
  | { readonly kind: Preset }
  | { readonly kind: 'custom'; readonly from: string; readonly to: string };

/** The dates shown to the person and the exact instants used by every page. */
export interface AppliedHealthRecordRange {
  readonly from?: string;
  readonly to?: string;
  readonly fromInclusive?: string;
  readonly toInclusive: string;
}

// The stored timestamp key is text, so this bound admits every valid record.
const everyRecord = '9999-12-31T23:59:59.999Z';

function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return false;
  const value = Date.parse(date + 'T00:00:00Z');
  return (
    Number.isFinite(value) && new Date(value).toISOString().startsWith(date)
  );
}

/** One preset is exactly one calendar unit that ends with today. */
function presetStart(kind: Exclude<Preset, 'all'>, today: string) {
  if (kind === 'today') return today;
  if (kind === 'week') return shiftDate(today, -6);
  const previous = subtractCalendarMonths(
    new Date(today + 'T00:00:00Z'),
    kind === 'month' ? 1 : 12,
  );
  return shiftDate(previous.toISOString().slice(0, 10), 1);
}

export function localToday(now: Date, timeZone: string) {
  return dateKey(dayFormatter(timeZone), now.getTime());
}

/** Resolves a filter in the person's calendar; undefined means that no read may run. */
export function applyHealthRecordRange(
  range: HealthRecordRange,
  now: Date,
  timeZone: string,
): AppliedHealthRecordRange | undefined {
  if (range.kind === 'all') return { toInclusive: everyRecord };
  const today = localToday(now, timeZone);
  const { from, to } =
    range.kind === 'custom'
      ? range
      : { from: presetStart(range.kind, today), to: today };
  if (!validDate(from) || !validDate(to) || from > to) return undefined;
  const calendar = dayFormatter(timeZone);
  // Civil days can last 23 or 25 hours. End just before the next local
  // midnight, below any stored fraction of a second.
  const lastSecond = dayStart(shiftDate(to, 1), calendar) - 1000;
  return {
    from,
    to,
    fromInclusive: new Date(dayStart(from, calendar)).toISOString(),
    toInclusive: new Date(lastSecond)
      .toISOString()
      .replace('.000Z', '.999999999Z'),
  };
}
