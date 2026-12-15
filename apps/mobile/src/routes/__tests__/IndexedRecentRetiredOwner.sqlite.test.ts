import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import * as recentSourceReader from '../recentSourceReader';
import { loadRecentSourceStorage } from '../recentSourceStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { createRecordRepository } from '@orot/storage';
import { holdRecentTestPage } from '../testSupport/recentTestPageGate';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';

jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: jest.fn(),
}));

const timestamp = '2026-11-22T09:30:00.000Z';

test.each(['before-query', 'after-commit'] as const)(
  'a retired indexed page cannot publish from the old database (%s)',
  async boundary => {
    const old = openInterleavableRecentSourceDatabase();
    const successor = openInterleavableRecentSourceDatabase();
    const entered = holdRecentTestPage<void>();
    const release = holdRecentTestPage<void>();
    let reads = 0;
    const owner = {
      ...old.database,
      transaction: (...[run]: Parameters<typeof old.database.transaction>) =>
        old.database.transaction(async tx => {
          if (boundary === 'before-query') {
            entered.resolve();
            await release.promise;
          }
          await run({
            ...tx,
            execute(sql, args) {
              reads++;
              return tx.execute(sql, args);
            },
          });
          if (boundary === 'after-commit') {
            await tx.commit();
            entered.resolve();
            await release.promise;
          }
        }),
    };
    let current = owner;
    try {
      for (const db of [old.database, successor.database]) {
        await prepareBorrowedDatabase(db);
        const repo = createRecordRepository(db);
        await completeCanonicalLocalStorageSetup(db, repo, () => true);
        await repo.put('source_record', {
          sourceKind: 'medical_document',
          id: 'same-indexed-id',
          title: db === old.database ? 'Old synthetic' : 'New synthetic',
          ingestedAt: timestamp,
          provenance: { origin: 'imported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
        });
      }
      jest.mocked(loadRecentSourceStorage).mockResolvedValue({
        openLocalAgentMemoryDatabase: async () => current,
        isCurrentLocalAgentMemoryDatabase: candidate => candidate === current,
      } as Awaited<ReturnType<typeof loadRecentSourceStorage>>);
      const page = recentSourceReader.loadRecentSourceMaterial();
      const rejected = page.catch((error: unknown) => error);
      await entered.promise;
      current = successor.database;
      release.resolve();
      expect(await rejected).toMatchObject({
        message: 'Recent sources are unavailable.',
      });
      expect(reads).toBe(boundary === 'before-query' ? 0 : 1);
      expect(await recentSourceReader.loadRecentSourceMaterial()).toEqual([
        expect.objectContaining({
          key: 'same-indexed-id',
          title: 'New synthetic',
        }),
      ]);
    } finally {
      release.resolve();
      old.close();
      successor.close();
    }
  },
);
