import { fillHealthQuantityDayTotals } from '../quantityDayFill';
import { fillOptions } from '../testSupport/quantityDayFixture';
import {
  expectHeartParity,
  heartActivityFixture,
  heartWindows,
} from '../testSupport/heartActivityDayFixture';

type Fixture = Awaited<ReturnType<typeof heartActivityFixture>>;

const dates = async (f: Fixture) =>
  (await f.database.execute('SELECT date FROM health_quantity_days')).rows.map(
    row => row.date as string,
  );

/** Retire exactly `retired`, stay equal to raw before and after the refill. */
async function change(
  f: Fixture,
  retired: string[],
  mutate: () => Promise<unknown>,
) {
  const before = await dates(f);
  expect(before).toEqual(expect.arrayContaining(retired));
  await mutate();
  const after = await dates(f);
  expect(before.filter(date => !after.includes(date)).sort()).toEqual(
    [...retired].sort(),
  );
  for (const period of Object.values(heartWindows))
    await expectHeartParity(f.database, period);
  expect((await f.fill()).storedDays).toBe(retired.length);
  for (const period of Object.values(heartWindows))
    await expectHeartParity(f.database, period);
}

const contextsOn = async (f: Fixture, date: string) =>
  (await expectHeartParity(f.database)).raw.flatMap(series =>
    series.days
      .filter(day => day.date === date)
      .flatMap(day => (day.activityContext ?? []).map(group => group.context)),
  );

test('workouts that arrive late, span midnight or several dates retire every date they touch', async () => {
  const f = await heartActivityFixture();
  try {
    await f.put(
      'late-cross',
      '2026-03-15T03:50:00Z',
      '2026-03-15T04:10:00Z',
      99,
    );
    await f.fill();
    await change(f, ['2026-03-06', '2026-03-07'], () =>
      f.workout('w-midnight-2', '2026-03-07T04:30:00Z', '2026-03-07T05:30:00Z'),
    );
    // A workout imported after its samples changes their context.
    expect(await contextsOn(f, '2026-03-11')).not.toContain('workout_overlap');
    await change(f, ['2026-03-11'], () =>
      f.workout('w-after', '2026-03-11T15:05:00Z', '2026-03-11T15:20:00Z'),
    );
    expect(await contextsOn(f, '2026-03-11')).toContain('workout_overlap');
    // A sample that starts on Mar 14 and ends after midnight overlaps a
    // workout that starts on Mar 15. Both dates are retired.
    await change(f, ['2026-03-14', '2026-03-15'], () =>
      f.workout('w-early', '2026-03-15T04:05:00Z', '2026-03-15T04:30:00Z'),
    );
    expect(await contextsOn(f, '2026-03-14')).toContain('workout_overlap');
    await change(f, ['2026-03-16', '2026-03-17'], () =>
      f.workout('w-days', '2026-03-16T12:00:00Z', '2026-03-18T02:00:00Z'),
    );
  } finally {
    f.close();
  }
});

test('changed, moved, deleted, stale and restored workouts and samples retire old and new dates', async () => {
  const f = await heartActivityFixture();
  try {
    await f.fill();
    await change(f, ['2026-03-03', '2026-03-16'], () =>
      f.workout('w-a', '2026-03-16T15:05:00Z', '2026-03-16T15:35:00Z'),
    );
    await change(f, ['2026-03-16'], () =>
      f.workout('w-a', '2026-03-16T15:05:00Z', '2026-03-16T15:06:00Z'),
    );
    await change(f, ['2026-03-08'], () =>
      f.records.delete('health_observation', 'w-dst'),
    );
    await change(f, ['2026-03-09'], () =>
      f.database.execute(
        `INSERT INTO transcript_artifact_staleness
        (transcript_id, artifact_kind, artifact_id, superseded_segment_id, current_segment_id, invalidated_at)
        VALUES ('synthetic', 'health_observation', 'w-adjacent', 'old', 'new', '2026-03-19')`,
      ),
    );
    await change(f, ['2026-03-09', '2026-03-12', '2026-03-13'], () =>
      f.database.execute(
        "UPDATE transcript_artifact_staleness SET artifact_id = 'w-next-day' WHERE artifact_id = 'w-adjacent'",
      ),
    );
    await change(f, ['2026-03-12', '2026-03-13'], () =>
      f.database.execute(
        "DELETE FROM transcript_artifact_staleness WHERE artifact_id = 'w-next-day'",
      ),
    );
    await change(f, ['2026-03-13'], () =>
      f.put('point-13', '2026-03-13T15:30:00Z', '2026-03-13T15:31:00Z', 60),
    );
  } finally {
    f.close();
  }
});

test('deletion leaves no stored group and an older catalog is read raw until refilled', async () => {
  const f = await heartActivityFixture();
  try {
    await f.fill();
    const orphans = () =>
      f.count(
        'health_quantity_day_heart WHERE date NOT IN (SELECT date FROM health_quantity_days)',
      );
    await f.database.execute(
      "DELETE FROM health_observations WHERE effective_at >= '2026-03-10T04:00:00.000Z' AND effective_at < '2026-03-13T04:00:00.000Z'",
    );
    expect(
      await f.count(
        "health_quantity_day_heart WHERE date BETWEEN '2026-03-10' AND '2026-03-12'",
      ),
    ).toBe(0);
    expect(await orphans()).toBe(0);
    await f.fill();
    await expectHeartParity(f.database);
    // An earlier catalog without groups or marker proof columns.
    await f.database.execute('DROP TABLE health_quantity_day_heart');
    expect((await expectHeartParity(f.database)).storedDates).toBe(0);
    await f.fill();
    expect((await expectHeartParity(f.database)).storedDates).toBe(18);
    await f.database.execute(
      'ALTER TABLE health_quantity_days DROP COLUMN heart_ingested_key',
    );
    expect((await expectHeartParity(f.database)).storedDates).toBe(0);
    await f.fill();
    expect((await expectHeartParity(f.database)).storedDates).toBe(18);
    await f.records.deleteAllLocalData();
    expect(await f.count('health_quantity_day_heart')).toBe(0);
    await expectHeartParity(f.database);
  } finally {
    f.close();
  }
});

test('an interrupted fill resumes and mixed stored and raw dates stay exact', async () => {
  const f = await heartActivityFixture();
  try {
    let batches = 0;
    const first = await fillHealthQuantityDayTotals(f.database, {
      ...fillOptions,
      active: () => batches === 0,
      yieldBetweenBatches: async () => {
        batches++;
      },
    });
    expect(first.batches).toBe(1);
    const partial = await expectHeartParity(f.database);
    expect(partial.storedDates).toBeGreaterThan(0);
    expect(partial.storedDates).toBeLessThan(18);
    for (const period of Object.values(heartWindows))
      await expectHeartParity(f.database, period);
    await f.fill();
    expect((await expectHeartParity(f.database)).storedDates).toBe(18);
  } finally {
    f.close();
  }
});
