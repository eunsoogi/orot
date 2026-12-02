import { AppState } from 'react-native';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

import { freshSecureDatabaseOpenFixture } from '../__fixtures__/secureDatabaseOpenFixture';

test.each([true, false])(
  'stock existing-file startup never opens a second connection when native publication is %s',
  async accepted => {
    const { storage, health, open, openNative, readKeychain } =
      freshSecureDatabaseOpenFixture();
    const sql = openSqliteTestDatabase(':memory:');
    const selectOwnedTransactions = jest.fn();
    const closeOwnedPhysical = jest.fn(async () => sql.close());
    const transactionWithSettlement: NativeSettledTransaction = async (
      operation,
      observe,
    ) => {
      await sql.database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, params) {
            const result = await tx.execute(query, params);
            // The Node SQLite fixture reports the real write count for
            // RETURNING; the stock driver returns the receipt row itself.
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
    };
    const connection = {
      ...sql.database,
      selectOwnedTransactions,
      closeOwnedPhysical,
      transactionWithSettlement,
    } as unknown as DB;
    let startupCurrent = true;
    const releaseAfterClose = jest.fn(
      () => closeOwnedPhysical.mock.calls.length === 1,
    );
    let observedReady: Promise<unknown> | undefined;
    let readAtRefusal: Promise<unknown> | undefined;
    const publish = jest.fn(() => {
      observedReady = sql.database.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('source_records','visit_question_periods','symptom_summary_runs') ORDER BY name",
      );
      // A ready schema cannot expose a read facade before owner publication.
      if (!accepted)
        readAtRefusal = storage
          .openLocalAgentMemoryDatabase()
          .catch((error: unknown) => error);
      return accepted;
    });
    openNative.mockResolvedValue({
      connection,
      isCurrent: () => startupCurrent,
      publish,
      releaseAfterClose,
    });
    try {
      const first = storage.openLocalStorage();
      const second = storage.openLocalStorage();
      expect(first).toBe(second);
      if (accepted) {
        const repository = await first;
        expect(await second).toBe(repository);
        expect(closeOwnedPhysical).not.toHaveBeenCalled();
        const oldPhase = AppState.currentState;
        AppState.currentState = 'active';
        try {
          // The published native writer does not supply the independently
          // keyed Overview reader. A denied second lookup cannot open a
          // generic writer or replace the canonical native offer.
          readKeychain.mockRejectedValueOnce(
            Object.assign(new Error('Synthetic locked Keychain'), {
              code: '-25308',
            }),
          );
          const publishOverview = jest.fn();
          const observeRefusal = jest.fn<void, [() => boolean]>();
          await expect(
            storage.readIsolatedOverview(
              new Date(),
              new AbortController().signal,
              publishOverview,
              observeRefusal,
            ),
          ).resolves.toBe('discarded');
          expect(observeRefusal).toHaveBeenCalledTimes(1);
          expect(observeRefusal.mock.calls[0]?.[0]()).toBe(true);
          expect(publishOverview).not.toHaveBeenCalled();
          expect(open).not.toHaveBeenCalled();
          expect(openNative).toHaveBeenCalledTimes(1);
        } finally {
          AppState.currentState = oldPhase;
        }
        startupCurrent = false; // a background/foreground cycle replaces the old operation epoch
        const now = () => '2026-12-01T00:00:00.000Z';
        const stale = health.tryAdvanceEmptyWorkoutAnchor(
          repository,
          null,
          'old',
          now,
          () => startupCurrent,
        );
        expect(stale).toBeDefined();
        await expect(stale?.()).rejects.toThrow(
          'HealthKit metadata owner expired',
        );
        const checkpoint = health.trySaveHealthKitRefreshStatus(
          repository,
          'complete',
          now,
        );
        expect(checkpoint).toBeDefined();
        await checkpoint;
        const stored = await repository.getSyncCheckpoint(
          'healthkit:auto-sync:last-status',
        );
        expect(stored?.value).toBe('complete');
        const fresh = health.tryAdvanceEmptyWorkoutAnchor(
          repository,
          null,
          'new',
          now,
          () => true,
        );
        await expect(fresh?.()).resolves.toBe(true);
      } else {
        await expect(first).rejects.toThrow(
          'The native canonical database was not published.',
        );
        await expect(readAtRefusal).resolves.toEqual(
          new Error('The native canonical database was not published.'),
        );
        expect(closeOwnedPhysical).toHaveBeenCalledTimes(1);
        expect(releaseAfterClose).toHaveBeenCalledTimes(1);
      }
      await expect(observedReady).resolves.toMatchObject({
        rows: [
          { name: 'source_records' },
          { name: 'symptom_summary_runs' },
          { name: 'visit_question_periods' },
        ],
      });
      expect(open).not.toHaveBeenCalled();
      expect(openNative).toHaveBeenCalledTimes(1);
      expect(selectOwnedTransactions).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      if (closeOwnedPhysical.mock.calls.length === 0) sql.close();
    }
  },
);

