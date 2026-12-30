import { pairRows } from '../../../../test-support/pairRows';
import { createHealthContextReader } from '../reader';
import { readHealthContextTopics } from '../topicReader';
import {
  expectHeartParity,
  heartActivityFixture,
  heartWindows,
} from '../testSupport/heartActivityDayFixture';

const topics = ['measurements', 'activity'] as const;

/** A partial restore can leave any derived table or column missing on a
 * warm connection. Each case drops one, keeps the warm reader and asks for
 * a period that the reader has not cached yet. */
const damage = [
  'DROP TABLE health_quantity_day_heart',
  ...['maximum', 'context', 'samples', 'minimum', 'reach', 'ingested_key'].map(
    column => `ALTER TABLE health_quantity_day_heart DROP COLUMN ${column}`,
  ),
  ...['heart_reach', 'heart_ingested_key', 'newest_ingested_key'].map(
    column => `ALTER TABLE health_quantity_days DROP COLUMN ${column}`,
  ),
  // The workout guards reference heart_reach. A restore can lose them too.
  'DROP TRIGGER health_quantity_days_staleness_insert',
  ...['maximum', 'latest', 'first_at'].map(
    column => `ALTER TABLE health_quantity_day_totals DROP COLUMN ${column}`,
  ),
];

describe('reads after a partial restore', () => {
  test.each(pairRows(damage, ['single', 'shared'] as const))(
    'fall back to raw rows and recover after a refill: %s (%s topic reads)',
    async (statement, path) => {
      const f = await heartActivityFixture();
      try {
        const read = createHealthContextReader(f.database);
        const get = (
          reader: typeof read,
          period: (typeof heartWindows)[string],
        ) =>
          path === 'shared'
            ? readHealthContextTopics(reader, period, [...topics])
            : reader(period, [...topics]);
        const fresh = (period: (typeof heartWindows)[string]) =>
          get(createHealthContextReader(f.database), period);
        const baseline = JSON.stringify(await fresh(heartWindows.whole));
        const other = JSON.stringify(await fresh(heartWindows.earlyCutoff));
        await f.fill();
        // Warm the reader on another period, then damage the catalog.
        await get(read, heartWindows.noWorkout);
        // SQLite refuses to drop a column that a trigger still names, so
        // drop the guards first where the restore would have lost them.
        if (statement.includes('heart_reach'))
          for (const { name } of (
            await f.database.execute(
              "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'health_quantity_days_*'",
            )
          ).rows)
            await f.database.execute(`DROP TRIGGER ${String(name)}`);
        await f.database.execute(statement);
        expect(JSON.stringify(await get(read, heartWindows.whole))).toBe(
          baseline,
        );
        expect((await expectHeartParity(f.database)).storedDates).toBe(0);
        // The next fill rebuilds the catalog. The same reader then reads
        // stored dates for a period it has not cached and stays exact.
        await f.fill();
        expect((await expectHeartParity(f.database)).storedDates).toBe(18);
        expect(JSON.stringify(await get(read, heartWindows.earlyCutoff))).toBe(
          other,
        );
      } finally {
        f.close();
      }
    },
  );
});

test('an unrelated SQL error is not hidden by the raw fallback', async () => {
  const f = await heartActivityFixture();
  try {
    await f.fill();
    const read = createHealthContextReader({
      ...f.database,
      transaction: work =>
        f.database.transaction(tx =>
          work({
            ...tx,
            execute: async (sql, params) => {
              if (sql.includes('workouts AS MATERIALIZED'))
                throw new Error('disk I/O error');
              return tx.execute(sql, params);
            },
          }),
        ),
    });
    await expect(read(heartWindows.whole, ['measurements'])).rejects.toThrow(
      'disk I/O error',
    );
  } finally {
    f.close();
  }
});
