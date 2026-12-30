import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

interface Bytes {
  readUInt32BE(offset: number): number;
  writeUInt32BE(value: number, offset: number): number;
}
const { closeSync, openSync, readSync, writeSync } = require('node:fs') as {
  closeSync(file: number): void;
  openSync(path: string, flags: string): number;
  readSync(
    file: number,
    into: Bytes,
    offset: number,
    length: number,
    at: number,
  ): number;
  writeSync(
    file: number,
    from: Bytes,
    offset: number,
    length: number,
    at: number,
  ): number;
};
const { Buffer } = require('node:buffer') as {
  Buffer: { alloc(size: number): Bytes };
};

/** Places in the header of a database file, from its documented format. */
const changeCounter = 24;
const schemaCookie = 40;
const versionValidFor = 92;
const headerSize = 100;

/** Connection settings that the storage code changes or that change what a
 * statement does. A connection with another value than a new one is not kept.
 *
 * `temp_store` is left out. The app sets it before each private sort, and it only
 * says where temporary tables are. Putting it back would make SQLite read the
 * whole schema again, which is what keeping a connection avoids. */
const settings = [
  'busy_timeout',
  'foreign_keys',
  'recursive_triggers',
  'defer_foreign_keys',
  'secure_delete',
  'query_only',
  'synchronous',
  'journal_mode',
  'locking_mode',
];

interface Kept {
  database: SqlDatabase;
  close(): void;
  /** The settings right after the connection was opened. */
  fresh: string;
  /** The schema that the connection has read. */
  cookie: number;
  /** A statement that changes no rows, such as a CREATE, reports the count of
   * the last one that did, also of an earlier use. This one puts the count back
   * to 0, as on a new connection. A temporary table would do it too, but SQLite
   * then compiles every kept statement again. */
  resetCount: string;
}

const onHeader = <T>(
  path: string,
  work: (file: number, header: Bytes) => T,
) => {
  const file = openSync(path, 'r+');
  try {
    const header = Buffer.alloc(headerSize);
    if (readSync(file, header, 0, headerSize, 0) !== headerSize)
      throw new Error('The database file has no header.');
    return work(file, header);
  } finally {
    closeSync(file);
  }
};
const cookieOf = (path: string) =>
  onHeader(path, (_file, header) => header.readUInt32BE(schemaCookie));

const settingsOf = async (database: SqlDatabase) => {
  const values: unknown[] = [];
  for (const name of settings)
    values.push((await database.execute(`PRAGMA ${name}`)).rows);
  return JSON.stringify(values);
};

/** Opens database files that a test replaces between its uses, without reading
 * the long schema again each time.
 *
 * All files must be copies of `seed` or copies of such copies. SQLite counts
 * each change of a schema in the file, so a file with the count of the seed has
 * the schema of the seed. A connection is only used again for such a file. Any
 * other file, and one that is still open under the same name, gets a new one.
 *
 * What a use left behind does not reach the next one: temporary tables go, a
 * connection with another setting is closed, and each use gets its own database
 * object, so that the app finds no state of an earlier owner. A late call of an
 * earlier use fails, as it does on a closed connection. */
export function keptConnections(seed: string) {
  const kept = new Map<string, Kept>();
  /** Above every counter that a file reaches by its own commits. */
  let replaced = 0x40000000;
  let seedCookie: number | undefined;
  let opened = 0;

  /** SQLite trusts its cached pages while the change counter of a file is the
   * same, and two copies with different rows can have the same one. */
  const markReplaced = (path: string) => {
    replaced += 0x10000;
    onHeader(path, (file, header) => {
      header.writeUInt32BE(replaced, changeCounter);
      header.writeUInt32BE(replaced, versionValidFor);
      for (const at of [changeCounter, versionValidFor])
        writeSync(file, header, at, 4, at);
    });
  };

  const take = async (path: string): Promise<Kept> => {
    seedCookie ??= cookieOf(seed);
    const cookie = cookieOf(path);
    const earlier = kept.get(path);
    kept.delete(path);
    if (earlier && earlier.cookie === cookie && cookie === seedCookie) {
      markReplaced(path);
      return earlier;
    }
    earlier?.close();
    const connection = openSqliteTestDatabase(path);
    opened += 1;
    try {
      // Only the order of the writes matters here, not a power loss.
      await connection.database.execute('PRAGMA synchronous = OFF');
      const fresh = await settingsOf(connection.database);
      // Without a trigger, so that there is no program to compile.
      const { rows } = await connection.database.execute(
        `SELECT name FROM sqlite_master WHERE type = 'table'
           AND name NOT LIKE 'sqlite%' AND sql NOT LIKE 'CREATE VIRTUAL%'
           AND name NOT IN (
             SELECT tbl_name FROM sqlite_master WHERE type = 'trigger'
           ) LIMIT 1`,
      );
      if (!rows[0]) throw new Error('Every table has a trigger.');
      const resetCount = `DELETE FROM main."${rows[0].name}" WHERE 0`;
      return { ...connection, fresh, cookie, resetCount };
    } catch (error) {
      connection.close();
      throw error;
    }
  };

  /** Keeps the connection for the next file, if it is like a new one. */
  const giveBack = async (path: string, connection: Kept) => {
    const { database } = connection;
    try {
      // This runs after every call that was already waiting.
      const { rows } = await database.execute(
        'SELECT type, name FROM sqlite_temp_master WHERE sql IS NOT NULL',
      );
      // A table takes its indexes and triggers with it, so they go first.
      for (const { type, name } of [...rows].reverse())
        await database.execute(`DROP ${type} temp."${name}"`);
      await database.execute(connection.resetCount);
      const clean =
        (await settingsOf(database)) === connection.fresh &&
        cookieOf(path) === seedCookie;
      if (clean && !kept.has(path)) {
        kept.set(path, connection);
        return;
      }
    } catch {
      // An unfinished transaction or a lost file. A new connection follows.
    }
    connection.close();
  };

  return {
    /** How many connections were opened, for the test of this module. */
    opened: () => opened,
    async use<R>(path: string, work: (database: SqlDatabase) => Promise<R>) {
      const connection = await take(path);
      let over = false;
      const late = () => Promise.reject(new Error('database is not open'));
      const own: SqlDatabase = {
        execute: (sql, parameters) =>
          over ? late() : connection.database.execute(sql, parameters),
        transaction: operation =>
          over ? late() : connection.database.transaction(operation),
      };
      try {
        return await work(own);
      } finally {
        over = true;
        await giveBack(path, connection);
      }
    },
    close() {
      for (const connection of kept.values()) connection.close();
      kept.clear();
    },
  };
}
