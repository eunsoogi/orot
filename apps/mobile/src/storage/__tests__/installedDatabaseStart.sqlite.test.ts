import '../../../test-support/mocks/conversationExecution';
import {
  openMigratedMemoryDatabase,
  withReopenableDatabase,
  type ReopenableFixture,
} from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { recording } from '../testSupport/schemaReuseTrace';
import {
  carryTriggerDefinitions,
  replaceTriggerDefinition,
  resumeTriggerDefinitions,
} from '../triggerDefinition';

/** Open the file as an app launch does, and return what its setup sent. */
async function launch(fixture: ReopenableFixture) {
  fixture.reopen();
  const { facade, calls } = recording(fixture.database);
  const owner = guardedNativeDatabase(facade);
  await completeCanonicalLocalStorageSetup(
    owner,
    createRecordRepository(owner),
    () => true,
  );
  return [...calls];
}

const triggers = async (database: SqlDatabase) =>
  (
    await database.execute(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
    )
  ).rows;

type Calls = Awaited<ReturnType<typeof launch>>;
/** Checks that compare a whole group of definitions with what the app expects:
 * the daily health totals before each of three setups, the two change logs of
 * the recent lists, and the finished schema. They are few and fixed. */
const groupCheck =
  /rootpage|tap_schema_cookie|name, sql FROM main\.sqlite_master WHERE name IN \(SELECT/u;

/** How often the setup got the stored text of each trigger. The schema did not
 * change, so the same reads still return the same rows. */
async function definitionReads(database: SqlDatabase, calls: Calls) {
  const reads = new Map<string, number>();
  let statements = 0;
  let groups = 0;
  for (const { sql, parameters } of calls) {
    if (!/sqlite_master/u.test(sql)) continue;
    if (groupCheck.test(sql)) {
      groups++;
      continue;
    }
    const { rows } = await database.execute(sql, parameters as never);
    const found = rows
      .map(row => String(row.sql))
      .filter(text => text.startsWith('CREATE TRIGGER'));
    if (found.length) statements++;
    for (const text of found) reads.set(text, (reads.get(text) ?? 0) + 1);
  }
  return { statements, groups, reads };
}

/** The two writes that close a summary whose source is gone. */
const repairs = (calls: Calls) =>
  calls.filter(({ sql }) =>
    /^\s*INSERT[\w\s]* INTO (saved_report_source_edits|conversation_invalid_summaries)\b/iu.test(
      sql,
    ),
  ).length;

test('starting an installed database reads each trigger once and repairs nothing', () =>
  withReopenableDatabase(async fixture => {
    await launch(fixture);
    const installed = await triggers(fixture.database);
    const calls = await launch(fixture);

    expect(await triggers(fixture.database)).toEqual(installed);
    const { statements, groups, reads } = await definitionReads(
      fixture.database,
      calls,
    );
    expect(reads.size).toBeGreaterThan(300);
    expect(
      [...reads].filter(([, count]) => count > 1).map(([text]) => text),
    ).toEqual([]);
    // Eight look-ups by name at most, then one for all the others.
    expect(statements).toBeLessThanOrEqual(9);
    expect(groups).toBeLessThanOrEqual(6);
    expect(repairs(calls)).toBe(0);
  }));

test('a changed and a missing trigger are back after the same start', () =>
  withReopenableDatabase(async fixture => {
    await launch(fixture);
    const { database } = fixture;
    const installed = await triggers(database);
    const [changed, missing] = [
      'conversation_completion_answer_removed',
      'conversation_summary_invalidated',
    ];
    const names = installed.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining([changed, missing]));
    await database.execute(`DROP TRIGGER ${missing}`);
    await database.execute(`DROP TRIGGER ${changed}`);
    await database.execute(
      `CREATE TRIGGER ${changed} AFTER DELETE ON conversation_artifacts BEGIN SELECT 1; END`,
    );

    await launch(fixture);
    expect(await triggers(fixture.database)).toEqual(installed);
  }));

