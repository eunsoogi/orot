import type { SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { keptConnections } from '../testSupport/keptConnections';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

const words = async (database: SqlDatabase) =>
  (await database.execute('SELECT word FROM a')).rows.map(({ word }) => word);
const write = (word: string) => (database: SqlDatabase) =>
  database.execute('UPDATE a SET word = ?', [word]);

/** `seed` holds one table with one word. `renew` puts it back as `run`. */
async function withSeed(
  work: (files: {
    file: (name: string) => string;
    renew: () => void;
    connections: ReturnType<typeof keptConnections>;
  }) => Promise<void>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'kept-connections-'));
  const file = (name: string) => join(directory, `${name}.sqlite`);
  const connections = keptConnections(file('seed'));
  try {
    const seed = openSqliteTestDatabase(file('seed'));
    await seed.database.execute('CREATE TABLE a (word TEXT)');
    await seed.database.execute("INSERT INTO a VALUES ('seed')");
    seed.close();
    const renew = () => copyFileSync(file('seed'), file('run'));
    renew();
    await work({ file, renew, connections });
  } finally {
    connections.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test('a file that was put back is read anew on the same connection', () =>
  withSeed(async ({ file, renew, connections }) => {
    for (let use = 0; use < 3; use++) {
      renew();
      await connections.use(file('run'), async database => {
        expect(await words(database)).toEqual(['seed']);
        await write(`use ${use}`)(database);
        expect(await words(database)).toEqual([`use ${use}`]);
      });
    }
    expect(connections.opened()).toBe(1);
  }));

test('two files with the same number of commits are not taken for equal', () =>
  withSeed(async ({ file, renew, connections }) => {
    for (const word of ['one', 'two']) {
      renew();
      await connections.use(file('run'), write(word));
      copyFileSync(file('run'), file(word));
    }
    for (const word of ['one', 'two', 'one']) {
      copyFileSync(file(word), file('look'));
      expect(await connections.use(file('look'), words)).toEqual([word]);
    }
    expect(connections.opened()).toBe(2);
  }));

test.each<[string, (database: SqlDatabase) => Promise<unknown>]>([
  [
    'another schema',
    database => database.execute('CREATE TABLE later (word TEXT)'),
  ],
  ['another setting', database => database.execute('PRAGMA busy_timeout = 9')],
])('%s gets a new connection for the next file', async (_what, change) =>
  withSeed(async ({ file, renew, connections }) => {
    await connections.use(file('run'), change);
    renew();
    await connections.use(file('run'), async database => {
      const { rows } = await database.execute(
        "SELECT name FROM sqlite_master WHERE name = 'later'",
      );
      expect(rows).toEqual([]);
      expect(await words(database)).toEqual(['seed']);
    });
    expect(connections.opened()).toBe(2);
  }),
);

test('what is temporary is gone on the kept connection', () =>
  withSeed(async ({ file, renew, connections }) => {
    for (let use = 0; use < 2; use++) {
      renew();
      await connections.use(file('run'), async database => {
        const { rows } = await database.execute(
          'SELECT name FROM sqlite_temp_master',
        );
        expect(rows).toEqual([]);
        await database.execute('PRAGMA temp_store = MEMORY');
        for (const sql of [
          'CREATE TEMP TABLE mine (word TEXT)',
          'CREATE INDEX temp.by_word ON mine (word)',
          'CREATE TEMP TRIGGER noted AFTER UPDATE ON main.a BEGIN INSERT INTO mine VALUES (NEW.word); END',
          'CREATE TEMP VIEW both AS SELECT word FROM mine',
        ])
          await database.execute(sql);
        await write('noted')(database);
        expect((await database.execute('SELECT word FROM both')).rows).toEqual([
          { word: 'noted' },
        ]);
      });
    }
    expect(connections.opened()).toBe(1);
  }));

test('the counts of the last write are those of a new connection', () =>
  withSeed(async ({ file, renew, connections }) => {
    for (let use = 0; use < 2; use++) {
      renew();
      await connections.use(file('run'), async database => {
        const created = await database.execute('CREATE TEMP TABLE b (id)');
        expect(created.rowsAffected).toBe(0);
        const { rows } = await database.execute(
          'SELECT changes() AS changed, last_insert_rowid() AS inserted',
        );
        expect(rows).toEqual([{ changed: 0, inserted: 0 }]);
        await database.execute("INSERT INTO a VALUES ('one'), ('two')");
      });
    }
    expect(connections.opened()).toBe(1);
  }));

test('each use has its own database, and a late call of an earlier one fails', () =>
  withSeed(async ({ file, renew, connections }) => {
    let earlier: SqlDatabase | undefined;
    await connections.use(file('run'), async database => {
      earlier = database;
      // Nobody waits for this one. It must not reach the next file.
      write('waiting')(database).catch(() => {});
    });
    renew();
    await connections.use(file('run'), async database => {
      expect(database).not.toBe(earlier);
      await expect(write('late')(earlier!)).rejects.toThrow('not open');
      await expect(earlier!.transaction(async () => {})).rejects.toThrow(
        'not open',
      );
      expect(await words(database)).toEqual(['seed']);
    });
    expect(connections.opened()).toBe(1);
  }));

test('a file that is still open under its name gets a second connection', () =>
  withSeed(async ({ file, connections }) => {
    await connections.use(file('run'), async outer => {
      expect(await connections.use(file('run'), words)).toEqual(['seed']);
      expect(await words(outer)).toEqual(['seed']);
    });
    expect(connections.opened()).toBe(2);
  }));
