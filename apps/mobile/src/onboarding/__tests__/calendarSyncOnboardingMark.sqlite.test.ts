import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  calendarSyncOnboardingCheckpointKey,
  readCalendarSyncOnboardingMark,
  writeCalendarSyncOnboardingMark,
} from '../calendarSyncOnboardingMark';

test('persists the Calendar Sync onboarding completion mark in the encrypted database', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    expect(await readCalendarSyncOnboardingMark(repository)).toBeNull();
    await writeCalendarSyncOnboardingMark(
      repository,
      'completed',
      () => '2026-12-21T10:00:00.000Z',
    );
    expect(await readCalendarSyncOnboardingMark(repository)).toBe('completed');
    const row = await repository.getSyncCheckpoint(
      calendarSyncOnboardingCheckpointKey,
    );
    expect(row).toEqual({
      key: 'onboarding:calendar-sync',
      value: 'completed',
      updatedAt: '2026-12-21T10:00:00.000Z',
    });
  });
});
