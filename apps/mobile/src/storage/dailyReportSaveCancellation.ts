import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

class DailyReportSaveCancelled extends Error {}
class DailyReportSaveStale extends Error {}

export type DailyReportSaveStatus =
  | 'saved'
  | 'reused'
  | 'stale'
  | 'unconfirmed'
  | 'deleted'
  | 'error'
  | 'cancelled';

/** Before commit this rolls back; after commit it only withholds live publication. */
export function checkDailyReportSaveCancellation(
  signal?: AbortSignal,
  current?: () => boolean,
) {
  if (signal?.aborted || current?.() === false)
    throw new DailyReportSaveCancelled();
}

/** A stale publication must roll back the candidate and the prior-head invalidation. */
export function checkDailyReportSaveFreshness(current: boolean) {
  if (!current) throw new DailyReportSaveStale();
}

export function dailyReportSaveFailure(error: unknown): DailyReportSaveStatus {
  return error instanceof DailyReportSaveCancelled
    ? 'cancelled'
    : error instanceof DailyReportSaveStale ||
        error instanceof RetainedSourceInvalidError
      ? 'stale'
      : 'error';
}
