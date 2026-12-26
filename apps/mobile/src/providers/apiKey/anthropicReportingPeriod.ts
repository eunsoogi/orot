import type { ReportingPeriod } from '../providerReportedUsage';

const utcHour = 60 * 60 * 1000;
const day = 24 * utcHour;

type ReportingInstant = {
  readonly milliseconds: number;
  /** Nonzero fractional remainder below one millisecond, normalized as decimal. */
  readonly remainder: string;
};

/** RFC 3339 timestamps keep their complete precision. Date.parse alone discards
 * sub-millisecond digits, which could turn different provider snapshots into one. */
export function reportingInstant(value: unknown): ReportingInstant | undefined {
  if (typeof value !== 'string') return;
  const match =
    /^(\d{4}-\d{2}-\d{2})[Tt]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d+))?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!match) return;
  const calendarDay = match[1]!;
  const fraction = match[3] ?? '';
  const midnight = new Date(calendarDay + 'T00:00:00.000Z');
  // Pass exactly three digits to Date.parse, independent of the platform's
  // handling of arbitrary fractional precision; retain the entire remainder.
  const milliseconds = Date.parse(
    calendarDay +
      'T' +
      match[2] +
      '.' +
      fraction.padEnd(3, '0').slice(0, 3) +
      match[4]!.toUpperCase(),
  );
  if (
    !Number.isFinite(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== calendarDay ||
    !Number.isFinite(milliseconds)
  )
    return;
  return {
    milliseconds,
    remainder: fraction.slice(3).replace(/0+$/, ''),
  };
}

export function sameReportingInstant(left: unknown, right: unknown): boolean {
  const a = reportingInstant(left);
  const b = reportingInstant(right);
  return (
    !!a &&
    !!b &&
    a.milliseconds === b.milliseconds &&
    a.remainder === b.remainder
  );
}

export function reportingInstantAtOrBefore(
  value: unknown,
  now: number,
): boolean {
  const actual = reportingInstant(value);
  return (
    !!actual &&
    Number.isSafeInteger(now) &&
    (actual.milliseconds < now ||
      (actual.milliseconds === now && !actual.remainder))
  );
}

/** The official Analytics API rounds boundaries to UTC hours and accepts
 * at most 31 days, within 365 days and not before 2026-01-01. */
export function validPeriod(period: ReportingPeriod, now: number) {
  const start = reportingInstant(period.startingAt);
  const end = reportingInstant(period.endingAt);
  return (
    Number.isSafeInteger(now) &&
    !!start &&
    !!end &&
    !start.remainder &&
    !end.remainder &&
    start.milliseconds % utcHour === 0 &&
    end.milliseconds % utcHour === 0 &&
    start.milliseconds >= Date.UTC(2026, 0, 1) &&
    start.milliseconds >= now - 365 * day &&
    end.milliseconds > start.milliseconds &&
    end.milliseconds <= now &&
    end.milliseconds - start.milliseconds <= 31 * day
  );
}
