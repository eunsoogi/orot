import type { SqlDatabase, SqlExecutor, SqlResult } from '@orot/storage';
import {
  runICloudBackup,
  type ICloudBackupRunDependencies,
} from '../iCloudBackupRun';
import type { ExclusiveDatabaseSection } from '../../storage/exclusiveDatabaseSection';

jest.mock('@op-engineering/op-sqlite', () => ({ open: jest.fn() }));

const key = 'ab'.repeat(32);
const ready = {
  status: 'ready',
  token: 'token-1',
  directory: '/container/Application Support/ICloudBackup/Staging',
  name: 'database-snapshot.db',
  key,
};
const options = { userInitiated: true, allowsCellularAccess: false };

function fakeDatabase(answers: Record<string, SqlResult> = {}) {
  const statements: string[] = [];
  const database = {
    statements,
    execute: jest.fn(async (sql: string) => {
      statements.push(sql);
      if (answers[sql]) return answers[sql];
      if (sql.endsWith('user_version')) return { rows: [{ user_version: 22 }] };
      if (sql === 'PRAGMA quick_check')
        return { rows: [{ quick_check: 'ok' }] };
      return { rows: [] };
    }),
  };
  return database;
}

function snapshot(answers: Record<string, SqlResult> = {}) {
  return Object.assign(fakeDatabase(answers), {
    transaction: jest.fn(),
    closeAsync: jest.fn(async () => undefined),
  });
}

function setup(prepared: unknown = ready, opened = snapshot()) {
  const database = fakeDatabase();
  const native = {
    prepareBackup: jest.fn(async () => prepared),
    runBackup: jest.fn(async (): Promise<unknown> => ({
      status: 'committed',
      uploadedFiles: 3,
      reusedFiles: 9,
      skippedFiles: 1,
      maxFileBytes: 13_388_218_368,
      cleanup: 'done',
    })),
    discardBackup: jest.fn(async () => null),
  };
  // Marks where the exclusive section starts and ends among the statements.
  const exclusive = jest.fn(
    async <T>(work: (executor: SqlExecutor) => Promise<T>): Promise<T> => {
      database.statements.push('<exclusive>');
      try {
        return await work(database);
      } finally {
        database.statements.push('</exclusive>');
      }
    },
  );
  const dependencies: ICloudBackupRunDependencies = {
    native,
    database: async () => exclusive as ExclusiveDatabaseSection,
    openSnapshot: jest.fn(() => opened as unknown as SqlDatabase),
  };
  return { database, native, dependencies, opened, exclusive };
}

test('exports, verifies and then hands the snapshot to native upload', async () => {
  const { database, native, dependencies, opened, exclusive } = setup();
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'committed',
    uploadedFiles: 3,
    reusedFiles: 9,
    skippedFiles: 1,
    maxFileBytes: 13_388_218_368,
    cleanup: 'done',
  });
  // One exclusive section covers everything from the version read to DETACH.
  expect(exclusive).toHaveBeenCalledTimes(1);
  expect(database.statements).toEqual([
    '<exclusive>',
    'PRAGMA main.user_version',
    'PRAGMA database_list',
    `ATTACH DATABASE '${ready.directory}/${ready.name}' AS orot_icloud_backup_snapshot KEY '${key}'`,
    "SELECT sqlcipher_export('orot_icloud_backup_snapshot')",
    'PRAGMA orot_icloud_backup_snapshot.user_version = 22',
    'DETACH DATABASE orot_icloud_backup_snapshot',
    '</exclusive>',
  ]);
  expect(dependencies.openSnapshot).toHaveBeenCalledWith({
    token: ready.token,
    directory: ready.directory,
    name: ready.name,
    key,
  });
  expect(opened.statements).toEqual([
    'PRAGMA cipher_integrity_check',
    'PRAGMA quick_check',
    'PRAGMA main.user_version',
  ]);
  expect(opened.closeAsync).toHaveBeenCalled();
  expect(native.prepareBackup).toHaveBeenCalledWith(options);
  expect(native.runBackup).toHaveBeenCalledWith('token-1', 22, options);
  expect(native.discardBackup).not.toHaveBeenCalled();
});

test('skips the export when nothing changed', async () => {
  const { database, native, dependencies } = setup({ status: 'unchanged' });
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'unchanged',
  });
  expect(database.statements).toEqual([]);
  expect(native.runBackup).not.toHaveBeenCalled();
});

test('detaches and discards the copy when the export fails', async () => {
  const { database, native, dependencies } = setup();
  database.execute.mockImplementation(async (sql: string) => {
    database.statements.push(sql);
    if (sql.startsWith('SELECT sqlcipher_export')) throw new Error('busy');
    return { rows: [{ user_version: 22 }] };
  });
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'failed',
    code: 'failed',
  });
  expect(database.statements.slice(-2)).toEqual([
    'DETACH DATABASE orot_icloud_backup_snapshot',
    '</exclusive>',
  ]);
  expect(native.discardBackup).toHaveBeenCalledWith('token-1');
  expect(native.runBackup).not.toHaveBeenCalled();
});

