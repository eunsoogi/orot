import { protectedSqlRead } from '../guardedMutationBoundary';
import {
  canonicalFixture,
  rules,
} from '../testSupport/scopedDerivedCounterFixture';
import { arm, check } from '../testSupport/scopedMutationWitnessFixture';
import {
  acquireIndependentReadEpoch,
  settledRecordMutation,
} from '../protectedReadLease';

test.each(['table-info', 'index-info', 'setter', 'ddl'] as const)(
  'actual stock catalog observation is independent of source scope: %s',
  async mode => {
    const f = await canonicalFixture();
    const a = await arm(f.database, rules);
    const prior = acquireIndependentReadEpoch(f.database);
    try {
      const before = settledRecordMutation(f.database);
      expect(prior?.current()).toBe(true);
      expect(await check(a, f.database)).toBe('current');
      if (mode === 'table-info') {
        const sql = 'PRAGMA table_info(conversation_requests)';
        await f.database.transaction(async tx => {
          const { rows } = await tx.execute(sql);
          expect(rows.map(row => row.name)).toEqual(
            expect.arrayContaining([
              'id',
              'session_id',
              'status',
              'session_version',
            ]),
          );
        });
        const direct = await f.database.execute(sql);
        expect(direct.rows.map(row => row.name)).toContain('session_version');
      } else if (mode === 'index-info') {
        const sql = 'PRAGMA index_info(conversation_tool_dependency_source)';
        const expected = [
          'record_id',
          'record_kind',
          'session_id',
          'run_id',
          'call_id',
        ];
        await f.database.transaction(async tx => {
          expect((await tx.execute(sql)).rows.map(row => row.name)).toEqual(
            expected,
          );
        });
        expect(
          (await f.database.execute(sql)).rows.map(row => row.name),
        ).toEqual(expected);
      } else if (mode === 'setter') {
        await f.database.execute('PRAGMA recursive_triggers = OFF');
      } else {
        await f.database.transaction(async tx => {
          await tx.execute(
            'CREATE TABLE synthetic_scoped_catalog_control (id INTEGER PRIMARY KEY)',
          );
        });
      }
      const catalog = mode === 'table-info' || mode === 'index-info';
      expect(await check(a, f.database)).toBe(
        catalog ? 'current' : 'unavailable',
      );
      if (catalog) {
        expect(settledRecordMutation(f.database)).toBe(before);
        expect(prior?.current()).toBe(true);
      } else {
        expect(prior?.current()).toBe(false);
      }
    } finally {
      prior?.dispose();
      await a.witness.dispose();
      f.close();
    }
  },
);

test.each([
  'PRAGMA table_info(conversation_requests);',
  'PRAGMA table_info(conversation_requests) -- suffix',
  'PRAGMA index_info(/* comment */ conversation_tool_dependency_source)',
  'PRAGMA table_info = conversation_requests',
  'PRAGMA table_info(conversation_requests) = 1',
  'PRAGMA temp.table_info(conversation_requests)',
  'PRAGMA table_info("conversation_requests")',
  'PRAGMA table_info(conversation_requests.extra)',
  'PRAGMA table_xinfo(conversation_requests)',
  'PRAGMA schema_version = 1',
  'PRAGMA recursive_triggers = OFF',
  'CREATE TABLE synthetic (id INTEGER)',
])('non-stock catalog or actual control is not a guarded read: %s', sql => {
  expect(protectedSqlRead(sql)).toBe(false);
});
