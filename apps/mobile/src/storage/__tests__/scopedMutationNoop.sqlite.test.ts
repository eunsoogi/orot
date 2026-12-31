import {
  arm,
  check,
  fixture,
  inside,
  outside,
  observation,
} from '../testSupport/scopedMutationWitnessFixture';

test.each([
  'ignored insert',
  'ignored insert then outside edit',
  'mixed ignored and actual outside insert',
  'ignored update',
] as const)('only committed actual scope event counts: %s', async mode => {
  const f = await fixture();
  try {
    if (mode === 'ignored update')
      await f.database.execute(
        "CREATE TRIGGER synthetic_ignore_update BEFORE UPDATE ON health_observations WHEN OLD.id='synthetic-inside' BEGIN SELECT RAISE(IGNORE); END",
      );
    const a = await arm(f.database);
    if (mode === 'ignored update') {
      await f.database.execute(
        "UPDATE health_observations SET recorded_at='2035-01-01T05:00:00Z' WHERE id=?",
        [inside.id],
      );
    } else if (mode === 'mixed ignored and actual outside insert') {
      const added = observation('synthetic-added', outside.effectiveAt);
      if (!added.recordedAt)
        throw new Error('Synthetic recorded time missing.');
      await f.database.execute(
        'INSERT OR IGNORE INTO health_observations SELECT id,effective_at,recorded_at,ingested_at,payload_json FROM health_observations WHERE id=? UNION ALL SELECT ?,?,?,?,?',
        [
          inside.id,
          added.id,
          added.effectiveAt,
          added.recordedAt,
          added.ingestedAt,
          JSON.stringify(added),
        ],
      );
      expect(await f.repository.get('health_observation', added.id)).toEqual(
        added,
      );
    } else {
      await f.database.execute(
        'INSERT OR IGNORE INTO health_observations SELECT * FROM health_observations WHERE id=?',
        [inside.id],
      );
      if (mode === 'ignored insert then outside edit')
        await f.repository.put(
          'health_observation',
          observation(outside.id, outside.effectiveAt, 90),
        );
    }
    expect(await f.repository.get('health_observation', inside.id)).toEqual(
      inside,
    );
    expect(
      (
        await f.database.execute(
          'SELECT recorded_at FROM health_observations WHERE id=?',
          [inside.id],
        )
      ).rows,
    ).toEqual([{ recorded_at: inside.recordedAt }]);
    expect(await check(a, f.database)).toBe('current');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
