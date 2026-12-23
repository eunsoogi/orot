import type { RecordRepository } from '@orot/storage';

/**
 * Calendar Sync onboarding progress lives in the encrypted record database as
 * a sync checkpoint alongside `onboarding:record-sync`, so backup restore brings
 * it back and existing users are never asked about Calendar twice. Unlike
 * HealthKit, iOS reports EventKit authorization state directly, so no `pending`
 * state is needed.
 */
export const calendarSyncOnboardingCheckpointKey = 'onboarding:calendar-sync';

export type CalendarSyncOnboardingMark = 'completed';

export async function readCalendarSyncOnboardingMark(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
): Promise<CalendarSyncOnboardingMark | null> {
  const checkpoint = await repository.getSyncCheckpoint(
    calendarSyncOnboardingCheckpointKey,
  );
  return checkpoint?.value === 'completed' ? 'completed' : null;
}

export async function writeCalendarSyncOnboardingMark(
  repository: Pick<RecordRepository, 'transaction'>,
  mark: CalendarSyncOnboardingMark,
  now: () => string,
): Promise<void> {
  await repository.transaction(writer =>
    writer.putSyncCheckpoint({
      key: calendarSyncOnboardingCheckpointKey,
      value: mark,
      updatedAt: now(),
    }),
  );
}
