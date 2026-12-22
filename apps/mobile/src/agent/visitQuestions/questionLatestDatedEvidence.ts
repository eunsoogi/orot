import { compareTimestamps, TimestampSchema } from '@orot/domain';
import {
  dateKey,
  dayFormatter,
} from '../../healthEvidence/healthContext/calendarDate';
import { dateMentions } from './questionFactDates';
import { asQuestionObject } from './questionShape';

/** Summary has no daily rows. Bind its one actual latest observation to its
 * own series, value, unit and civil day, never to aggregate or window data. */
export function latestObservedVisitDate(
  rawPeriod: unknown,
  series: Record<string, unknown>,
  numbers: (text: string) => ReadonlySet<string>,
) {
  if (Array.isArray(series.days) && series.days.length) return [];
  const period = asQuestionObject(rawPeriod);
  const latest = asQuestionObject(series.latest);
  const from = TimestampSchema.safeParse(period?.fromInclusive);
  const through = TimestampSchema.safeParse(period?.toExclusive);
  const measured = TimestampSchema.safeParse(latest?.occurredAt);
  const { unit } = series;
  const amount = latest?.amount;
  if (
    !from.success ||
    !through.success ||
    !measured.success ||
    typeof period?.timeZone !== 'string' ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    typeof unit !== 'string' ||
    !unit.trim() ||
    compareTimestamps(measured.data, from.data) < 0 ||
    compareTimestamps(measured.data, through.data) >= 0
  )
    return [];
  try {
    const [date] = dateMentions(
      dateKey(dayFormatter(period.timeZone), Date.parse(measured.data)),
    );
    // The shared parser's structured quantity binds the whole unit. Never
    // let a bare number or a recognized prefix of an unknown unit prove it.
    const facts = new Set(
      [...numbers(JSON.stringify({ amount, unit }))].filter(
        fact => !fact.endsWith('\u0000'),
      ),
    );
    return date?.day !== undefined && facts.size
      ? [{ date, numbers: facts }]
      : [];
  } catch {
    return [];
  }
}
