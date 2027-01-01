import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addMealPhotos,
  insertMeal,
  deleteMealRows,
  readMeal,
  runMigrations,
  type SqlDatabase,
} from '../src';
import { numberedHash, openVersion22MealDatabase } from './mealPhotoLimitFixture';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { hash, mealWith, photo } from './mealStorageSupport';

const PHOTO_ROWS = 'SELECT rowid, * FROM meal_photos ORDER BY rowid';
const MEAL_ROWS = 'SELECT * FROM meal_entries ORDER BY id';
const OTHER_SCHEMA =
  "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('trigger', 'index') AND name <> 'meal_photos_per_meal_limit' ORDER BY type, name";

const rowsOf = async (database: SqlDatabase, sql: string) => (await database.execute(sql)).rows;
const version = async (database: SqlDatabase) =>
  (await rowsOf(database, 'PRAGMA user_version'))[0]!.user_version;
const snapshot = async (database: SqlDatabase) => ({
  photos: await rowsOf(database, PHOTO_ROWS),
  meals: await rowsOf(database, MEAL_ROWS),
  schema: await rowsOf(database, OTHER_SCHEMA),
});

let directory: string;
let path: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orot-meal-photo-limit-'));
  path = join(directory, 'database.sqlite');
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

/** Runs the upgrade with a hook before each of its statements. */
function withStatementHook(database: SqlDatabase, before: (sql: string, index: number) => void) {
  let index = 0;
  const hooked: SqlDatabase = {
    ...database,
    transaction: (operation) =>
      database.transaction((transaction) =>
        operation({
          ...transaction,
          execute(sql, parameters) {
            before(sql, index++);
            return transaction.execute(sql, parameters);
          },
        }),
      ),
  };
  return hooked;
}

