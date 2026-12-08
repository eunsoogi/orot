import { openEncryptedStorage } from '../src';
import type { SqlDatabase } from '../src';
import { openMigrationSqlite } from './migrationSqliteDatabase';

declare const require: (specifier: string) => unknown;

interface TestFileSystem {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
}

interface TestOs {
  tmpdir(): string;
}

interface TestPath {
  join(...parts: string[]): string;
}

const { mkdtempSync, rmSync } = require('node:fs') as TestFileSystem;
const { tmpdir } = require('node:os') as TestOs;
const { join } = require('node:path') as TestPath;

function createOptions(database: SqlDatabase) {
  return {
    name: 'orot-migration-test.db',
    keyStore: {
      async getSecret() {
        return 'ab'.repeat(32);
      },
      async setSecret() {},
    },
    randomBytes(target: Uint8Array) {
      target.fill(1);
    },
    openDatabase() {
      return database;
    },
  };
}

const legacyRecord = {
  id: 'legacy-note',
  effectiveAt: '2026-01-01T00:00:00Z',
  recordedAt: '2026-01-01T00:00:00Z',
  ingestedAt: '2026-01-01T00:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  sourceKind: 'user_note',
  title: 'Synthetic legacy note',
};

test.each(['committed', 'failed'] as const)(
  'actual upgrade activity spans the old-store transaction only: %s',
  async (outcome) => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-schema-activity-'));
    const path = join(directory, 'database.sqlite');
    const original = openMigrationSqlite(path);
    await original.database.execute(
      'CREATE TABLE records (record_type TEXT NOT NULL, payload_json TEXT NOT NULL)',
    );
    await original.database.execute(
      'INSERT INTO records (record_type, payload_json) VALUES (?, ?)',
      ['source_record', JSON.stringify(legacyRecord)],
    );
    original.close();

    const connection = openMigrationSqlite(path);
    const observeUpgrade = jest.fn();
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const database: SqlDatabase = {
      execute: connection.database.execute,
      transaction: (operation) =>
        connection.database.transaction((tx) =>
          operation({
            ...tx,
            async execute(sql, binds) {
              if (sql === 'PRAGMA user_version = 22') {
                enter();
                await held;
                if (outcome === 'failed') throw new Error('Synthetic migration I/O failure.');
              }
              return tx.execute(sql, binds);
            },
          }),
        ),
    };
    const open = (owner: SqlDatabase) =>
      openEncryptedStorage({
        ...createOptions(owner),
        databaseFileState: async () => 'present',
        observeUpgrade,
      });
    const launch = open(database).then(
      (repository) => ({ repository }),
      (error) => ({ error }),
    );
    try {
      await Promise.race([
        entered,
        launch.then(() => {
          throw new Error('Migration did not reach its pending write.');
        }),
      ]);
      expect(observeUpgrade.mock.calls).toEqual([[true]]);
      release();
      const result = await launch;
      expect(observeUpgrade.mock.calls).toEqual([[true], [false]]);
      if (outcome === 'failed') {
        expect(result).toEqual({ error: new Error('Synthetic migration I/O failure.') });
        expect((await database.execute('PRAGMA user_version')).rows[0].user_version).toBe(0);
        expect((await database.execute('SELECT record_type FROM records')).rows).toHaveLength(1);
        return;
      }
      if (!('repository' in result)) throw result.error;
      expect(await result.repository.get('source_record', legacyRecord.id)).toEqual(legacyRecord);
      observeUpgrade.mockClear();
      const subsequent = await open(database);
      expect(observeUpgrade).not.toHaveBeenCalled();
      expect(await subsequent.get('source_record', legacyRecord.id)).toEqual(legacyRecord);
    } finally {
      release();
      await launch;
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test.each(['missing', 'present'] as const)(
  'no upgrade activity for an empty %s store',
  async (fileState) => {
    const connection = openMigrationSqlite(':memory:');
    const observeUpgrade = jest.fn();
    try {
      const options = createOptions(connection.database);
      await openEncryptedStorage({
        ...options,
        keyStore: {
          ...options.keyStore,
          getDatabaseInitializationState: async () => 'pending' as const,
        },
        databaseFileState: async () => fileState,
        observeUpgrade,
      });
      expect(observeUpgrade).not.toHaveBeenCalled();
      expect((await connection.database.execute('PRAGMA user_version')).rows[0].user_version).toBe(
        22,
      );
    } finally {
      connection.close();
    }
  },
);
