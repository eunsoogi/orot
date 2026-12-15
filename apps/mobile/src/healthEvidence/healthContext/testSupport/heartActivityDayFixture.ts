import type { SqlExecutor } from '@orot/storage';
import { storedHeartBindings, storedHeartDaysSql } from '../heartActivityDays';
import { isIncompleteQuantityDayCatalog } from '../quantityDaySchema';
import { addHeartRateActivityContext } from '../heartRateActivity';
import { readHealthQuantityContext } from '../quantityQuery';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from '../calendarSql';
import { healthContextDays } from '../window';
import type { HealthContextWindow } from '../types';
import { localQueryTimestampKey } from '@orot/storage';
import { observation, quantityFixture, window } from './quantityDayFixture';

const late = '2026-03-19T00:00:00.0001Z';

/** Synthetic heart samples and workouts with explicit ends on top of the
 * daily totals fixture: points and intervals on shared instants, adjacent
 * intervals, a workout and samples across local midnight and across the
 * fill's batch boundary, the DST date, a
 * sample that ends a day later, and a workout imported after the cutoff.
 * Mar 14 to Mar 17 admit no workout. Records are imported on Mar 18 unless
 * stated otherwise, so samples end before that import. */
export async function heartActivityFixture() {
  const f = await quantityFixture();
  const put = (
    id: string,
    start: string,
    end: string,
    amount: number,
    concept = 'heart_rate',
    ingestedAt?: string,
  ) =>
    f.records.put('health_observation', {
      ...observation(id, start, amount, concept, 'watch', ingestedAt),
      endedAt: end,
    });
  for (let day = 1; day <= 17; day++) {
    const at = (time: string) =>
      `2026-03-${String(day).padStart(2, '0')}T${time}Z`;
    await put(`point-${day}`, at('15:30:00'), at('15:30:00'), 100 + day);
    await put(`span-${day}`, at('15:00:00'), at('15:10:00'), 90.5 + day);
  }
  const workout = (id: string, start: string, end: string, ingest?: string) =>
    put(id, start, end, 30, 'workout_duration', ingest);
  await workout('w-a', '2026-03-03T15:05:00Z', '2026-03-03T15:35:00Z');
  await workout('w-midnight', '2026-03-05T04:30:00Z', '2026-03-05T05:30:00Z');
  await put('cross', '2026-03-05T04:50:00Z', '2026-03-05T05:10:00Z', 120);
  // The fill stores Mar 1 to Mar 5 and Mar 6 to Mar 19 in separate batches.
  await put('batch-edge', '2026-03-06T04:50:00Z', '2026-03-06T05:10:00Z', 121);
  await workout('w-batch-edge', '2026-03-06T05:05:00Z', '2026-03-06T05:20:00Z');
  await workout('w-dst', '2026-03-08T06:30:00Z', '2026-03-08T07:30:00Z');
  await put('dst', '2026-03-08T07:00:00Z', '2026-03-08T07:00:00Z', 140);
  await workout('w-adjacent', '2026-03-09T14:00:00Z', '2026-03-09T15:00:00Z');
  await put(
    'before-adjacent',
    '2026-03-09T13:50:00Z',
    '2026-03-09T14:00:00Z',
    81,
  );
  await put('at-start', '2026-03-09T14:00:00Z', '2026-03-09T14:00:00Z', 82);
  await put('at-end', '2026-03-09T15:00:00Z', '2026-03-09T15:00:00Z', 83);
  await workout('w-late', '2026-03-10T15:00:00Z', '2026-03-10T16:00:00Z', late);
  await put('long', '2026-03-12T20:00:00Z', '2026-03-13T06:00:00Z', 77.25);
  await workout('w-next-day', '2026-03-13T05:00:00Z', '2026-03-13T05:30:00Z');
  return { ...f, put, workout };
}

/** Synthetic windows that exercise both period-wide rules, a sample past
 * the period end, a cutoff before late imports and a different time zone. */
export const heartWindows: Record<string, HealthContextWindow> = {
  whole: window,
  pastEnd: {
    fromInclusive: '2026-03-10T04:00:00Z',
    toExclusive: '2026-03-13T04:00:00Z',
    timeZone: window.timeZone,
    dataAvailableThrough: window.dataAvailableThrough,
  },
  noWorkout: {
    fromInclusive: '2026-03-14T04:00:00Z',
    toExclusive: '2026-03-18T04:00:00Z',
    timeZone: window.timeZone,
  },
  earlyCutoff: {
    fromInclusive: '2026-03-02T05:00:00Z',
    toExclusive: '2026-03-18T04:00:00Z',
    timeZone: window.timeZone,
    dataAvailableThrough: '2026-03-18T12:00:00Z',
  },
  otherZone: { ...window, timeZone: 'UTC' },
};

/** The stored path must equal the original raw calculation byte for byte.
 * Returns how many dates came from stored groups, so a test can tell a
 * proven read from a silent raw fallback. */
export async function expectHeartParity(
  database: SqlExecutor,
  period: HealthContextWindow = window,
) {
  const days = healthContextDays(period);
  const { series } = await readHealthQuantityContext(
    database,
    days,
    undefined,
    'measurements',
    period.dataAvailableThrough,
  );
  const args = [
    database,
    days,
    series,
    undefined,
    period.dataAvailableThrough,
  ] as const;
  const raw = await addHeartRateActivityContext(...args);
  const stored = await addHeartRateActivityContext(
    ...args,
    undefined,
    undefined,
    period.timeZone,
  );
  expect(JSON.stringify(stored)).toBe(JSON.stringify(raw));
  // Count the proven dates with the reader's own coverage statement.
  const to = localQueryTimestampKey(days.at(-1)!.toExclusive);
  let missing = days.map(day => day.date);
  try {
    const proof = await database.execute(
      `SELECT * FROM (WITH days(date, from_key, to_key) AS MATERIALIZED (${healthContextCalendarSql}),
        ${storedHeartDaysSql} SELECT date FROM missing_days)`,
      [
        healthContextCalendarParameter(days),
        ...storedHeartBindings(days, {
          to,
          cutoff: period.dataAvailableThrough
            ? localQueryTimestampKey(period.dataAvailableThrough)
            : undefined,
          timeZone: period.timeZone,
        }),
      ],
    );
    missing = proof.rows.map(row => row.date as string);
  } catch (error) {
    if (!isIncompleteQuantityDayCatalog(error)) throw error;
  }
  return {
    raw,
    storedDates: days.length - missing.length,
    missing,
  };
}
