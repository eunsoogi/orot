import { CURRENT_SCHEMA_VERSION } from '@orot/storage';

export const offer = {
  snapshotID: 'synthetic-snapshot',
  createdAt: 1,
  deviceLabel: 'synthetic-device',
  schemaVersion: CURRENT_SCHEMA_VERSION,
  totalCipherSize: 2048,
  keyID: 'synthetic-backup-key-id',
  keyAvailable: true,
};

export const key = 'ab'.repeat(32);
export const prepared = {
  token: 'synthetic-restore-token',
  directory: '/synthetic-restore-stage',
  snapshotName: 'source.db',
  restoredName: 'checked.db',
  key: 'cd'.repeat(32),
  schemaVersion: CURRENT_SCHEMA_VERSION,
};
/** Three independently opened connections for staged backup verification. */
export function stagedRestoreConnections() {
  const snapshot = {
    execute: jest.fn(async (sql: string) => ({
      rows:
        sql === 'PRAGMA main.user_version'
          ? [{ user_version: CURRENT_SCHEMA_VERSION }]
          : [],
    })),
    copyEncryptedTo: jest.fn(async () => undefined),
    closeAsync: jest.fn(async () => undefined),
  };
  const transactionExecute = jest.fn(async () => ({ rows: [] }));
  const restored = {
    transaction: jest.fn(async (work: (tx: object) => Promise<void>) =>
      work({ execute: transactionExecute }),
    ),
    closeAsync: jest.fn(async () => undefined),
  };
  const checked = {
    execute: jest.fn(async () => ({ rows: [] as Record<string, unknown>[] })),
    closeAsync: jest.fn(async () => undefined),
  };
  checked.execute
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ quick_check: 'ok' }] })
    .mockResolvedValueOnce({
      rows: [{ user_version: CURRENT_SCHEMA_VERSION }],
    });
  return { snapshot, transactionExecute, restored, checked };
}
