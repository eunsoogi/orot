import { reuseStatements } from '../../../test-support/reusedSqliteStatements';

type Row = Record<string, unknown>;
type Statement = {
  all(...values: unknown[]): Row[];
  run(...values: unknown[]): { changes: number | bigint };
  columns(): { name: string }[];
};
type Connection = {
  prepare(sql: string): Statement;
  exec(sql: string): void;
  close(): void;
};
type Prepare = (sql: string) => Statement;
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: { new (path: string): Connection; prototype: Connection };
};
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

let directory: string;
beforeEach(() => {
  directory = fs.mkdtempSync(join(tmpdir(), 'orot-reused-statements-'));
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

const schema = `
  CREATE TABLE entry(id INTEGER PRIMARY KEY, label TEXT UNIQUE);
  CREATE TABLE history(label TEXT);
  CREATE TRIGGER entry_added AFTER INSERT ON entry
    BEGIN INSERT INTO history VALUES (new.label); END;
  INSERT INTO entry(label) VALUES ('first');`;

/** Every statement text of the scenarios. Each one runs before and after a
 * change, so a reused statement was prepared under the old state. */
const calls: readonly (readonly [sql: string, ...values: unknown[]])[] = [
  ['SELECT * FROM entry ORDER BY id'],
  ['SELECT entry.* FROM entry ORDER BY id'],
  ['SELECT "entry" . * FROM entry ORDER BY id'],
  ['SELECT DISTINCT * FROM entry ORDER BY id'],
  ['\uFEFFSELECT * FROM entry ORDER BY id'],
  ['SELECT \uFEFFALL * FROM entry ORDER BY id'],
  ['SELECT CAST(1 AS a\uFEFF$p(/*)--*/1)) AS tag, * FROM entry ORDER BY id'],
  ['WITH a\uFEFF$p(")--") AS (SELECT 1) SELECT * FROM entry ORDER BY id'],
  ['SELECT a\uFEFF$p * 2 AS twice FROM (SELECT id AS a\uFEFF$p FROM entry)'],
  ['SELECT id FROM (\uFEFFSELECT * FROM entry) ORDER BY id'],
  ["SELECT '*', id * 2 AS twice, /* id */ * FROM entry ORDER BY id"],
  ["SELECT '*', (id) * 2 AS twice /* all, * */ FROM entry ORDER BY id"],
  ['SELECT id, label FROM entry ORDER BY id'],
  ['WITH kept AS (SELECT * FROM entry) SELECT * FROM kept ORDER BY id'],
  ['SELECT count(*) AS total FROM entry'],
  ['SELECT ? * 2 AS twice', 7],
  ['SELECT ?1 * 2 AS twice', { '?1': 7 }],
  ['SELECT :select * 2 AS twice', { ':select': 7 }],
  ['SELECT $p(--) AS tag, * FROM entry ORDER BY id', { '$p(--)': 'ok' }],
  ["SELECT coalesce(@p(/*), 'ok') AS tag, * FROM entry ORDER BY id"],
  [
    'SELECT $ns::p(a--b) AS tag, * FROM entry ORDER BY id',
    { '$ns::p(a--b)': 'ok' },
  ],
  ['SELECT label FROM history ORDER BY rowid'],
  ["INSERT INTO entry(label) VALUES ('returned') RETURNING *"],
  ["DELETE FROM entry WHERE label = 'returned'"],
  ["INSERT INTO entry(label) VALUES ('twice') RETURNING id * 2 AS twice, *"],
  ["DELETE FROM entry WHERE label = 'twice'"],
  ['UPDATE entry SET label=?RETURNING *', 'first'],
  ['UPDATE entry SET label=?1RETURNING *', { '?1': 'first' }],
  ['UPDATE entry SET label=:p(/*)RETURNING *', { ':p(/*)': 'first' }],
  ['UPDATE entry SET label=label \uFEFFRETURNING *'],
  ['INSERT INTO entry(label) VALUES (?)', 'added'],
  ['INSERT INTO entry(label) VALUES (?)'], // Not bound: stored as NULL.
  ["UPDATE entry SET label = label || '!' WHERE label = ?", 'added'],
  ['DELETE FROM entry WHERE label = ? OR label IS NULL', 'added!'],
  ['PRAGMA table_info(entry)'],
  ['PRAGMA foreign_keys'],
  ['PRAGMA foreign_keys = ON'],
  ['PRAGMA busy_timeout'],
  ['PRAGMA busy_timeout = 7'],
];

/** Runs a call as the test databases do and keeps a failure as its result. */
function outcome(prepare: Prepare, sql: string, values: unknown[]) {
  try {
    const statement = prepare(sql);
    if (statement.columns().length)
      return { rows: statement.all(...values).map(row => ({ ...row })) };
    return { changes: Number(statement.run(...values).changes) };
  } catch (error) {
    const { code, errcode, message } = error as Error & {
      code?: string;
      errcode?: number;
    };
    return { code, errcode, message };
  }
}

type Change = (own: Connection, other: Connection, prepare: Prepare) => void;
const changes: Record<string, Change> = {
  'a column added on the connection': own =>
    own.exec("ALTER TABLE entry ADD COLUMN note TEXT DEFAULT 'none'"),
  'a column added on another connection': (_own, other) =>
    other.exec("ALTER TABLE entry ADD COLUMN note TEXT DEFAULT 'none'"),
  'a renamed column': own =>
    own.exec('ALTER TABLE entry RENAME COLUMN label TO title'),
  'a column whose name changes its case': own =>
    own.exec('ALTER TABLE entry RENAME COLUMN label TO LABEL'),
  'a dropped trigger': own => own.exec('DROP TRIGGER entry_added'),
  'a trigger replaced on another connection': (_own, other) =>
    other.exec(`DROP TRIGGER entry_added;
      CREATE TRIGGER entry_refused BEFORE INSERT ON entry
        BEGIN SELECT RAISE(ABORT, 'refused'); END;`),
  'a dropped table': own => own.exec('DROP TABLE entry'),
  'a table made again with other columns': own =>
    own.exec('DROP TABLE entry; CREATE TABLE entry(label TEXT, id INTEGER);'),
  'a changed setting': own =>
    own.exec('PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 3;'),
  'a failed statement': (_own, _other, prepare) => {
    expect(
      outcome(prepare, 'INSERT INTO entry(label) VALUES (?)', ['first']),
    ).toMatchObject({ message: 'UNIQUE constraint failed: entry.label' });
  },
  'a statement refused by a lock': (own, other, prepare) => {
    own.exec('PRAGMA busy_timeout = 0');
    other.exec('BEGIN IMMEDIATE');
    expect(
      outcome(prepare, 'INSERT INTO entry(label) VALUES (?)', ['locked']),
    ).toMatchObject({ message: 'database is locked' });
    other.exec('COMMIT');
  },
  'a rolled back transaction': (own, _other, prepare) => {
    own.exec('BEGIN IMMEDIATE');
    own.exec('ALTER TABLE entry ADD COLUMN note TEXT');
    for (const [sql, ...values] of calls) outcome(prepare, sql, values);
    own.exec('ROLLBACK');
  },
  'a closed connection': own => own.close(),
};

/** All results of two rounds before the change and two after it. */
function results(change: Change, prepareWith: (own: Connection) => Prepare) {
  const file = join(directory, `${Math.random()}.sqlite`);
  const own = new DatabaseSync(file);
  own.exec(schema);
  const other = new DatabaseSync(file);
  const prepare = prepareWith(own);
  const seen: unknown[] = [];
  const round = () => {
    for (const [sql, ...values] of calls)
      seen.push([sql, outcome(prepare, sql, values)]);
  };
  round();
  round();
  change(own, other, prepare);
  // Everything the calls left behind is free for the other connection.
  other.exec('BEGIN EXCLUSIVE; COMMIT');
  round();
  round();
  other.close();
  try {
    own.close();
  } catch {
    // The scenario closed it.
  }
  // The file was closed: a new connection reads what the calls stored.
  const reopened = new DatabaseSync(file);
  const again = prepareWith(reopened);
  for (const [sql, ...values] of calls)
    seen.push([sql, outcome(again, sql, values)]);
  reopened.close();
  return seen;
}

test.each(Object.entries(changes))(
  'a reused statement gives the results of a new one after %s',
  (_name, change) => {
    const fresh = results(change, own => sql => own.prepare(sql));
    expect(results(change, own => reuseStatements(own))).toEqual(fresh);
    // Also when every text pushes another one out.
    expect(results(change, own => reuseStatements(own, 2))).toEqual(fresh);
  },
);
