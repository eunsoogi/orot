import { ensureHealthContextGeneration } from '../generation';
import { provePreinstalledHealthGeneration } from '../preinstalledHealthGeneration';
import { readHealthQuantityContext } from '../quantityQuery';
import {
  expectRawParity,
  observation,
  quantityFixture,
  window,
} from '../testSupport/quantityDayFixture';
import { healthContextDays } from '../window';

type Fixture = Awaited<ReturnType<typeof quantityFixture>>;

async function changeWithoutUpdateGuard(f: Fixture) {
  await f.database.execute(
    'DROP TRIGGER health_quantity_days_observation_update',
  );
  await f.records.put(
    'health_observation',
    observation('mass-11', '2026-03-12T08:00:00Z', 123, 'weight'),
  );
}

async function measurements({ database }: Fixture) {
  const args = [
    database,
    healthContextDays(window),
    undefined,
    'measurements',
    window.dataAvailableThrough,
  ] as const;
  const raw = await readHealthQuantityContext(...args);
  const stored = await readHealthQuantityContext(...args, false, undefined, {
    timeZone: window.timeZone,
  });
  return {
    raw: raw.series.length,
    stored: stored.series.length,
    identical: JSON.stringify(raw) === JSON.stringify(stored),
  };
}

// A restored completion marker proves neither that its groups survived nor
// that a mutation was observed while the database was incomplete.
test.each(['totals table', 'update trigger'])(
  'rebuilds every date after losing the %s and reads raw until refilled',
  async kind => {
    const f = await quantityFixture();
    try {
      expect((await f.fill()).storedDays).toBe(19);
      if (kind === 'totals table')
        await f.database.execute('DROP TABLE health_quantity_day_totals');
      else await changeWithoutUpdateGuard(f);

      expect(await provePreinstalledHealthGeneration(f.database)).toBe(false);
      await f.database.transaction(ensureHealthContextGeneration);
      const recovered = {
        markers: await f.count('health_quantity_days'),
        totals: await f.count('health_quantity_day_totals'),
        before: await measurements(f),
        refilled: (await f.fill()).storedDays,
        after: await measurements(f),
      };
      const expected = { raw: 6, stored: 6, identical: true };
      expect(recovered).toEqual({
        markers: 0,
        totals: 0,
        before: expected,
        refilled: 19,
        after: expected,
      });
      await expectRawParity(f.database);
      expect((await f.fill()).storedDays).toBe(0);
    } finally {
      f.close();
    }
  },
);

test('unchanged startup preserves filled and empty dates and keeps the first insert lazy', async () => {
  const f = await quantityFixture();
  try {
    const stamp = () => f.database.execute('PRAGMA schema_version');
    const start = await stamp();
    await f.database.transaction(ensureHealthContextGeneration);
    expect(await stamp()).toEqual(start);
    expect(
      await f.count(
        "sqlite_master WHERE name='health_quantity_days_observation_insert'",
      ),
    ).toBe(0);
    await f.fill();
    const installed = await stamp();
    const totals = await f.count('health_quantity_day_totals');
    await f.database.transaction(ensureHealthContextGeneration);
    expect(await stamp()).toEqual(installed);
    expect(await f.count('health_quantity_days')).toBe(19);
    expect(await f.count('health_quantity_day_totals')).toBe(totals);
    expect(await f.fill()).toEqual({ storedDays: 0, batches: 0 });
    await expectRawParity(f.database);
  } finally {
    f.close();
  }
});

test('a failure during repair rolls back changes without certifying stale totals', async () => {
  const f = await quantityFixture();
  try {
    await f.fill();
    await changeWithoutUpdateGuard(f);
    const totals = await f.count('health_quantity_day_totals');
    await expect(
      f.database.transaction(tx =>
        ensureHealthContextGeneration({
          async execute(sql, args) {
            const result = await tx.execute(sql, args);
            if (
              sql.startsWith(
                'CREATE TRIGGER IF NOT EXISTS health_quantity_days_observation_update',
              )
            )
              throw new Error('interrupted repair');
            return result;
          },
        }),
      ),
    ).rejects.toThrow('interrupted repair');
    expect(await provePreinstalledHealthGeneration(f.database)).toBe(false);
    expect(await f.count('health_quantity_days')).toBe(19);
    expect(await f.count('health_quantity_day_totals')).toBe(totals);
    await expectRawParity(f.database);
    expect((await f.fill()).storedDays).toBe(19);
    await expectRawParity(f.database);
  } finally {
    f.close();
  }
});

test.each([
  'INDEX health_quantity_days_bucket_to',
  'TRIGGER health_quantity_days_emptied',
  'TRIGGER health_quantity_days_removed',
  'TRIGGER health_quantity_days_observation_delete',
  'TRIGGER health_quantity_days_staleness_insert',
  'TRIGGER health_quantity_days_staleness_update',
  'TRIGGER health_quantity_days_staleness_delete',
])('repairs a missing %s without keeping orphaned groups', async object => {
  const f = await quantityFixture();
  try {
    await f.fill();
    await f.database.execute('DROP ' + object);
    await f.database.transaction(ensureHealthContextGeneration);
    expect(await f.count('health_quantity_days')).toBe(0);
    expect(await f.count('health_quantity_day_totals')).toBe(0);
    await expectRawParity(f.database);
    expect((await f.fill()).storedDays).toBe(19);
    await expectRawParity(f.database);
  } finally {
    f.close();
  }
});

test.each(['health_quantity_day_totals', 'health_quantity_days'])(
  'falls back without a warm restart after loss of %s, including repair rollback',
  async name => {
    const f = await quantityFixture();
    try {
      await f.fill();
      await f.database.execute('DROP TABLE ' + name);
      await expectRawParity(f.database);
      await expect(
        f.database.transaction(async tx => {
          await ensureHealthContextGeneration(tx);
          throw new Error('repair aborted');
        }),
      ).rejects.toThrow('repair aborted');
      expect(await f.count(`sqlite_master WHERE name='${name}'`)).toBe(0);
      await expectRawParity(f.database);
      expect((await f.fill()).storedDays).toBe(19);
      await expectRawParity(f.database);
    } finally {
      f.close();
    }
  },
);

test('does not hide an unrelated query failure behind a raw retry', async () => {
  const execute = jest
    .fn()
    .mockRejectedValue(new Error('no such table: health_observations'));
  await expect(
    readHealthQuantityContext(
      { execute },
      healthContextDays(window),
      undefined,
      'activity',
      window.dataAvailableThrough,
      false,
      undefined,
      { timeZone: window.timeZone },
    ),
  ).rejects.toThrow('no such table: health_observations');
  expect(execute).toHaveBeenCalledTimes(1);
});

test.each(['update', 'insert'])(
  'a same-name no-op %s guard cannot preserve stale coverage',
  async event => {
    const f = await quantityFixture();
    try {
      await f.fill();
      const name = 'health_quantity_days_observation_' + event;
      await f.database.execute('DROP TRIGGER ' + name);
      await f.database.execute(
        'CREATE TRIGGER ' +
          name +
          ' AFTER ' +
          event +
          ' ON health_observations BEGIN SELECT 1; END',
      );
      await f.records.put(
        'health_observation',
        observation(
          event === 'update' ? 'mass-11' : 'new',
          '2026-03-12T08:00:00Z',
          123,
          'weight',
        ),
      );
      await expectRawParity(f.database);
      expect((await f.fill()).storedDays).toBe(19);
      expect(await provePreinstalledHealthGeneration(f.database)).toBe(true);
      await expectRawParity(f.database);
    } finally {
      f.close();
    }
  },
);
