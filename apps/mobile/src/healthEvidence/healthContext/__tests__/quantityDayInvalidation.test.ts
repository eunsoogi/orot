import {
  createHealthContextReader,
  HealthContextChangedError,
} from '../reader';
import {
  expectRawParity,
  observation,
  quantityFixture,
  window,
} from '../testSupport/quantityDayFixture';

test('first import has no daily insert trigger and a lost guard forces raw reads until refill', async () => {
  const f = await quantityFixture();
  try {
    const installed = () =>
      f.count(
        "sqlite_master WHERE type = 'trigger' AND name = 'health_quantity_days_observation_insert'",
      );
    expect(await installed()).toBe(0);
    await f.fill();
    expect(await installed()).toBe(1);
    await f.database.execute(
      'DROP TRIGGER health_quantity_days_observation_insert',
    );
    await f.records.put(
      'health_observation',
      observation('late-without-guard', '2026-03-03T16:00:00.005Z', 140.5),
    );
    // The late sample falls outside the newest batch. Reinstalling the
    // trigger alone must not make that old total authoritative again.
    expect(await f.count('health_quantity_days')).toBe(19);
    await expectRawParity(f.database);
    expect((await f.fill()).storedDays).toBe(19);
    expect(await installed()).toBe(1);
    await expectRawParity(f.database);
  } finally {
    f.close();
  }
});

test('late imports, moves, corrections and restored records invalidate exactly the dates they touch', async () => {
  const f = await quantityFixture();
  try {
    await f.fill();
    const change = async (dates: string[], mutate: () => Promise<unknown>) => {
      const remaining = () =>
        f.count(
          `health_quantity_days WHERE date IN (${dates.map(date => `'${date}'`).join(',')})`,
        );
      expect(await remaining()).toBe(dates.length);
      await mutate();
      expect(await remaining()).toBe(0);
      expect(await f.count('health_quantity_days')).toBe(19 - dates.length);
      await expectRawParity(f.database);
      expect((await f.fill()).storedDays).toBe(dates.length);
      await expectRawParity(f.database);
    };
    const put = (at: string, amount: number) =>
      f.records.put('health_observation', observation('arrival', at, amount));
    await change(['2026-03-03'], () => put('2026-03-03T16:00:00.0001Z', 140.5));
    await change(['2026-03-03'], () => put('2026-03-03T16:00:00.0001Z', 64));
    await change(['2026-03-03', '2026-03-06'], () =>
      put('2026-03-06T16:00:00Z', 75),
    );
    await change(['2026-03-06'], () =>
      f.records.delete('health_observation', 'arrival'),
    );
    // A completed empty date can acquire its first sample and then lose it.
    await change(['2026-03-17'], () => put('2026-03-17T05:00:00Z', 93));
    await change(['2026-03-12'], () =>
      f.database.execute(
        `INSERT INTO transcript_artifact_staleness
        (transcript_id, artifact_kind, artifact_id, superseded_segment_id, current_segment_id, invalidated_at)
        VALUES ('synthetic', 'health_observation', 'mass-11', 'old', 'new', '2026-03-19')`,
      ),
    );
    await change(['2026-03-12', '2026-03-07'], () =>
      f.database.execute(
        "UPDATE transcript_artifact_staleness SET artifact_id = 'step-6' WHERE artifact_id = 'mass-11'",
      ),
    );
    await change(['2026-03-07'], () =>
      f.database.execute(
        "DELETE FROM transcript_artifact_staleness WHERE artifact_id = 'step-6'",
      ),
    );
  } finally {
    f.close();
  }
});

test('record, period and full deletion remove stored values in the deleting transaction', async () => {
  const f = await quantityFixture();
  try {
    await f.fill();
    const totalsOn = (date: string) =>
      f.count(`health_quantity_day_totals WHERE date = '${date}'`);
    expect(await totalsOn('2026-03-07')).toBeGreaterThan(0);
    await f.records.delete('health_observation', 'step-6');
    expect(await totalsOn('2026-03-07')).toBe(0);
    await expectRawParity(f.database);
    await f.fill();
    // Reimport the same ID with a new value after deletion.
    await f.records.put(
      'health_observation',
      observation('step-6', '2026-03-07T06:00:00Z', 5, 'step_count'),
    );
    expect(await totalsOn('2026-03-07')).toBe(0);
    await expectRawParity(f.database);
    await f.fill();
    const remove =
      "DELETE FROM health_observations WHERE effective_at >= '2026-03-10T04:00:00.000Z' AND effective_at < '2026-03-13T04:00:00.000Z'";
    const before = await totalsOn('2026-03-10');
    expect(before).toBeGreaterThan(0);
    await expect(
      f.database.transaction(async tx => {
        await tx.execute(remove);
        const remaining = await tx.execute(
          "SELECT 1 FROM health_quantity_day_totals WHERE date BETWEEN '2026-03-10' AND '2026-03-12'",
        );
        expect(remaining.rows).toHaveLength(0);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await totalsOn('2026-03-10')).toBe(before);
    await f.database.execute(remove);
    for (const date of ['2026-03-10', '2026-03-11', '2026-03-12'])
      expect(await totalsOn(date)).toBe(0);
    await f.fill();
    await expectRawParity(f.database);
    expect(
      await f.count(
        'health_quantity_day_totals WHERE date NOT IN (SELECT date FROM health_quantity_days)',
      ),
    ).toBe(0);
    await f.records.deleteAllLocalData();
    expect(await f.count('health_quantity_days')).toBe(0);
    expect(await f.count('health_quantity_day_totals')).toBe(0);
    await expectRawParity(f.database);
  } finally {
    f.close();
  }
});

test.each(['change', 'cancel'] as const)(
  'a %s during a stored read cannot publish a stale report',
  async mode => {
    const f = await quantityFixture();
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
                  sql.includes('missing_days AS MATERIALIZED')
                ) {
                  interrupted = true;
                  if (mode === 'cancel') controller.abort();
                  else
                    await tx.execute(
                      "DELETE FROM health_observations WHERE id = 'step-6'",
                    );
                }
                return result;
              },
            }),
          ),
      });
      await expect(
        read(window, ['activity'], controller.signal),
      ).rejects.toThrow(
        mode === 'change' ? HealthContextChangedError : 'cancelled',
      );
      expect(interrupted).toBe(true);
      const current = await read(window, ['activity']);
      expect(current).toEqual(
        await createHealthContextReader(f.database)(window, ['activity']),
      );
      await expectRawParity(f.database);
    } finally {
      f.close();
    }
  },
);
