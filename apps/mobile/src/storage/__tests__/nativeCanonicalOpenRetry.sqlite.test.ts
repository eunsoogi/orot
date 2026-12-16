import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { savedMemoryShareRevision } from '../savedMemoryShareRevision';
import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

import { freshSecureDatabaseOpenFixture } from '../testSupport/secureDatabaseOpenFixture';

function sqliteOffer() {
  const sql = openSqliteTestDatabase(':memory:');
  const closeOwnedPhysical = jest.fn(async () => sql.close());
  const connection = {
    ...sql.database,
    closeOwnedPhysical,
    selectOwnedTransactions() {},
    async transactionWithSettlement(
      operation: Parameters<NativeSettledTransaction>[0],
      observe: Parameters<NativeSettledTransaction>[1],
    ) {
      await sql.database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, params) {
            const result = await tx.execute(query, params);
            // The fixture exposes RETURNING as a row count.
            if (
              query.includes('RETURNING 1 AS advanced') &&
              result.rowsAffected === 1
            )
              return { ...result, rows: [{ advanced: 1 }] };
            return result;
          },
        }),
      );
      observe('committed');
    },
  } as unknown as DB;
  return { sql, connection, closeOwnedPhysical };
}

test('a native open rejected after the file check can retry after the original file returns', async () => {
  const { storage, open, openNative, fileState } =
    freshSecureDatabaseOpenFixture();
  const { sql, connection, closeOwnedPhysical } = sqliteOffer();
  const publish = jest.fn(() => true);
  openNative.mockImplementationOnce(async () => {
    // The native executor starts after the first file check.
    fileState.mockResolvedValue('missing');
    throw new Error('Canonical database open failed');
  });
  openNative.mockResolvedValueOnce({
    connection,
    isCurrent: () => true,
    publish,
    releaseAfterClose: () => false,
  });
  try {
    await expect(storage.openLocalStorage()).rejects.toMatchObject({
      code: 'EXISTING_DATABASE_FILE_MISSING',
    });
    expect(publish).not.toHaveBeenCalled();
    fileState.mockResolvedValue('present');
    await expect(storage.openLocalStorage()).resolves.toBeDefined();
    expect(openNative).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  } finally {
    if (closeOwnedPhysical.mock.calls.length === 0) sql.close();
  }
});

test('first install publishes the original native connection after real SQLite setup', async () => {
  const { storage, open, openNative, fileState, readKeychain, writeKeychain } =
    freshSecureDatabaseOpenFixture();
  const { sql, connection, closeOwnedPhysical } = sqliteOffer();
  const keychain = new Map<string, { username: string; password: string }>();
  const { STORAGE_TYPE } =
    require('react-native-keychain') as typeof import('react-native-keychain');
  const crypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const random = jest.fn((bytes: Uint8Array) => bytes.fill(21));
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: { getRandomValues: random },
  });
  fileState.mockResolvedValue('missing');
  readKeychain.mockImplementation(async ({ service } = {}) => {
    const item = keychain.get(service ?? '');
    return item
      ? {
          ...item,
          service: service ?? '',
          storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
        }
      : false;
  });
  writeKeychain.mockImplementation(
    async (username, password, { service } = {}) => {
      keychain.set(service ?? '', { username, password });
      return { service: service ?? '', storage: STORAGE_TYPE.AES_GCM_NO_AUTH };
    },
  );
  const marker = 'com.orot.mobile.database-initialization.v1';
  const publish = jest.fn(() => keychain.get(marker)?.password === 'pending');
  openNative.mockImplementation(async mode => {
    expect(mode).toBe('first-install');
    expect(keychain.get(marker)?.password).toBe('pending');
    expect(
      keychain.get('com.orot.mobile.database-encryption-key.v1')?.password,
    ).toBe('15'.repeat(32));
    expect(open).not.toHaveBeenCalled();
    return {
      connection,
      isCurrent: () => true,
      publish,
      releaseAfterClose: () => false,
    };
  });
  try {
    const first = storage.openLocalStorage();
    expect(storage.openLocalStorage()).toBe(first);
    expect(await first).toBe(await storage.openLocalStorage());
    const revision = await savedMemoryShareRevision(sql.database);
    expect(revision).toBeDefined();
    expect(
      await savedMemoryShareRevision(
        await storage.openLocalAgentMemoryDatabase(),
      ),
    ).toBe(revision);
    expect(random).toHaveBeenCalledTimes(1);
    expect(openNative).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(writeKeychain.mock.calls.map(([, value]) => value)).toEqual([
      'pending',
      '15'.repeat(32),
    ]);
    expect(open).not.toHaveBeenCalled();
    expect(closeOwnedPhysical).not.toHaveBeenCalled();
  } finally {
    if (crypto) Object.defineProperty(globalThis, 'crypto', crypto);
    else Reflect.deleteProperty(globalThis, 'crypto');
    if (closeOwnedPhysical.mock.calls.length === 0) sql.close();
  }
});
