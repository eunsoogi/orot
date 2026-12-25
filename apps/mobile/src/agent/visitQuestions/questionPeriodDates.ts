import { everyDayWithoutRecord } from '../../healthEvidence/healthContext/recordCoverage';
import {
  dateKey,
  dayFormatter,
} from '../../healthEvidence/healthContext/calendarDate';
import type { DateFact } from './questionFactDates';
import { asQuestionObject } from './questionShape';
import type { VisitQuestionEvidenceItem } from './taskContract';

interface DayRange {
  readonly first: string;
  readonly last: string;
}

// The app names whole runs of days only in these fields. The period of a mean
// and the read period are scope, so they do not name each day inside them.
const rangeFields = new Set([
  'previousPeriod',
  'recentPeriod',
  'datesWithoutRecords',
  'datesWithEntry',
]);
const namedRange = /^(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})$/u;

/** The bounds of the read period, with the formatter of its local days. */
export function readPeriodBounds(value: unknown) {
  const period = asQuestionObject(value);
  if (
    typeof period?.fromInclusive !== 'string' ||
    typeof period.toExclusive !== 'string' ||
    typeof period.timeZone !== 'string'
  )
    return;
  const from = Date.parse(period.fromInclusive);
  const to = Date.parse(period.toExclusive);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return;
  return { from, to, formatter: dayFormatter(period.timeZone) };
}

/** The first and the last local day inside the bounds of the read period. */
export function readPeriod(value: unknown): DayRange[] {
  const bounds = readPeriodBounds(value);
  if (!bounds) return [];
  const { from, to, formatter } = bounds;
  return [
    { first: dateKey(formatter, from), last: dateKey(formatter, to - 1) },
  ];
}

function namedRanges(item: VisitQuestionEvidenceItem): DayRange[] {
  const prefix = 'health_context: ';
  if (item.sourceKind !== 'personal_record' || !item.content.startsWith(prefix))
    return [];
  try {
    const payload = asQuestionObject(
      JSON.parse(item.content.slice(prefix.length)),
    );
    const ranges: DayRange[] = [];
    const visit = (value: unknown, field?: string): void => {
      if (Array.isArray(value)) value.forEach(entry => visit(entry, field));
      else if (typeof value === 'string') {
        if (field === undefined || !rangeFields.has(field)) return;
        const [, first, last] = namedRange.exec(value) ?? [];
        if (first && last) ranges.push({ first, last });
        else if (value === everyDayWithoutRecord)
          ranges.push(...readPeriod(payload?.period));
      } else
        for (const [key, entry] of Object.entries(
          asQuestionObject(value) ?? {},
        ))
          visit(entry, key);
    };
    visit(payload);
    return ranges;
  } catch {
    return [];
  }
}

const pad = (value: number) => String(value).padStart(2, '0');

function isRealDay(date: string) {
  const instant = Date.parse(`${date}T00:00:00Z`);
  return (
    Number.isFinite(instant) && new Date(instant).toISOString().startsWith(date)
  );
}

function rangeHolds({ first, last }: DayRange, date: DateFact) {
  const from = Number(first.slice(0, 4));
  const to = Number(last.slice(0, 4));
  for (let year = date.year ?? from; year <= (date.year ?? to); year++) {
    const month = `${year}-${pad(date.month)}`;
    if (date.day === undefined) {
      if (month >= first.slice(0, 7) && month <= last.slice(0, 7)) return true;
      continue;
    }
    const day = `${month}-${pad(date.day)}`;
    if (day >= first && day <= last && isRealDay(day)) return true;
  }
  return false;
}

/** Health material writes neighbouring days as one range, so a day inside it is
 * named without its own text. This proves only that the material names the day;
 * it never attaches an amount to it. */
export function namedInHealthPeriod(
  evidence: readonly VisitQuestionEvidenceItem[],
) {
  let ranges: readonly DayRange[] | undefined;
  return (date: DateFact) =>
    (ranges ??= evidence.flatMap(namedRanges)).some(range =>
      rangeHolds(range, date),
    );
}
