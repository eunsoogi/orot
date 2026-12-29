import {
  arm,
  check,
  fixture,
  inside,
  outside,
  rules,
} from '../testSupport/scopedMutationWitnessFixture';

test('an actual hidden trigger replacement is not a proved outside event', async () => {
  const f = await fixture();
  try {
    await f.database
      .execute(`CREATE TRIGGER synthetic_hidden_replace AFTER INSERT ON unknown_records BEGIN
    INSERT OR REPLACE INTO health_observations SELECT '${inside.id}',effective_at,recorded_at,ingested_at,json_set(payload_json,'$.id','${inside.id}') FROM health_observations WHERE id='${outside.id}'; END`);
    const a = await arm(f.database, [
      ...rules(),
      { table: 'unknown_records', kind: 'irrelevant' },
    ]);
    await f.database.execute(
      "INSERT INTO unknown_records VALUES ('synthetic-trigger')",
    );
    expect(
      (
        await f.database.execute(
          'SELECT effective_at FROM health_observations WHERE id=?',
          [inside.id],
        )
      ).rows,
    ).toEqual([{ effective_at: outside.effectiveAt }]);
    expect(await check(a, f.database)).not.toBe('current');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test.each([
  'same owner unrelated kind',
  'owner switch ABA',
  'target kind ABA',
] as const)('correlated OLD/NEW marker update: %s', async mode => {
  const f = await fixture();
  try {
    await f.database.execute(
      'CREATE TABLE IF NOT EXISTS typed_deletion_markers (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (marker_table, source_id, kind))',
    );
    await f.database.execute(
      "INSERT INTO typed_deletion_markers VALUES ('saved_agent_memory','inside','symptom_entry')",
    );
    const a = await arm(f.database, [
      {
        table: 'typed_deletion_markers',
        kind: 'relevant',
        parameters: ['inside', 'health_observation'],
        matches: (row, bind) => `${row}.source_id=${bind(0)}`,
        updates: (old, next, bind) =>
          `((${old}.source_id IS NOT ${next}.source_id) AND (${old}.source_id=${bind(0)} OR ${next}.source_id=${bind(0)})) OR ((${old}.source_id=${bind(0)} AND ${old}.kind=${bind(1)}) <> (${next}.source_id=${bind(0)} AND ${next}.kind=${bind(1)}))`,
      },
    ]);
    if (mode === 'same owner unrelated kind')
      await f.database.execute(
        "UPDATE typed_deletion_markers SET kind='dose_event' WHERE source_id='inside'",
      );
    if (mode === 'owner switch ABA') {
      await f.database.execute(
        "UPDATE typed_deletion_markers SET source_id='outside' WHERE source_id='inside'",
      );
      await f.database.execute(
        "UPDATE typed_deletion_markers SET source_id='inside' WHERE source_id='outside'",
      );
    }
    if (mode === 'target kind ABA') {
      await f.database.execute(
        "UPDATE typed_deletion_markers SET kind='health_observation' WHERE source_id='inside'",
      );
      await f.database.execute(
        "UPDATE typed_deletion_markers SET kind='symptom_entry' WHERE source_id='inside'",
      );
    }
    expect(
      (
        await f.database.execute(
          'SELECT source_id,kind FROM typed_deletion_markers',
        )
      ).rows,
    ).toEqual([
      {
        source_id: 'inside',
        kind:
          mode === 'same owner unrelated kind' ? 'dose_event' : 'symptom_entry',
      },
    ]);
    expect(await check(a, f.database)).toBe(
      mode === 'same owner unrelated kind' ? 'current' : 'changed',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
