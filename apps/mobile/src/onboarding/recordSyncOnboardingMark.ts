import type { RecordRepository } from '@orot/storage';

/**
 * Record Sync onboarding progress lives in the encrypted record database as a
 * sync checkpoint, so a backup restore brings it back and the step is not
 * asked again. It stores only onboarding progress, never a HealthKit grant.
 *
 * - `completed`: the step is finished. It is written only when the person
 *   chooses Later, when Enable returns from the iOS access request, or when an
 *   existing user already has an automatic sync category turned on.
 * - `pending`: Enable was pressed and the access request may still be open.
 *   It is not a completion mark. It tells the next launch that a saved
 *   selection came from this step, so an app closed during the iOS sheet shows
 *   the step again instead of being treated as an existing opt-in.
 */
export const recordSyncOnboardingCheckpointKey = 'onboarding:record-sync';

export type RecordSyncOnboardingMark = 'completed' | 'pending';

export async function readRecordSyncOnboardingMark(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
): Promise<RecordSyncOnboardingMark | null> {
  const checkpoint = await repository.getSyncCheckpoint(
    recordSyncOnboardingCheckpointKey,
  );
  const value = checkpoint?.value;
  return value === 'completed' || value === 'pending' ? value : null;
}

export async function writeRecordSyncOnboardingMark(
  repository: Pick<RecordRepository, 'transaction'>,
  mark: RecordSyncOnboardingMark,
  now: () => string,
): Promise<void> {
  await repository.transaction(writer =>
    writer.putSyncCheckpoint({
      key: recordSyncOnboardingCheckpointKey,
      value: mark,
      updatedAt: now(),
    }),
  );
}
