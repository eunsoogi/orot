import { prepareHistoricalMemoryList } from '../testSupport/historicalMemoryReadTestSetup';
import { historicalMemoryFixture } from '../testSupport/historicalMemoryFixture';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  bindSavedMemoryDatabase,
  savedMemoryDatabaseOwner,
} from '../savedMemoryReturn';
import { withReviewRequest } from '../savedMemoryReadOwnership';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readHistoricalSavedMemory } from '../../storage/readHistoricalSavedMemory';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import type { SqlDatabase } from '@orot/storage';

test.each([false, true])(
  'a list-issued historical selection starts no stored read against a replaced connection: %s',
  async replaced => {
    const f = await historicalMemoryFixture(true);
    const successor = createHealthEvidenceTestDatabase();
    const open = jest.mocked(openLocalAgentMemoryDatabase);
    let begin!: () => void;
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => {
      begin = resolve;
    });
    const admitted = new Promise<void>(resolve => {
      finish = resolve;
    });
    const firstRead = jest.fn();
    const freshRead = jest.fn();
    const replacement = guardedNativeDatabase<SqlDatabase>({
      async execute(query, parameters) {
        freshRead();
        return successor.database.execute(query, parameters);
      },
      async transaction(operation) {
        freshRead();
        return successor.database.transaction(operation);
      },
    });
    const original = guardedNativeDatabase<SqlDatabase>({
      execute: f.db.execute.bind(f.db),
      async transaction(operation) {
        begin();
        await admitted;
        return f.db.transaction(tx =>
          operation({
            ...tx,
            execute(query, parameters) {
              firstRead();
              return tx.execute(query, parameters);
            },
          }),
        );
      },
    });
    try {
      await prepareHistoricalMemoryList(f.guarded);
      const row = {
        id: f.id,
        text: 'Synthetic unavailable snapshot',
        createdAt: f.retained.createdAt,
        memoryKey: f.id,
        kind: 'reviewed_interaction' as const,
        provenance: {
          sourceIds: [],
          sourceDates: [],
          reviewState: 'human_reviewed' as const,
        },
        unavailableReason: 'unverifiable_parent' as const,
      };
      const rows = [row];
      let active = original;
      open.mockClear().mockImplementation(async () => active);
      bindSavedMemoryDatabase(rows, () => active === original);
      const owner = savedMemoryDatabaseOwner(rows);
      if (!owner) throw new Error('Missing list connection witness.');
      const readAgain = jest.fn(async () => rows);
      const read = withReviewRequest(
        rows,
        row,
        owner,
        { readHistoricalSavedMemory },
        readAgain,
      );
      await waiting;
      if (replaced) active = replacement;
      finish();
      const result = await read;
      expect(freshRead).not.toHaveBeenCalled();
      // Neither the proven review nor the replaced list is read a second time.
      expect(result).toBe(rows);
      expect(readAgain).not.toHaveBeenCalled();
      if (replaced) {
        expect(firstRead).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(1);
      } else {
        expect(firstRead).toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(2);
      }
    } finally {
      finish();
      successor.close();
      f.close();
    }
  },
);
