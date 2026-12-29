import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { savedResultLine } from '../savedResultLine';
import type { SqlExecutor, SqlValue } from '@orot/storage';

const parentIndex =
  'CREATE INDEX conversation_artifact_source_identity ON conversation_artifact_sources (record_kind, record_id)';
const rootsSql =
  'SELECT value FROM json_each(?1) UNION ALL SELECT value FROM json_each(?2) UNION ALL SELECT value FROM json_each(?1)';
const flags = {
  marked: "l.id = 't007' OR l.id GLOB 'generated_summary:*'",
  barred: 'a.id IS NULL OR s.hidden <> 0',
};

function members(values: readonly string[]) {
  return [...values].sort((a, b) =>
    (typeof a + ':' + String(a)).localeCompare(typeof b + ':' + String(b)),
  );
}

/** Minimal SQLite catalog for the actual product's checked-line query. Rows
 * are synthetic graph identities, not real saved outputs or health data. */
async function graph(catalogs: boolean, dense: boolean, archive = 0) {
  const f = openSqliteTestDatabase(':memory:');
  const db = f.database;
  try {
    for (const statement of [
      'CREATE TABLE conversation_artifacts (id TEXT PRIMARY KEY, session_id TEXT)',
      'CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, hidden INTEGER)',
      'CREATE TABLE conversation_artifact_sources (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id))',
      parentIndex,
      'CREATE TABLE symptom_summary_runs (id TEXT PRIMARY KEY)',
      'CREATE TABLE symptom_summary_sources (summary_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (summary_id, record_kind, record_id))',
      'CREATE TABLE conversation_voice_deliveries (id TEXT PRIMARY KEY, marker_id TEXT NOT NULL, from_order INTEGER NOT NULL, from_part INTEGER)',
      'CREATE TABLE conversation_voice_delivery_sources (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, revision TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id, revision)) WITHOUT ROWID',
    ])
      await db.execute(statement);
    if (catalogs)
      for (const statement of [
        'CREATE TABLE research_artifacts (id INTEGER PRIMARY KEY)',
        'CREATE TABLE research_artifact_invalid (id INTEGER PRIMARY KEY)',
        'CREATE TABLE research_artifact_sources (artifact_id INTEGER NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id))',
        'CREATE TABLE saved_memory_sources (record_id TEXT NOT NULL, record_kind TEXT NOT NULL, memory_id TEXT NOT NULL, PRIMARY KEY (record_id, record_kind, memory_id)) WITHOUT ROWID',
        'CREATE INDEX saved_memory_sources_memory ON saved_memory_sources (memory_id)',
      ])
        await db.execute(statement);
    const ids = Array.from(
      { length: 96 },
      (_, i) => 't' + String(i).padStart(3, '0'),
    );
    await db.execute(
      "INSERT INTO conversation_artifact_sessions VALUES ('selected',0),('hidden',1)",
    );
    await db.execute(
      "INSERT INTO conversation_artifacts SELECT value,'selected' FROM json_each(?)",
      [JSON.stringify(ids)],
    );
    await db.execute(
      `INSERT INTO conversation_artifact_sources
       SELECT a.id,'generated_conversation',b.id
       FROM conversation_artifacts a CROSS JOIN conversation_artifacts b
       WHERE b.id<a.id ${dense ? '' : 'AND CAST(substr(a.id,2) AS INTEGER)-CAST(substr(b.id,2) AS INTEGER)<=4'}`,
    );
    if (archive)
      await db.execute(`WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<63)
      INSERT INTO conversation_artifact_sources SELECT printf('u%03d',a.i),'generated_conversation',printf('u%03d',b.i)
      FROM n a CROSS JOIN n b WHERE b.i<a.i AND (a.i-b.i<=${archive})`);
    return { ...f, ids };
  } catch (error) {
    f.close();
    throw error;
  }
}

async function branches(db: SqlExecutor, catalogs: boolean) {
  await db.execute(
    "INSERT INTO conversation_artifacts VALUES ('outside','hidden'),('unrelated','selected')",
  );
  await db.execute(`INSERT INTO conversation_artifact_sources VALUES
    ('t095','generated_summary','summary'),
    ('t095','generated_conversation','outside'),
    ('outside','generated_conversation','t000'),
    ('outside','generated_conversation','missing'),
    ('unrelated','generated_conversation','unrelated-target'),
    ('t095','generated_conversation','1'),
    ('1','generated_conversation','numeric-text-parent'),
    ('t095','generated_conversation','Case'),
    ('Case','generated_conversation','upper-case-parent')`);
  await db.execute("INSERT INTO symptom_summary_runs VALUES ('summary')");
  await db.execute(
    "INSERT INTO symptom_summary_sources VALUES ('summary','generated_conversation','outside'),('summary','generated_conversation','other-arm')",
  );
  await db.execute(
    "INSERT INTO conversation_artifact_sources VALUES ('other-arm','generated_conversation','other-arm-parent')",
  );
  if (catalogs) {
    await db.execute(
      "INSERT INTO symptom_summary_sources VALUES ('summary','generated_research','research-1')",
    );
    await db.execute('INSERT INTO research_artifacts VALUES (1)');
    await db.execute(
      "INSERT INTO research_artifact_sources VALUES (1,'reviewed_memory','memory')",
    );
    await db.execute(
      "INSERT INTO saved_memory_sources VALUES ('summary','generated_summary','memory'),('memory-parent','generated_conversation','memory')",
    );
  }
  await db.execute(
    "INSERT INTO conversation_voice_deliveries VALUES ('voice-delivery:before','voice-end:live-test',1,1),('voice-delivery:after','voice-end:live-test',7,1)",
  );
  await db.execute(
    "INSERT INTO conversation_voice_delivery_sources VALUES ('voice-delivery:before','generated_conversation','voice-parent','r'),('voice-delivery:after','generated_conversation','voice-excluded','r')",
  );
}

