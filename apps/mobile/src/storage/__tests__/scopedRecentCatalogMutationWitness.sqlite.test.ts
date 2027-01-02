import {
  canonicalFixture,
  rules,
} from '../testSupport/scopedDerivedCounterFixture';
import {
  arm,
  check,
  inside,
  outside,
} from '../testSupport/scopedMutationWitnessFixture';
import { createScopedRecordMutationWitness } from '../scopedRecordMutationWitness';
import { writeAgentMemoryDeletionMarkers } from '../agentMemoryDeletionMarkers';

test.each([
  'outside marker',
  'raw increment',
  'raw ABA',
  'raw unchanged',
  'outside marker plus raw increment',
] as const)('exact Recent revision source accounting: %s', async mode => {
  const f = await canonicalFixture();
  try {
    const { database } = f;
    const before = (
      await database.execute('SELECT revision FROM recent_catalog_revision_v1')
    ).rows[0]?.revision;
    const a = await arm(database, rules);
    if (
      mode === 'outside marker' ||
      mode === 'outside marker plus raw increment'
    ) {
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
    if (
      mode === 'raw increment' ||
      mode === 'raw ABA' ||
      mode === 'outside marker plus raw increment'
    )
      await database.execute(
        'UPDATE recent_catalog_revision_v1 SET revision=revision+1 WHERE singleton=1',
      );
    if (mode === 'raw ABA')
      await database.execute(
        'UPDATE recent_catalog_revision_v1 SET revision=revision-1 WHERE singleton=1',
      );
    if (mode === 'raw unchanged')
      await database.execute(
        'UPDATE recent_catalog_revision_v1 SET revision=revision WHERE singleton=1',
      );
    const after = (
      await database.execute('SELECT revision FROM recent_catalog_revision_v1')
    ).rows[0]?.revision;
    if (mode === 'outside marker') expect(after).toBe(Number(before) + 1);
    if (mode === 'raw ABA' || mode === 'raw unchanged')
      expect(after).toBe(before);
    expect(await check(a, database)).toBe(
      mode === 'outside marker' ? 'current' : 'unavailable',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('two exact scopes share actual derived event accounting and cleanup', async () => {
  const f = await canonicalFixture();
  try {
    const { database } = f;
    const a = await arm(database, rules);
    const b = await arm(database, rules);
    await database.transaction(async tx => {
      expect(
        await writeAgentMemoryDeletionMarkers(
          tx,
          new Set([outside.id]),
          new Map([[outside.id, ['health_observation']]]),
        ),
      ).toBe(true);
    });
    expect(await check(a, database)).toBe('current');
    expect(await check(b, database)).toBe('current');
    await a.witness.dispose();
    expect(await check(b, database)).toBe('current');
    await database.execute(
      'UPDATE recent_catalog_revision_v1 SET revision=revision+1 WHERE singleton=1',
    );
    await database.execute(
      'UPDATE recent_catalog_revision_v1 SET revision=revision-1 WHERE singleton=1',
    );
    expect(await check(b, database)).toBe('unavailable');
    expect(await f.repository.get('health_observation', inside.id)).toEqual(
      inside,
    );
    await b.witness.dispose();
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

test.each([
  'irrelevant declaration',
  'changed exact trigger',
  'extra counter trigger',
] as const)('Recent revision unsupported evidence: %s', async mode => {
  const f = await canonicalFixture();
  try {
    const { database } = f;
    if (mode === 'changed exact trigger') {
      await database.execute(
        'DROP TRIGGER recent_catalog_revision_v1_agent_memory_removed_sources_insert',
      );
      await database.execute(
        'CREATE TRIGGER recent_catalog_revision_v1_agent_memory_removed_sources_insert AFTER INSERT ON agent_memory_removed_sources BEGIN SELECT 1; END',
      );
    }
    if (mode === 'extra counter trigger')
      await database.execute(
        'CREATE TRIGGER synthetic_recent_counter AFTER INSERT ON health_observations BEGIN UPDATE recent_catalog_revision_v1 SET revision=revision+1; END',
      );
    await database.transaction(async tx => {
      expect(
        await createScopedRecordMutationWitness(
          database,
          tx,
          mode === 'irrelevant declaration'
            ? [{ table: 'recent_catalog_revision_v1', kind: 'irrelevant' }]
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
