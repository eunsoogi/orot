import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  loadHealthKitAutoSyncSelection,
  saveHealthKitAutoSyncSelection,
} from '../../healthkit/autoSyncCheckpoint';
import {
  readRecordSyncOnboardingMark,
  recordSyncOnboardingCheckpointKey,
  writeRecordSyncOnboardingMark,
} from '../recordSyncOnboardingMark';

const now = () => '2026-12-08T09:00:00.000Z';

test('the mark lives in the record database and leaves the sync selection alone', async () => {
  const db = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(db.database);
    const repository = createRecordRepository(db.database);
    expect(await readRecordSyncOnboardingMark(repository)).toBeNull();
    await saveHealthKitAutoSyncSelection(repository, ['sleep'], now);
    await writeRecordSyncOnboardingMark(repository, 'pending', now);
    expect(await readRecordSyncOnboardingMark(repository)).toBe('pending');
    await writeRecordSyncOnboardingMark(repository, 'completed', now);
    expect(await readRecordSyncOnboardingMark(repository)).toBe('completed');
    expect(
      await repository.getSyncCheckpoint(recordSyncOnboardingCheckpointKey),
    ).toMatchObject({ value: 'completed', updatedAt: now() });
    // An existing user's automatic sync choice is never changed by the mark.
    expect(await loadHealthKitAutoSyncSelection(repository)).toEqual(['sleep']);
  } finally {
    db.close();
  }
});
