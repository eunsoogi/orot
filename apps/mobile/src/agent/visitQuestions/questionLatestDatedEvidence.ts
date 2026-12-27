import { readableMinutes } from '../../aiFeatures/integration/readableHealthMaterial';
import { compareTimestamps, TimestampSchema } from '@orot/domain';
import {
  dateKey,
  dayFormatter,
} from '../../healthEvidence/healthContext/calendarDate';
import { dateMentions } from './questionFactDates';
import { asQuestionObject } from './questionShape';

/** The civil day of one latest observation in its period's own time zone. The
 * writer sees this day and the check below accepts it, so both name one date. */
export function latestObservedCivilDay(
  rawPeriod: unknown,
  rawLatest: unknown,
): string | undefined {
  const period = asQuestionObject(rawPeriod);
  const latest = asQuestionObject(rawLatest);
  const from = TimestampSchema.safeParse(period?.fromInclusive);
  const through = TimestampSchema.safeParse(period?.toExclusive);
  const measured = TimestampSchema.safeParse(latest?.occurredAt);
  if (
    !from.success ||
    !through.success ||
    !measured.success ||
    typeof period?.timeZone !== 'string' ||
    compareTimestamps(measured.data, from.data) < 0 ||
    compareTimestamps(measured.data, through.data) >= 0
  )
    return undefined;
  try {
    return dateKey(dayFormatter(period.timeZone), Date.parse(measured.data));
  } catch {
    return undefined;
  }
}

/** Summary has no daily rows. Bind its one actual latest observation to its
 * own series, value, unit and civil day, never to aggregate or window data. */
export function latestObservedVisitDate(
  rawPeriod: unknown,
  series: Record<string, unknown>,
  numbers: (text: string) => ReadonlySet<string>,
) {
  if (Array.isArray(series.days) && series.days.length) return [];
  const day = latestObservedCivilDay(rawPeriod, series.latest);
  const { unit } = series;
  const amount = asQuestionObject(series.latest)?.amount;
  if (
    !day ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    typeof unit !== 'string' ||
    !unit.trim()
  )
    return [];
  try {
    const [date] = dateMentions(day);
    // The shared parser's structured quantity binds the whole unit. Never
    // let a bare number or a recognized prefix of an unknown unit prove it.
    const facts = new Set(
      [
        ...numbers(JSON.stringify({ amount, unit })),
        ...(unit === 'min' ? numbers(readableMinutes(amount)) : []),
      ].filter(fact => !fact.endsWith('\u0000')),
    );
    return date?.day !== undefined && facts.size
      ? [{ date, numbers: facts }]
      : [];
  } catch {
    return [];
  }
}
