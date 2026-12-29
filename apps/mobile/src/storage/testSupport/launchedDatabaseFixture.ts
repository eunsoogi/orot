import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';

/** Open the synthetic file through the app's own protected startup. */
export async function launchDatabase(path: string) {
  const source = openSqliteTestDatabase(path);
  const db = guardedNativeDatabase(source.database);
  const repository = createRecordRepository(db);
  await prepareBorrowedDatabase(db);
  await completeCanonicalLocalStorageSetup(db, repository, () => true);
  return { db, repository, close: source.close };
}
