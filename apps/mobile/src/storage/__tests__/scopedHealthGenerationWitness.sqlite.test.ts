import { createScopedRecordMutationWitness } from '../scopedRecordMutationWitness';
import {
  arm,
  check,
  inside,
  outside,
  observation,
} from '../testSupport/scopedMutationWitnessFixture';
import {
  canonicalFixture,
  rules,
} from '../testSupport/scopedDerivedCounterFixture';
import { writeAgentMemoryDeletionMarkers } from '../agentMemoryDeletionMarkers';

test.each([
  'outside edit',
  'outside delete',
  'outside logical removal',
  'in-scope edit',
  'raw increment',
  'raw increment then edit',
  'counter ABA',
  'counter same',
  'counter delete and reinsert',
  'other connection',
] as const)('canonical generation event accounting: %s', async mode => {
  const f = await canonicalFixture();
  try {
    const { database, repository } = f;
    const before = (
      await database.execute(
        'SELECT mutations,deletions FROM health_context_generation',
      )
    ).rows[0]!;
    const a = await arm(database, rules);
    if (mode === 'outside edit' || mode === 'raw increment then edit')
      await repository.put(
        'health_observation',
        observation(outside.id, outside.effectiveAt, 90),
      );
    if (mode === 'outside delete')
      expect(await repository.delete('health_observation', outside.id)).toBe(
        true,
      );
    if (mode === 'outside logical removal') {
      await database.transaction(async tx => {
        expect(
          await writeAgentMemoryDeletionMarkers(
            tx,
            new Set([outside.id]),
            new Map([[outside.id, ['health_observation']]]),
          ),
        ).toBe(true);
      });
    }
    if (mode === 'in-scope edit')
      await repository.put(
        'health_observation',
        observation(inside.id, inside.effectiveAt, 90),
      );
    if (
      mode === 'raw increment' ||
      mode === 'raw increment then edit' ||
      mode === 'counter ABA'
    )
      await database.execute(
        'UPDATE health_context_generation SET mutations=mutations+1 WHERE singleton=1',
      );
    if (mode === 'counter ABA')
      await database.execute(
        'UPDATE health_context_generation SET mutations=mutations-1 WHERE singleton=1',
      );
    if (mode === 'counter same')
      await database.execute(
        'UPDATE health_context_generation SET mutations=mutations WHERE singleton=1',
      );
    if (mode === 'counter delete and reinsert') {
      if (
        typeof before.mutations !== 'number' ||
        typeof before.deletions !== 'number'
      )
        throw new Error('Expected canonical counters');
      await database.execute(
        'DELETE FROM health_context_generation WHERE singleton=1',
      );
      await database.execute(
        'INSERT INTO health_context_generation VALUES (1,?,?)',
        [before.mutations, before.deletions],
      );
    }
    if (mode === 'other connection')
      f.sibling.exec(
        'UPDATE health_context_generation SET mutations=mutations+1 WHERE singleton=1',
      );
    const now = (
      await database.execute(
        'SELECT mutations,deletions FROM health_context_generation',
      )
    ).rows[0]!;
    if (
      ['outside edit', 'outside delete', 'outside logical removal'].includes(
        mode,
      )
    ) {
      expect(now).toEqual({
        mutations: Number(before.mutations) + 1,
        deletions: Number(before.deletions) + (mode === 'outside edit' ? 0 : 1),
      });
      expect(await check(a, database)).toBe('current');
    } else if (mode === 'in-scope edit')
      expect(await check(a, database)).toBe('changed');
    else expect(await check(a, database)).toBe('unavailable');
    if (
      mode === 'counter ABA' ||
      mode === 'counter same' ||
      mode === 'counter delete and reinsert'
    )
      expect(now).toEqual(before);
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test.each([
  'missing canonical',
  'extra generation trigger',
  'implicit ignore trigger',
  'irrelevant declaration',
] as const)('no derived authority for %s', async mode => {
  const f = await canonicalFixture();
  try {
    const { database } = f;
    if (mode === 'missing canonical')
      await database.execute(
        'DROP TRIGGER health_context_health_observations_delete',
      );
    if (mode === 'extra generation trigger')
      await database.execute(
        'CREATE TRIGGER synthetic_extra_generation AFTER INSERT ON health_observations BEGIN UPDATE health_context_generation SET mutations=mutations+1; END',
      );
    if (mode === 'implicit ignore trigger')
      await database.execute(
        'CREATE TRIGGER synthetic_ignored_generation BEFORE UPDATE ON health_context_generation BEGIN SELECT RAISE(IGNORE); END',
      );
    await database.transaction(async tx => {
      expect(
        await createScopedRecordMutationWitness(
          database,
          tx,
          mode === 'irrelevant declaration'
            ? [{ table: 'health_context_generation', kind: 'irrelevant' }]
            : rules,
          () => true,
        ),
      ).toBeUndefined();
    });
    expect(
      (
        await database.execute(
          "SELECT name FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
        )
      ).rows,
    ).toEqual([]);
  } finally {
    f.close();
  }
});
