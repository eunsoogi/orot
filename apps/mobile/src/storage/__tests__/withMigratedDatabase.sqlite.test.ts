import { runMigrations, type SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';

jest.mock('@orot/storage', () => {
  const actual =
    jest.requireActual<typeof import('@orot/storage')>('@orot/storage');
  return { ...actual, runMigrations: jest.fn(actual.runMigrations) };
});

const fs = require('node:fs') as { existsSync(path: string): boolean };

test('two simultaneous migrated connections use independent databases and retire on callback exit', async () => {
  let closed: SqlDatabase | undefined;
  let first = '';
  let second = '';
  await withMigratedDatabase(
    async left => {
      closed = left.database;
      first = left.filename;
      await left.database.execute(
        'CREATE TABLE fixture_isolation (id INTEGER)',
      );
      await left.database.execute('INSERT INTO fixture_isolation VALUES (1)');
      await withMigratedDatabase(
        async right => {
          second = right.filename;
          expect(right.filename).not.toBe(left.filename);
          await expect(
            right.database.execute('SELECT id FROM fixture_isolation'),
          ).rejects.toThrow();
          await right.database.execute(
            'CREATE TABLE fixture_isolation (id INTEGER)',
          );
          await right.database.execute(
            'INSERT INTO fixture_isolation VALUES (2)',
          );
          expect(
            (await right.database.execute('SELECT id FROM fixture_isolation'))
              .rows,
          ).toEqual([{ id: 2 }]);
          expect(
            (await left.database.execute('SELECT id FROM fixture_isolation'))
              .rows,
          ).toEqual([{ id: 1 }]);
        },
        { file: true },
      );
      expect(fs.existsSync(second)).toBe(false);
      expect(fs.existsSync(first)).toBe(true);
    },
    { file: true },
  );
  expect(fs.existsSync(first)).toBe(false);
  await expect(closed!.execute('SELECT 1')).rejects.toThrow();
});

test('a rejected callback closes and removes only its own fixture', async () => {
  const error = new Error('synthetic callback failure');
  let owned:
    Parameters<Parameters<typeof withMigratedDatabase>[0]>[0] | undefined;
  await expect(
    withMigratedDatabase(
      async fixture => {
        owned = fixture;
        throw error;
      },
      { file: true },
    ),
  ).rejects.toBe(error);
  expect(fs.existsSync(owned!.filename)).toBe(false);
  await expect(owned!.database.execute('SELECT 1')).rejects.toThrow();
});

test('failed migration closes the connection without invoking the test body', async () => {
  const error = new Error('synthetic migration failure');
  let rejected: SqlDatabase | undefined;
  jest.mocked(runMigrations).mockImplementationOnce(async database => {
    rejected = database;
    throw error;
  });
  const use = jest.fn();
  await expect(withMigratedDatabase(use)).rejects.toBe(error);
  expect(use).not.toHaveBeenCalled();
  await expect(rejected!.execute('SELECT 1')).rejects.toThrow();
});
