import type { RecordRepository } from '@orot/storage';
import { syncCommonObservationChanges } from '../src/healthkit/commonObservations/sync';
import { healthKitSample } from '../src/healthkit/commonObservations/testSupport';

export const writerPageSize = 200;
const cursorPrefix = 'synthetic-responsiveness-';
// Old workouts stay outside every displayed window, so a page adds write load
// without changing the values on screen.
const firstWorkout = Date.UTC(2020, 0);
const spacingMs = 10 * 60_000;

/** Receipts carry these fixed stages only; no record, count or error text. */
export type WriterStage = 'started' | 'queried' | 'settled' | 'failed';

function pageAfter(cursor: string | null) {
  const page = cursor === null ? 0 : Number(cursor.slice(cursorPrefix.length));
  if (!Number.isSafeInteger(page) || page < 0)
    throw new Error('The writer requires its own synthetic anchor.');
  const addedSamples = Array.from({ length: writerPageSize }, (_, index) => {
    const sequence = page * writerPageSize + index + 1;
    const start = firstWorkout + sequence * spacingMs;
    return healthKitSample('workouts', {
      id: `00000000-0000-4000-8000-${sequence.toString(16).padStart(12, '0')}`,
      startDate: new Date(start).toISOString(),
      endDate: new Date(start + spacingMs / 2).toISOString(),
      value: spacingMs / 2 / 60_000,
    });
  });
  return { addedSamples, cursor: `${cursorPrefix}${page + 1}` };
}

/** Commit the next anchored page through the production sync and transaction.
 * The saved anchor supplies the next page, so a relaunch never replays rows. */
export async function writeSyntheticWorkoutPage(
  repository: RecordRepository,
  mark: (stage: WriterStage) => void,
): Promise<void> {
  mark('started');
  try {
    const result = await syncCommonObservationChanges({
      feature: 'workouts',
      repository,
      permissionPreviouslyRequested: true,
      now: () => new Date().toISOString(),
      healthKit: {
        querySampleChanges: async ({ cursor }) => {
          const next = pageAfter(cursor ?? null);
          mark('queried');
          return {
            availability: 'available',
            status: 'completed',
            readAuthorization: 'notObservable',
            deletedSampleIds: [],
            hasMore: false,
            ...next,
          };
        },
      },
    });
    mark(
      result.status === 'complete' && result.upserted === writerPageSize
        ? 'settled'
        : 'failed',
    );
  } catch {
    mark('failed');
  }
}