describe('lifting the five-photo limit of a version 22 database', () => {
  it('keeps every meal, photo, constraint, index and trigger, and then accepts more photos', async () => {
    const old = await openVersion22MealDatabase(path);
    const before = await snapshot(old.database);
    const { sixth } = old;
    await expect(
      old.database.execute(
        "INSERT INTO meal_photos SELECT 'x', meal_id, 4, 'x', NULL, payload_json FROM meal_photos WHERE meal_id = 'five' LIMIT 1",
      ),
    ).rejects.toThrow('A meal holds at most five photos.');
    old.close();

    const { database, close } = openSqliteTestDatabase(path);
    try {
      await runMigrations(database);
      expect(await version(database)).toBe(23);
      expect(await snapshot(database)).toEqual(before);
      expect(before.photos).toHaveLength(8);
      expect(
        await rowsOf(
          database,
          "SELECT name FROM sqlite_master WHERE name = 'meal_photos_per_meal_limit' OR name LIKE '%_v23'",
        ),
      ).toEqual([]);

      await addMealPhotos(database, 'five', [sixth]);
      expect((await readMeal(database, 'five'))!.photos.map((item) => item.order)).toEqual([
        0, 1, 2, 3, 4, 5,
      ]);
      const insert = (id: string, mealId: string, ordinal: unknown, key: string, asset: unknown) =>
        database.execute(
          "INSERT INTO meal_photos (id, meal_id, ordinal, content_hash, asset_local_id, payload_json) VALUES (?, ?, ?, ?, ?, '{}')",
          [id, mealId, ordinal as never, key, asset as never],
        );
      await expect(insert('a', 'five', 6, hash('0'), null)).rejects.toThrow(/UNIQUE.*content_hash/);
      await expect(insert('a', 'five', 6, 'new', 'asset-one')).rejects.toThrow(/UNIQUE.*asset/);
      await expect(insert('a', 'nobody', 0, 'new', null)).rejects.toThrow('Meal photo has no meal');
      for (const ordinal of [-1, 1.5, 'last'])
        await expect(insert('a', 'five', ordinal, 'new', null)).rejects.toThrow(/CHECK/);
      await database.execute("DELETE FROM meal_entries WHERE id = 'five'");
      expect(await rowsOf(database, "SELECT 1 FROM meal_photos WHERE meal_id = 'five'")).toEqual(
        [],
      );
    } finally {
      close();
    }
  });

  it('rolls back to the old data from a failure at any statement and completes on the next start', async () => {
    (await openVersion22MealDatabase(path)).close();
    const expected = openSqliteTestDatabase(path);
    const before = await snapshot(expected.database);
    expected.close();
    let failures = 0;
    for (let failAt = 0; ; failAt += 1) {
      const fixture = openSqliteTestDatabase(path);
      try {
        const upgrade = runMigrations(
          withStatementHook(fixture.database, (_sql, index) => {
            if (index === failAt) throw new Error('Synthetic interruption.');
          }),
        );
        const interrupted = await upgrade.then(
          () => false,
          (error: Error) => error.message === 'Synthetic interruption.',
        );
        expect(await snapshot(fixture.database)).toEqual(before);
        if (!interrupted) {
          expect(await version(fixture.database)).toBe(23);
          break;
        }
        failures += 1;
        expect(await version(fixture.database)).toBe(22);
        expect((await readMeal(fixture.database, 'five'))!.photos).toHaveLength(5);
      } finally {
        fixture.close();
      }
    }
    expect(failures).toBeGreaterThan(15);
  });

  it.each(['DELETE', 'WAL'])(
    'recovers a %s database whose app was killed after the old table was dropped',
    async (journal) => {
      const old = await openVersion22MealDatabase(path);
      await old.database.execute(`PRAGMA journal_mode = ${journal}`);
      const before = await snapshot(old.database);
      old.close();
      const killed = join(directory, 'killed.sqlite');
      const running = openSqliteTestDatabase(path);
      // Too small a page cache makes SQLite write unfinished pages to disk, as a large upgrade does.
      await running.database.execute('PRAGMA cache_size = 1');
      let journalCopied = false;
      await runMigrations(
        withStatementHook(running.database, (sql) => {
          if (!/^ALTER TABLE meal_photos_v23 RENAME/.test(sql)) return;
          copyFileSync(path, killed);
          for (const suffix of ['-journal', '-wal']) {
            if (!existsSync(path + suffix)) continue;
            copyFileSync(path + suffix, killed + suffix);
            journalCopied = true;
          }
        }),
      );
      running.close();
      expect(journalCopied).toBe(true);

      const reopened = openSqliteTestDatabase(killed);
      try {
        expect(await version(reopened.database)).toBe(22);
        expect(await snapshot(reopened.database)).toEqual(before);
        await runMigrations(reopened.database);
        expect(await version(reopened.database)).toBe(23);
        expect(await snapshot(reopened.database)).toEqual(before);
        expect(await rowsOf(reopened.database, 'PRAGMA integrity_check')).toEqual([
          { integrity_check: 'ok' },
        ]);
      } finally {
        reopened.close();
      }
    },
  );

  it('refuses to drop the old table when a copied row differs', async () => {
    const { database, close } = await openVersion22MealDatabase(path);
    const before = await snapshot(database);
    const lossy: SqlDatabase = {
      ...database,
      transaction: (operation) =>
        database.transaction((transaction) =>
          operation({
            ...transaction,
            async execute(sql, parameters) {
              const result = await transaction.execute(sql, parameters);
              if (sql.startsWith('INSERT INTO meal_photos_v23'))
                await transaction.execute(
                  "UPDATE meal_photos_v23 SET asset_local_id = NULL WHERE meal_id = 'one'",
                );
              return result;
            },
          }),
        ),
    };
    try {
      await expect(runMigrations(lossy)).rejects.toThrow('do not match the stored rows');
      expect(await version(database)).toBe(22);
      expect(await snapshot(database)).toEqual(before);
    } finally {
      close();
    }
  });

  it('leaves an updated database unchanged when it opens again, also after a restore', async () => {
    const old = await openVersion22MealDatabase(path);
    old.close();
    // A restored backup made by the previous version is upgraded like the original file.
    const restored = join(directory, 'restored.sqlite');
    copyFileSync(path, restored);
    let first: Awaited<ReturnType<typeof snapshot>> | undefined;
    for (const file of [path, path, restored]) {
      const { database, close } = openSqliteTestDatabase(file);
      try {
        await runMigrations(database);
        const now = await snapshot(database);
        first ??= now;
        expect(now).toEqual(first);
      } finally {
        close();
      }
    }
  });
});

it.each([6, 30, 100])('keeps %i photos of one meal in order after a restart', async (count) => {
  const first = openSqliteTestDatabase(path);
  await runMigrations(first.database);
  const photos = Array.from({ length: count }, (_, order) =>
    photo('many', order, numberedHash(order), { assetLocalId: `asset-${order}` }),
  );
  await insertMeal(first.database, mealWith('many', photos), photos);
  first.close();
  const { database, close } = openSqliteTestDatabase(path);
  try {
    await runMigrations(database);
    expect((await readMeal(database, 'many'))!.photos).toEqual(photos);
    await database.transaction(async (transaction) => {
      await deleteMealRows(transaction, ['many']);
    });
    expect(await readMeal(database, 'many')).toBeNull();
  } finally {
    close();
  }
});