async function checked(
  db: SqlExecutor,
  values: SqlValue[],
  optimized: boolean,
) {
  const calls: { query: string; bindings?: SqlValue[] }[] = [];
  const observed: SqlExecutor = {
    execute(query, bindings) {
      calls.push({ query, bindings });
      return db.execute(query, bindings);
    },
  };
  const result = await (
    await savedResultLine(observed)
  ).check(rootsSql, values, flags);
  expect(calls).toHaveLength(2);
  expect(calls[1]?.bindings).toEqual(values);
  expect(calls[1]?.query.split(rootsSql)).toHaveLength(2);
  expect(calls[1]?.query.includes('seedSealed(complete)')).toBe(optimized);
  return {
    line: members(result.line),
    marked: members(result.found.marked),
    barred: members(result.found.barred),
  };
}

const valuesFor = (
  first: readonly unknown[],
  second: readonly unknown[] = [],
) => [JSON.stringify(first), JSON.stringify(second)];

test.each([
  { dense: true, catalogs: true, archive: 0 },
  { dense: true, catalogs: true, archive: 1 },
  { dense: true, catalogs: true, archive: 63 },
  { dense: false, catalogs: false, archive: 63 },
])(
  'checked lineage matches exact stock traversal: $dense/$catalogs/$archive',
  async ({ dense, catalogs, archive }) => {
    const f = await graph(catalogs, dense, archive);
    const db = f.database;
    try {
      const initial = [
        valuesFor(f.ids),
        valuesFor(f.ids.slice(-4)),
        valuesFor([]),
      ];
      const optimized = await Promise.all(
        initial.map(values => checked(db, values, true)),
      );
      expect(optimized[0]?.line).toEqual(f.ids);
      expect(optimized[1]?.line).toEqual(f.ids);
      expect(optimized[2]?.line).toEqual([]);
      await db.execute('DROP INDEX conversation_artifact_source_identity');
      for (const [i, values] of initial.entries())
        expect(await checked(db, values, false)).toEqual(optimized[i]);
      await db.execute(parentIndex);
      await branches(db, catalogs);
      const withBranches = [
        valuesFor([...f.ids, 'voice-end:live-test#1@5', 1, 'case']),
        valuesFor(f.ids.slice(-4), [
          'voice-end:live-test#1@5',
          'missing',
          null,
          1,
          'case',
        ]),
      ];
      const precise = await Promise.all(
        withBranches.map(values => checked(db, values, true)),
      );
      for (const result of precise) {
        expect(result.line).toEqual(
          expect.arrayContaining([
            'outside',
            'other-arm-parent',
            'missing',
            'generated_summary:summary',
            'voice-delivery:before',
            'voice-parent',
            'numeric-text-parent',
            'upper-case-parent',
            1,
            '1',
            'Case',
            'case',
          ]),
        );
        expect(result.line).not.toContain('unrelated-target');
        expect(result.line).not.toContain('voice-excluded');
        if (catalogs)
          expect(result.line).toEqual(
            expect.arrayContaining([
              'generated_research:research-1',
              'reviewed_memory:memory',
              'memory-parent',
            ]),
          );
      }
      await db.execute('DROP INDEX conversation_artifact_source_identity');
      for (const [i, values] of withBranches.entries())
        expect(await checked(db, values, false)).toEqual(precise[i]);
    } finally {
      f.close();
    }
  },
);

test.each([
  { root: 1, target: '1' },
  { root: 'case', target: 'Case' },
])(
  'a target cannot be proved present by a distinct typed/case root: $target',
  async ({ root, target }) => {
    const f = await graph(false, true);
    try {
      // Every other target is already a root. The exact target is the sole
      // outsider, so a false positive membership shortcut would omit it.
      await f.database.execute(
        "INSERT INTO conversation_artifact_sources VALUES ('t095','generated_conversation',?), (?,'generated_conversation','t000')",
        [target, target],
      );
      const values = valuesFor([...f.ids, root]);
      const optimized = await checked(f.database, values, true);
      expect(optimized.line).toContain(root);
      expect(optimized.line).toContain(target);
      await f.database.execute(
        'DROP INDEX conversation_artifact_source_identity',
      );
      expect(await checked(f.database, values, false)).toEqual(optimized);
    } finally {
      f.close();
    }
  },
);
