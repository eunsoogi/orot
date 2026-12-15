import {
  createHealthContextReader,
  HealthContextChangedError,
} from '../reader';
import { healthContextRevision } from '../scope';
import { healthContextContent } from '../../../aiFeatures/integration/healthContextEvidence';
import {
  expectHeartParity,
  heartActivityFixture,
  heartWindows,
} from '../testSupport/heartActivityDayFixture';
import { window } from '../testSupport/quantityDayFixture';

const contexts = (report: Awaited<ReturnType<typeof expectHeartParity>>) =>
  report.raw.flatMap(series =>
    series.days.flatMap(day =>
      (day.activityContext ?? []).map(group => [day.date, group.context]),
    ),
  );

test('stored overlap groups equal the raw calculation for every window', async () => {
  const f = await heartActivityFixture();
  try {
    const before: Record<string, string> = {};
    for (const [name, period] of Object.entries(heartWindows)) {
      const result = await expectHeartParity(f.database, period);
      expect(result.storedDates).toBe(0);
      before[name] = JSON.stringify(result.raw);
    }
    expect((await f.fill()).storedDays).toBe(19);
    expect(await f.count('health_quantity_day_heart')).toBeGreaterThan(0);
    const stored: Record<string, number> = {};
    for (const [name, period] of Object.entries(heartWindows)) {
      const result = await expectHeartParity(f.database, period);
      expect(JSON.stringify(result.raw)).toBe(before[name]);
      stored[name] = result.storedDates;
    }
    // Clipped edges stay raw. Mar 12 has a sample that ends after the
    // pastEnd period. Mar 5 and Mar 10 have rows imported after the early
    // cutoff. Another time zone has no proven dates.
    expect(stored).toEqual({
      whole: 18,
      pastEnd: 2,
      noWorkout: 4,
      earlyCutoff: 14,
      otherZone: 0,
    });
    const whole = await expectHeartParity(f.database);
    expect(contexts(whole)).toEqual(
      expect.arrayContaining([
        ['2026-03-03', 'workout_overlap'],
        ['2026-03-04', 'workout_overlap'],
        ['2026-03-08', 'workout_overlap'],
        ['2026-03-12', 'workout_overlap'],
      ]),
    );
  } finally {
    f.close();
  }
});

test('the period-wide rules decide on the whole request, not per stored date', async () => {
  const f = await heartActivityFixture();
  try {
    await f.fill();
    // No workout in the period: every group is unknown, although other
    // periods of the same database contain workouts.
    const none = await expectHeartParity(f.database, heartWindows.noWorkout);
    expect(none.storedDates).toBe(4);
    expect(new Set(contexts(none).map(([, context]) => context))).toEqual(
      new Set(['unknown']),
    );
    // One raw date with a workout makes the stored dates of the same
    // period known again, in both directions.
    const mixed = await expectHeartParity(f.database, {
      ...heartWindows.noWorkout,
      fromInclusive: '2026-03-13T04:00:00Z',
    });
    expect(contexts(mixed)).toContainEqual([
      '2026-03-15',
      'no_recorded_workout_overlap',
    ]);
    // A sample that ends after the period end stays unknown.
    const pastEnd = await expectHeartParity(f.database, heartWindows.pastEnd);
    expect(pastEnd.missing).toEqual(['2026-03-12']);
    expect(contexts(pastEnd)).toContainEqual(['2026-03-12', 'unknown']);
    const later = await expectHeartParity(f.database, {
      ...heartWindows.pastEnd,
      toExclusive: '2026-03-14T04:00:00Z',
    });
    expect(later.missing).toEqual([]);
  } finally {
    f.close();
  }
});

test('the health record tool output and revision are unchanged by stored groups', async () => {
  const f = await heartActivityFixture();
  try {
    const read = () =>
      createHealthContextReader(f.database)(window, ['measurements']);
    const raw = await read();
    await f.fill();
    const stored = await read();
    expect(JSON.stringify(stored)).toBe(JSON.stringify(raw));
    const scope = {
      kind: 'health_context_period' as const,
      version: 1 as const,
      topic: 'measurements' as const,
      window,
    };
    expect(healthContextContent(scope, stored)).toBe(
      healthContextContent(scope, raw),
    );
    // The wording that an overlap proves no exercise, rest or cause remains.
    expect(healthContextContent(scope, stored)).toMatch(/overlap/iu);
    expect(healthContextRevision(scope, stored)).toBe(
      healthContextRevision(scope, raw),
    );
  } finally {
    f.close();
  }
});

test.each(['change', 'cancel'] as const)(
  'a %s during the stored overlap read cannot publish a stale report',
  async mode => {
    const f = await heartActivityFixture();
    try {
      await f.fill();
      const controller = new AbortController();
      let interrupted = false;
      const read = createHealthContextReader({
        ...f.database,
        transaction: work =>
          f.database.transaction(tx =>
            work({
              ...tx,
              async execute(sql, params) {
                const result = await tx.execute(sql, params);
                if (
                  !interrupted &&
                  sql.includes('health_quantity_day_heart t')
                ) {
                  interrupted = true;
                  if (mode === 'cancel') controller.abort();
                  else
                    await tx.execute(
                      "DELETE FROM health_observations WHERE id = 'w-dst'",
                    );
                }
                return result;
              },
            }),
          ),
      });
      await expect(
        read(window, ['measurements'], controller.signal),
      ).rejects.toThrow(
        mode === 'change' ? HealthContextChangedError : 'cancelled',
      );
      expect(interrupted).toBe(true);
      expect(await read(window, ['measurements'])).toEqual(
        await createHealthContextReader(f.database)(window, ['measurements']),
      );
      await expectHeartParity(f.database);
    } finally {
      f.close();
    }
  },
);