test.each([
  ['cipher pages', { 'PRAGMA cipher_integrity_check': { rows: [{ e: 1 }] } }],
  ['corruption', { 'PRAGMA quick_check': { rows: [{ quick_check: 'bad' }] } }],
  [
    'schema version',
    { 'PRAGMA main.user_version': { rows: [{ user_version: 21 }] } },
  ],
])('never uploads a copy that fails the %s check', async (_, answers) => {
  const opened = snapshot(answers);
  const { native, dependencies } = setup(ready, opened);
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'failed',
    code: 'failed',
  });
  expect(opened.closeAsync).toHaveBeenCalled();
  expect(native.discardBackup).toHaveBeenCalledWith('token-1');
  expect(native.runBackup).not.toHaveBeenCalled();
});

test('refuses a malformed key or location before touching the database', async () => {
  for (const target of [
    { ...ready, key: "x'; DROP" },
    { ...ready, directory: 'relative' },
    { ...ready, name: '../db' },
  ]) {
    const { database, native, dependencies, exclusive } = setup(target);
    await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
      status: 'failed',
      code: 'failed',
    });
    expect(database.statements).toEqual([]);
    expect(exclusive).not.toHaveBeenCalled();
    expect(native.discardBackup).toHaveBeenCalledWith('token-1');
  }
});

test('reports native failure codes and rejects unknown ones', async () => {
  const { native, dependencies } = setup();
  native.prepareBackup.mockRejectedValueOnce({ code: 'icloudSignedOut' });
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'failed',
    code: 'icloudSignedOut',
  });
  native.runBackup.mockRejectedValueOnce({ code: 'quotaExceeded' });
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'failed',
    code: 'quotaExceeded',
  });
  native.runBackup.mockRejectedValueOnce({ code: 'available' });
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'failed',
    code: 'failed',
  });
  native.runBackup.mockResolvedValueOnce({ status: 'committed' });
  await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
    status: 'failed',
    code: 'failed',
  });
});

test('a committed result missing or mistyping a count is a failure', async () => {
  const { native, dependencies } = setup();
  const committed = {
    status: 'committed',
    uploadedFiles: 3,
    reusedFiles: 9,
    skippedFiles: 1,
    maxFileBytes: 13_388_218_368,
    cleanup: 'done',
  };
  for (const broken of [
    { skippedFiles: undefined },
    { skippedFiles: '1' },
    { maxFileBytes: undefined },
    { maxFileBytes: '13388218368' },
    { cleanup: 'later' },
  ]) {
    native.runBackup.mockResolvedValueOnce({ ...committed, ...broken });
    await expect(runICloudBackup(options, dependencies)).resolves.toEqual({
      status: 'failed',
      code: 'failed',
    });
  }
});

test('reports a binary without the module and shares a running backup', async () => {
  const { dependencies, native } = setup();
  await expect(
    runICloudBackup(options, { ...dependencies, native: undefined }),
  ).resolves.toEqual({ status: 'failed', code: 'unavailableInBuild' });
  const first = runICloudBackup(options, dependencies);
  const second = runICloudBackup(options, dependencies);
  expect(second).toBe(first);
  await first;
  expect(native.prepareBackup).toHaveBeenCalledTimes(1);
});

test('detaches a copy left attached by an interrupted run first', async () => {
  const { database, dependencies } = setup();
  database.execute.mockImplementation(async (sql: string) => {
    database.statements.push(sql);
    if (sql === 'PRAGMA database_list')
      return {
        rows: [{ name: 'main' }, { name: 'orot_icloud_backup_snapshot' }],
      };
    return { rows: [{ user_version: 22 }] };
  });
  await runICloudBackup(options, dependencies);
  expect(database.statements.slice(2, 5)).toEqual([
    'PRAGMA database_list',
    'DETACH DATABASE orot_icloud_backup_snapshot',
    expect.stringMatching(/^ATTACH DATABASE /),
  ]);
});

test('refuses the export when the connection cannot be held exclusively', async () => {
  const { database, native, dependencies } = setup();
  await expect(
    runICloudBackup(options, {
      ...dependencies,
      database: async () => {
        throw new Error('The database cannot be used exclusively.');
      },
    }),
  ).resolves.toEqual({ status: 'failed', code: 'failed' });
  expect(database.statements).toEqual([]);
  expect(native.discardBackup).toHaveBeenCalledWith('token-1');
  expect(native.runBackup).not.toHaveBeenCalled();
});
