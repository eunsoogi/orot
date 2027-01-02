import type { RecordRepository } from '@orot/storage';
import type { DB } from '../../../storage/officialDatabaseClient';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { NativeSettledTransaction } from '../../../storage/nativeTransactionSettlement';
import { secureDatabaseOpenFixture } from '../../../storage/testSupport/secureDatabaseOpenFixture';
import {
  seedTranscriptEvidence,
  type SyntheticSegment,
} from './transcriptSqliteTestSupport';

/** Run the real storage boot and report feature in the same module registry.
 * The native the official native SQLite owner and Keychain ports are synthetic; the adopted SQL
 * connection, encrypted-storage facade logic and record operations are real. */
export async function withCanonicalTranscriptEvidence(
  segments: readonly SyntheticSegment[],
  run: (
    opened: typeof import('../featureServices'),
    records: RecordRepository,
  ) => Promise<void>,
) {
  await jest.isolateModulesAsync(async () => {
    const { storage, open, openNative } = secureDatabaseOpenFixture();
    const sqlite = openSqliteTestDatabase(':memory:');
    const transactionWithSettlement: NativeSettledTransaction = async (
      operation,
      settled,
    ) => {
      await sqlite.database.transaction(operation);
      settled('committed');
    };
    const publish = jest.fn(() => true);
    const close = jest.fn(async () => sqlite.close());
    openNative.mockResolvedValue({
      connection: {
        ...sqlite.database,
        selectOwnedTransactions: jest.fn(),
        transactionWithSettlement,
        closeOwnedPhysical: close,
      } as unknown as DB,
      isCurrent: () => true,
      publish,
      releaseAfterClose: () => close.mock.calls.length > 0,
    });
    try {
      const records = await storage.openLocalStorage();
      await seedTranscriptEvidence(records, segments);
      expect(storage.isCurrentLocalRecordRepository(records)).toBe(true);
      await run(
        require('../featureServices') as typeof import('../featureServices'),
        records,
      );
      expect(open).not.toHaveBeenCalled();
      expect(openNative).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      openNative.mockReset();
      if (close.mock.calls.length === 0) sqlite.close();
    }
  });
}