test.each([
  ['a missing record', 'health_observation'],
  ['a missing reviewed memory', 'reviewed_memory'],
  ['a deleted visit question', 'visit_question'],
])('a summary over %s is closed by the same start', (_, kind) =>
  withReopenableDatabase(async fixture => {
    await launch(fixture);
    const { database } = fixture;
    // As restored or written while the deletion guards were not installed.
    await database.execute(
      "INSERT INTO source_deletion_tombstones (source_id) VALUES ('gone')",
    );
    const lineage = JSON.stringify({ inputLineage: 'complete' });
    await database.execute(
      "INSERT INTO symptom_summary_runs VALUES ('open', '2026-10-05T00:00:00.000Z', 'synthetic', ?)",
      [lineage],
    );
    await database.execute(
      "INSERT INTO symptom_summary_sources VALUES ('open', ?, 'gone')",
      [kind],
    );
    const closed = async () =>
      (
        await fixture.database.execute(
          'SELECT id FROM conversation_invalid_summaries',
        )
      ).rows;
    expect(await closed()).toEqual([]);

    expect(repairs(await launch(fixture))).toBe(2);
    expect(await closed()).toEqual([{ id: 'open' }]);
    const { rows } = await fixture.database.execute(
      'SELECT id FROM symptom_summary_runs',
    );
    expect(rows).toEqual([{ id: 'open' }]);
    // The next start finds it closed and only reads.
    expect(repairs(await launch(fixture))).toBe(0);
  }),
);

const name = 'synthetic_guard';
const guard = (value: number) =>
  `CREATE TRIGGER ${name} AFTER DELETE ON health_observations BEGIN SELECT ${value}; END`;

test('a definition from a rolled back transaction is not used again', async () => {
  const { database, close } = await openMigratedMemoryDatabase();
  const stored = async () =>
    (await triggers(database)).find(row => row.name === name)?.sql;
  try {
    await database.transaction(tx => replaceTriggerDefinition(tx, guard(1)));
    const stop = new Error('Synthetic stop.');
    await expect(
      database.transaction(async tx => {
        await replaceTriggerDefinition(tx, guard(2));
        // This reads the new definition, at a schema version that a later
        // transaction reaches again with other content.
        await replaceTriggerDefinition(tx, guard(2));
        throw stop;
      }),
    ).rejects.toBe(stop);
    expect(await stored()).toBe(guard(1));

    await database.transaction(async tx => {
      await tx.execute(`DROP TRIGGER ${name}`);
      await tx.execute(guard(3));
      await replaceTriggerDefinition(tx, guard(2));
      expect(
        (
          await tx.execute('SELECT sql FROM sqlite_master WHERE name = ?', [
            name,
          ])
        ).rows,
      ).toEqual([{ sql: guard(2) }]);
      // Any other statement can change the schema between two installers.
      await tx.execute(`DROP TRIGGER ${name}`);
      await replaceTriggerDefinition(tx, guard(2));
    });
    expect(await stored()).toBe(guard(2));
  } finally {
    await close();
  }
});

test('definitions handed to the next transaction count only for the same schema', async () => {
  const { database, close } = await openMigratedMemoryDatabase();
  const { facade, take } = recording(database);
  const install = () =>
    facade.transaction(async tx => {
      resumeTriggerDefinitions(facade, tx);
      await replaceTriggerDefinition(tx, guard(1));
    });
  const handOn = async () => {
    let carry = () => {};
    await facade.transaction(async tx => {
      await replaceTriggerDefinition(tx, guard(1));
      carry = carryTriggerDefinitions(facade, tx);
    });
    carry();
    take();
  };
  try {
    await install();
    await handOn();
    await install();
    expect(take().statements).toEqual(['PRAGMA schema_version']);

    await handOn();
    await database.execute(`DROP TRIGGER ${name}`);
    await install();
    expect((await triggers(database)).map(row => row.sql)).toContain(guard(1));
  } finally {
    await close();
  }
});
