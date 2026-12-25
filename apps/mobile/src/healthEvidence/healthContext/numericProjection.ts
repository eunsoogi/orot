import { namesMaterialSeries } from '../../aiFeatures/integration/materialWords';
import type {
  HealthContextDay,
  HealthQuantityDay,
  HealthContextReport,
  HealthQuantitySeries,
} from './types';

type Dates = Readonly<{ fromDate: string; toDateExclusive: string }>;
export type HealthNumericRequests = Readonly<{
  comparison?: Readonly<{ before: Dates; after: Dates }>;
  threshold?: Readonly<{
    concept: string;
    unit: string;
    operator: 'gt' | 'gte' | 'lt' | 'lte';
    value: number;
  }>;
}>;

type Sample = Readonly<{ date: string; value: number }>;
const round = (n: number) =>
  Number.isFinite(n)
    ? Math.abs(n) > Number.MAX_VALUE / 100
      ? n
      : Math.round(n * 100) / 100
    : null;

function exactPeriod(period: Dates, calendar: readonly HealthContextDay[]) {
  const start = calendar.findIndex(day => day.date === period.fromDate);
  if (!calendar.length) return;
  const afterLast = new Date(
    Date.parse(calendar.at(-1)!.date + 'T00:00:00Z') + 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const end =
    period.toDateExclusive === afterLast
      ? calendar.length
      : calendar.findIndex(day => day.date === period.toDateExclusive);
  if (start < 0 || end <= start) return;
  return calendar.slice(start, end).filter(day => !day.partial);
}

function summarize(
  period: Dates,
  days: readonly HealthContextDay[],
  values: Map<string, number>,
) {
  const calendar = exactPeriod(period, days);
  if (!calendar) return null;
  const observed = calendar.flatMap(day => {
    const value = values.get(day.date);
    return value === undefined ? [] : [value];
  });
  const rawMean = observed.length
    ? observed.reduce((sum, value) => sum + value / observed.length, 0)
    : NaN;
  return {
    ...period,
    recordedDays: observed.length,
    eligibleDays: calendar.length,
    rawMean,
  };
}

function visibleSide({
  rawMean,
  ...period
}: NonNullable<ReturnType<typeof summarize>>) {
  return { ...period, mean: round(rawMean) };
}

export function computeHealthNumericFacts(
  calendar: readonly HealthContextDay[],
  observations: readonly Sample[],
  concept: string,
  unit: string,
  request: HealthNumericRequests | undefined,
) {
  if (!request) return {};
  const valid = new Set(
    calendar.filter(day => !day.partial).map(day => day.date),
  );
  const values = new Map<string, number>();
  const ambiguous = new Set<string>();
  for (const { date, value } of observations) {
    if (!valid.has(date) || !Number.isFinite(value) || ambiguous.has(date))
      continue;
    if (values.has(date) && values.get(date) !== value) {
      values.delete(date);
      ambiguous.add(date);
    } else values.set(date, value);
  }
  const compare = request.comparison;
  const before = compare && summarize(compare.before, calendar, values);
  const after = compare && summarize(compare.after, calendar, values);
  const threshold = request.threshold;
  const thresholdMatches =
    threshold &&
    namesMaterialSeries(threshold, concept, unit) &&
    Number.isFinite(threshold.value);
  const exceeds = (value: number) => {
    if (!threshold) return false;
    switch (threshold.operator) {
      case 'gt':
        return value > threshold.value;
      case 'gte':
        return value >= threshold.value;
      case 'lt':
        return value < threshold.value;
      case 'lte':
        return value <= threshold.value;
    }
  };
  return {
    ...(ambiguous.size ? { ambiguousNumericDaysExcluded: ambiguous.size } : {}),
    ...(compare
      ? {
          requestedComparison:
            before &&
            after &&
            compare.before.toDateExclusive <= compare.after.fromDate
              ? {
                  before: visibleSide(before),
                  after: visibleSide(after),
                  difference: round(after.rawMean - before.rawMean),
                }
              : null,
        }
      : {}),
    ...(thresholdMatches
      ? {
          thresholdDays: {
            operator: threshold.operator,
            value: threshold.value,
            unit,
            recordedDays: values.size,
            matchingDays: values.size
              ? [...values.values()].filter(exceeds).length
              : null,
          },
        }
      : {}),
  };
}

export const maximumDetailRows = 31;
export function omitsHealthDetailRows(
  report: HealthContextReport,
  detail: 'summary' | 'weekly' | 'daily',
) {
  if (detail === 'summary') return false;
  const quantityRows =
    detail === 'weekly'
      ? Math.ceil(report.days.length / 7) * report.quantities.length
      : report.quantities.reduce(
          (total, series) => total + series.days.length,
          0,
        );
  return report.sleep.length + quantityRows > maximumDetailRows;
}
export function quantityNumericFacts(
  report: HealthContextReport,
  series: HealthQuantitySeries,
  useSum: boolean,
  request?: HealthNumericRequests,
) {
  if (!request) return {};
  return computeHealthNumericFacts(
    report.days,
    series.days.map(day => ({
      date: day.date,
      value: useSum ? day.sum : day.mean,
    })),
    series.concept,
    series.unit,
    request,
  );
}
export function sleepNumericFacts(
  report: HealthContextReport,
  request?: HealthNumericRequests,
) {
  if (!request) return {};
  return computeHealthNumericFacts(
    report.days,
    report.sleep
      .filter(day => day.asleepSeconds > 0)
      .map(day => ({
        date: day.date,
        value: day.asleepSeconds / 60,
      })),
    'sleep_asleep',
    'min',
    request,
  );
}

type DailyRange = Pick<HealthQuantityDay, 'date' | 'minimum' | 'maximum'>;
export function datedQuantityExtrema(days: readonly DailyRange[]) {
  const lower = days.reduce<DailyRange | undefined>(
    (best, day) =>
      Number.isFinite(day.minimum) &&
      (!best ||
        day.minimum < best.minimum ||
        (day.minimum === best.minimum && day.date < best.date))
        ? day
        : best,
    undefined,
  );
  const upper = days.reduce<DailyRange | undefined>(
    (best, day) =>
      Number.isFinite(day.maximum) &&
      (!best ||
        day.maximum > best.maximum ||
        (day.maximum === best.maximum && day.date < best.date))
        ? day
        : best,
    undefined,
  );
  return {
    minimumSample: lower?.minimum ?? null,
    minimumSampleDate: lower?.date ?? null,
    maximumSample: upper?.maximum ?? null,
    maximumSampleDate: upper?.date ?? null,
  };
}

export function datedSleepExtrema(report: HealthContextReport) {
  const { minimumSample, maximumSample, minimumSampleDate, maximumSampleDate } =
    datedQuantityExtrema(
      report.sleep
        .filter(day => day.asleepSeconds > 0)
        .map(day => ({
          date: day.date,
          minimum: day.asleepSeconds / 60,
          maximum: day.asleepSeconds / 60,
        })),
    );
  // Each day is one entry, so that the two dates do not read as a period.
  const entry = (date: string | null, minutes: number | null) =>
    date === null || minutes === null
      ? null
      : { date, minutes: round(minutes) };
  return {
    shortestRecordedDay: entry(minimumSampleDate, minimumSample),
    longestRecordedDay: entry(maximumSampleDate, maximumSample),
  };
}
