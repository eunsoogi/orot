import type { SqlExecutor } from '@orot/storage';
import { createHealthContextReader } from '../reader';
import { projectHealthContext } from '../projection';
import { healthContextRevision } from '../scope';
import { readHealthQuantityContext } from '../quantityQuery';
import { fillHealthQuantityDayTotals } from '../quantityDayFill';
import type { HealthContextWindow } from '../types';
import { healthContextDays } from '../window';
import {
  expectRawParity,
  fillOptions,
  observation,
  quantityFixture,
  timeZone,
  window,
} from '../testSupport/quantityDayFixture';

const complete = {
  fromInclusive: '2026-03-02T05:00:00Z',
  toExclusive: '2026-03-15T04:00:00Z',
  timeZone,
};

/** Use the production statement and bindings, counting inputs to the raw
 * ranking instead of projecting the result. No elapsed-time gate in CI. */
async function rawInputs(database: SqlExecutor, period: HealthContextWindow) {
  const days = healthContextDays(period);
  const counts: number[] = [];
  for (const family of ['measurements', 'activity'] as const) {
    const probe: SqlExecutor = {
      async execute(sql, params) {
        const plan = await database.execute(
          `EXPLAIN QUERY PLAN ${sql}`,
          params,
        );
        expect(
          plan.rows.some(r =>
            /SEARCH r USING (?:COVERING )?INDEX/.test(String(r.detail)),
          ),
        ).toBe(true);
        expect(plan.rows.some(r => /SCAN r\b/.test(String(r.detail)))).toBe(
          false,
        );
        const end = sql.lastIndexOf('SELECT d.date, d.concept');
        expect(end).toBeGreaterThan(0);
        const result = await database.execute(
          sql.slice(0, end) + 'SELECT count(*) AS n FROM observations)',
          params,
        );
        counts.push(Number(result.rows[0]!.n));
        return database.execute(sql, params);
      },
    };
    await readHealthQuantityContext(
      probe,
      days,
      undefined,
      family,
      period.dataAvailableThrough,
      false,
      undefined,
      { timeZone: period.timeZone },
    );
  }
  return counts;
}

test('completed days skip raw observations and preserve every evidence byte and revision', async () => {
  const f = await quantityFixture();
  try {
    const topics = ['measurements', 'activity'] as const;
    const read = () =>
      Promise.all(
        topics.map(topic =>
          createHealthContextReader(f.database)(window, [topic]),
        ),
      );
    const raw = await read();
    const input = await rawInputs(f.database, complete);
    expect(input.every(n => n > 0)).toBe(true);
    expect(await f.fill()).toEqual({ storedDays: 19, batches: 2 });
    expect(await rawInputs(f.database, complete)).toEqual([0, 0]);
    const stored = await read();
    for (const [index, topic] of topics.entries()) {
      const scope = {
        kind: 'health_context_period' as const,
        version: 1 as const,
        topic,
        window,
      };
      expect(JSON.stringify(stored[index])).toBe(JSON.stringify(raw[index]));
      for (const detail of ['summary', 'weekly', 'daily'] as const)
        expect(
          JSON.stringify(projectHealthContext(stored[index]!, detail)),
        ).toBe(JSON.stringify(projectHealthContext(raw[index]!, detail)));
      expect(healthContextRevision(scope, stored[index]!)).toBe(
        healthContextRevision(scope, raw[index]!),
      );
    }
    await expectRawParity(f.database);
    await expectRawParity(f.database, complete);
    expect(
      healthContextDays(complete).some(
        d =>
          Date.parse(d.toExclusive) - Date.parse(d.fromInclusive) ===
          23 * 3600_000,
      ),
    ).toBe(true);
  } finally {
    f.close();
  }
});

test('another zone, partial days and an earlier ingestion cutoff are calculated from raw samples', async () => {
  const f = await quantityFixture();
  try {
    await f.fill();
    const cut = {
      ...complete,
      fromInclusive: '2026-03-03T15:00:00.0001Z',
      toExclusive: '2026-03-06T15:00:00.0001Z',
    };
    const earlier = {
      ...complete,
      dataAvailableThrough: '2026-03-19T00:00:00Z',
    };
    for (const period of [
      cut,
      earlier,
      { ...complete, timeZone: 'UTC' },
      // Identical boundaries are not proof of the requested time zone.
      { ...complete, timeZone: 'America/Toronto' },
    ]) {
      expect((await rawInputs(f.database, period)).every(n => n > 0)).toBe(
        true,
      );
      await expectRawParity(f.database, period);
    }
    const exact = {
      ...complete,
      dataAvailableThrough: '2026-03-19T00:00:00.0001Z',
    };
    expect(await rawInputs(f.database, exact)).toEqual([0, 0]);
    await expectRawParity(f.database, exact);
  } finally {
    f.close();
  }
});

test('the repeated hour on a 25-hour day is counted twice and the following midnight is excluded', async () => {
  const f = await quantityFixture();
  const period = {
    fromInclusive: '2026-11-01T04:00:00Z',
    toExclusive: '2026-11-02T05:00:00Z',
    timeZone,
  };
  try {
    await f.records.deleteAllLocalData();
    const put = (id: string, at: string, amount: number) =>
      f.records.put('health_observation', {
        ...observation(id, at, amount),
        ingestedAt: period.toExclusive,
      });
    await put('start', period.fromInclusive, 70);
    await put('first', '2026-11-01T01:30:00-04:00', 71);
    await put('second', '2026-11-01T01:30:00-05:00', 72);
    const result = await fillHealthQuantityDayTotals(f.database, {
      ...fillOptions,
      now: period.toExclusive,
    });
    expect(result.storedDays).toBe(1);
    await put('tomorrow', period.toExclusive, 90);
    expect(await rawInputs(f.database, period)).toEqual([0, 0]);
    expect(
      await f.count(
        'health_quantity_day_totals WHERE samples = 3 AND total = 213',
      ),
    ).toBe(1);
    await expectRawParity(f.database, period);
    await f.records.delete('health_observation', 'second');
    expect(await f.count('health_quantity_day_totals')).toBe(0);
    expect(await rawInputs(f.database, period)).toEqual([2, 0]);
    await expectRawParity(f.database, period);
  } finally {
    f.close();
  }
});

test('a pending, older or foreign SQLite build cannot supply a stored group', async () => {
  const f = await quantityFixture();
  try {
    await f.fill();
    for (const change of [
      "engine = 'previous'",
      'algorithm = 0',
      'newest_ingested_key = NULL',
    ]) {
      await f.database.execute(
        `UPDATE health_quantity_days SET ${change} WHERE date = '2026-03-04'`,
      );
      await f.database.execute(
        "UPDATE health_quantity_day_totals SET total = -1 WHERE date = '2026-03-04'",
      );
      expect((await rawInputs(f.database, complete)).every(n => n > 0)).toBe(
        true,
      );
      await expectRawParity(f.database);
      expect((await f.fill()).storedDays).toBe(1);
      expect(await rawInputs(f.database, complete)).toEqual([0, 0]);
      await expectRawParity(f.database);
    }
  } finally {
    f.close();
  }
});
