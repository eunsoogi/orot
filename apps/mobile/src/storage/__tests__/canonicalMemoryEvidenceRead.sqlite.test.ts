import { createRecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { ensureAgentMemorySchema } from '../agentMemorySchema';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { independentReadMutation } from '../protectedReadLease';
import { openFinalSaveSqlite } from '../testSupport/finalSaveSqlite';

test('the first canonical evidence read preserves the epoch of an unchanged database', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    const { database } = fixture;
    await prepareBorrowedDatabase(database);
    // Tables may already exist from an earlier process, while the canonical
    // facade and its in-process schema cache are new.
    await ensureAgentMemorySchema(database);
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    const facade = agentMemoryDatabaseFacade(database);
    const schemaBefore = (await database.execute('PRAGMA schema_version')).rows;
    const epochBefore = independentReadMutation(facade);
    expect(epochBefore).toEqual(expect.any(Number));
    expect(await new SqlCipherAgentMemoryStorage(facade).load()).toEqual([]);
    expect((await database.execute('PRAGMA schema_version')).rows).toEqual(
      schemaBefore,
    );
    expect(independentReadMutation(facade)).toBe(epochBefore);

    // Real changes must still invalidate a report's prior proof.
    await database.execute(
      'CREATE TABLE synthetic_change (id TEXT PRIMARY KEY)',
    );
    expect(independentReadMutation(facade)).not.toBe(epochBefore);
  } finally {
    fixture.close();
  }
});
