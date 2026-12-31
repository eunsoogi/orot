import type { SqlDatabase } from '@orot/storage';
import {
  comparableCalls,
  noteCalls,
  reachOf,
} from '../testSupport/callsOfFlow';

const plainRead = 'SELECT 1';
/** Runs `flow` on a database that returns `rows` for each statement. */
async function callsOf(
  flow: (database: SqlDatabase) => Promise<unknown>,
  rows: (sql: string) => Record<string, unknown>[] = () => [],
  fixed: string[] = [],
) {
  const execute = async (sql: string) => ({
    rows: rows(sql),
    rowsAffected: 0,
  });
  const database = {
    execute,
    transaction: async (work: (tx: { execute: unknown }) => Promise<void>) =>
      work({ execute }),
  } as unknown as SqlDatabase;
  let position = 0;
  const { noted, watch, settled } = noteCalls(comparableCalls(fixed));
  await flow(
    watch(
      database,
      async () => (position += 1),
      () => {},
    ),
  );
  await settled();
  return noted;
}
const statement = (sql: string) => (database: SqlDatabase) =>
  database.execute(sql);
const asked = async (...run: Parameters<typeof callsOf>) =>
  (await callsOf(...run)).calls.map(call => call.asked);

test.each([
  [plainRead, true],
  ['\n  select id FROM a', true],
  ['PRAGMA schema_version', true],
  ['SELECT 1;\n ', true],
  ['PRAGMA schema_version ;', true],
  ['SELECT 1; DELETE FROM a', false],
  ['SELECT 1; SELECT 2;', false],
  ['SELECT 1;;', false],
  ["SELECT ';' AS a", false],
  ['PRAGMA schema_version; DELETE FROM a', false],
  ['PRAGMA user_version = 3', false],
  ['PRAGMA optimize', false],
  ['WITH a AS (SELECT 1) INSERT INTO b SELECT * FROM a', false],
  ['CREATE TABLE IF NOT EXISTS a (id)', false],
  ['DELETE FROM a WHERE 0', false],
])('%s: a plain read is %s', async (sql, plain) => {
  const { calls } = await callsOf(statement(sql));
  expect(calls).toMatchObject([{ plain }]);
});

test('a transaction is no plain read, even when it only reads', async () => {
  const { calls } = await callsOf(database =>
    database.transaction(async tx => {
      await tx.execute(plainRead);
    }),
  );
  expect(calls).toMatchObject([{ plain: false }]);
});

const id = (digit: number) => `1f200907-0684-6940-8000-1ac3273fb6e${digit}`;
const time = (second: number) => `2026-12-26T01:02:0${second}.004Z`;
const rowsOf = (first: number, second: number, at: number) => () => [
  { id: id(first), before: id(second), at: time(at) },
];

test('two runs ask and get the same, although IDs and times are new', async () => {
  const one = await asked(statement(plainRead), rowsOf(1, 2, 3));
  expect(await asked(statement(plainRead), rowsOf(7, 5, 6))).toEqual(one);
  // One ID twice is not the same as two IDs.
  expect(await asked(statement(plainRead), rowsOf(7, 7, 6))).not.toEqual(one);
});

test('an ID or a time from before the run stays as it is', async () => {
  const fixed = [id(1), id(3), time(3), time(4)];
  const one = await asked(statement(plainRead), rowsOf(1, 2, 3), fixed);
  for (const other of [rowsOf(3, 2, 3), rowsOf(1, 2, 4)])
    expect(await asked(statement(plainRead), other, fixed)).not.toEqual(one);
  expect(await asked(statement(plainRead), rowsOf(1, 4, 3), fixed)).toEqual(
    one,
  );
});

test.each<[string, string, Record<string, unknown>[]]>([
  ['statement', 'SELECT 2', []],
  ['number of rows', plainRead, [{}]],
  ['value', plainRead, [{ status: 'active' }]],
])('another %s is another answer', async (_what, sql, rows) => {
  const one = await asked(statement(plainRead));
  expect(await asked(statement(sql), () => rows)).not.toEqual(one);
});

test('the reach ends before a write and at a read that shows the deletion', async () => {
  const flow = async (database: SqlDatabase) => {
    for (const sql of [plainRead, 'SELECT 2', 'UPDATE a SET b = 1', plainRead])
      await database.execute(sql);
  };
  const without = await callsOf(flow);
  const same = await callsOf(flow);
  expect([1, 2, 3, 4, 5].map(from => reachOf(from, same, without))).toEqual([
    3, 3, 3, 5, 5,
  ]);
  const shown = await callsOf(flow, sql => (sql === 'SELECT 2' ? [{}] : []));
  expect(reachOf(1, shown, without)).toBe(2);
});

test('a call that the flow does not wait for is noted too', async () => {
  const { calls } = await callsOf(async database => {
    database.execute(plainRead).catch(() => {});
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.asked).not.toBe('unfinished');
});