test('a foreground retry waits for physical retirement of the first offer', async () => {
  const { storage, open, openNative } = freshSecureDatabaseOpenFixture();
  const events: string[] = [];
  const makeOffer = (name: string, current: () => boolean) => {
    const sql = openSqliteTestDatabase(':memory:');
    const closeOwnedPhysical = jest.fn(async () => {
      events.push(name + ':close');
      sql.close();
    });
    const connection = {
      ...sql.database,
      closeOwnedPhysical,
      selectOwnedTransactions() {},
      async transactionWithSettlement(
        operation: Parameters<NativeSettledTransaction>[0],
        observe: Parameters<NativeSettledTransaction>[1],
      ) {
        await sql.database.transaction(operation);
        observe('committed');
      },
    } as unknown as DB;
    return {
      connection,
      sql,
      isCurrent: current,
      publish: () => true,
      releaseAfterClose() {
        events.push(name + ':release');
        return closeOwnedPhysical.mock.calls.length === 1;
      },
    };
  };
  const first = makeOffer('first', () => false);
  const second = makeOffer('second', () => true);
  openNative.mockResolvedValueOnce(first).mockImplementationOnce(async () => {
    events.push('second:open');
    return second;
  });
  try {
    await expect(storage.openLocalStorage()).rejects.toThrow('owner retired');
    await expect(storage.openLocalStorage()).resolves.toBeDefined();
    expect(open).not.toHaveBeenCalled();
    expect(events).toEqual(['first:close', 'first:release', 'second:open']);
  } finally {
    second.sql.close();
  }
});

test.each([
  ['present', false, 'EXISTING_DATABASE_KEY_MISSING'],
  ['missing', true, 'EXISTING_DATABASE_FILE_MISSING'],
  ['partial', true, 'PARTIAL_DATABASE_FILE_SET'],
] as const)(
  'classifies initialized storage recovery for %s, stored key %s',
  async (state, hasKey, code) => {
    const { storage, open, openNative, fileState, readKeychain, backup } =
      freshSecureDatabaseOpenFixture();
    fileState.mockResolvedValue(state);
    const { STORAGE_TYPE } =
      require('react-native-keychain') as typeof import('react-native-keychain');
    readKeychain.mockImplementation(async ({ service } = {}) => {
      if (service?.includes('initialization'))
        return {
          username: 'state',
          password: 'ready',
          service,
          storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
        };
      return hasKey
        ? {
            username: 'database',
            password: 'a'.repeat(64),
            service: service ?? '',
            storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
          }
        : false;
    });
    await expect(storage.openLocalStorage()).rejects.toMatchObject({ code });
    await expect(
      backup.runBackupPreparation({
        prepareRecordings: async () => 0,
        prepareDatabase: storage.prepareDatabaseForBackup,
      }),
    ).resolves.toBe('recoveryRequired');
    expect(open).not.toHaveBeenCalled();
    if (state !== 'present') expect(openNative).not.toHaveBeenCalled();
  },
);
